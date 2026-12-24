import { Hono } from 'hono'
import { type Env, intOrNull, isDate, str, todayMY } from './env'
import { cleanPoints, type Computed, computeReminder, daysBetween, kmAt, planVisits, type Point, type ReminderRow, usageRate } from './predict'
import { findSchedule, intervalFor, matchReminder } from './schedules'

const app = new Hono<{ Bindings: Env }>()

type CarRow = { id: number; name: string; model_key: string | null; year: number | null; registered: string | null; monthly_km: number | null; heavy_use: number }

const REMINDER_COLS = 'id, car_id, name, interval_km, interval_months, last_done_date, last_done_km, template_key, first_km'

/** Everything known about a car's odometer: clean readings, daily usage, and today's estimate. */
export async function carContext(db: D1Database, car: CarRow) {
  const { results } = await db
    .prepare(
      `SELECT id, km, date, source FROM (
         SELECT id, km, date, 'reading' AS source FROM odometer_readings WHERE car_id = ?1
         UNION ALL
         SELECT id, odometer_km AS km, date, 'expense' AS source FROM expenses WHERE car_id = ?1 AND odometer_km IS NOT NULL
       ) ORDER BY date DESC, km DESC LIMIT 300`,
    )
    .bind(car.id)
    .all<Point>()
  const today = todayMY()
  const { good, ignored } = cleanPoints(results)
  const usage = usageRate(good, car)
  return { good, ignored, usage, odo: good[good.length - 1] ?? null, est_km: kmAt(good, usage, today), today }
}

export const getCar = (db: D1Database, id: number) =>
  db.prepare('SELECT id, name, model_key, year, registered, monthly_km, heavy_use FROM cars WHERE id = ?').bind(id).first<CarRow>()

export const getReminders = async (db: D1Database, carId: number) =>
  (await db.prepare(`SELECT ${REMINDER_COLS} FROM service_reminders WHERE car_id = ? AND archived = 0 ORDER BY id`).bind(carId).all<ReminderRow>()).results

const clearMarker = (db: D1Database, id: number) => db.prepare('DELETE FROM auth_kv WHERE key = ?').bind(`reminder_sent_${id}`)

/** Overdue and due-soon reminders for every active car, plus cars whose odometer is out of date (used by the daily email job). */
export async function dueReminders(db: D1Database) {
  const { results: cars } = await db.prepare('SELECT id, name, model_key, year, registered, monthly_km, heavy_use FROM cars WHERE archived = 0').all<CarRow>()
  const due: (Computed & { car_name: string })[] = []
  const stale: { car_id: number; car_name: string; date: string; km: number }[] = []
  for (const car of cars) {
    const ctx = await carContext(db, car)
    const list = (await getReminders(db, car.id)).map((r) => computeReminder(r, ctx))
    for (const x of list) if (x.status === 'overdue' || x.status === 'soon') due.push({ ...x, car_name: car.name })
    if (ctx.odo && list.some((r) => r.interval_km) && daysBetween(ctx.odo.date, ctx.today) > 30) {
      stale.push({ car_id: car.id, car_name: car.name, date: ctx.odo.date, km: ctx.odo.km })
    }
  }
  return { due, stale }
}

app.get('/api/service', async (c) => {
  const carId = Number(c.req.query('car_id'))
  if (!Number.isInteger(carId) || carId <= 0) return c.json({ error: 'car_id required' }, 400)
  const car = await getCar(c.env.DB, carId)
  if (!car) return c.json({ error: 'Not found' }, 404)
  const ctx = await carContext(c.env.DB, car)
  const reminders = (await getReminders(c.env.DB, carId)).map((r) => computeReminder(r, ctx))
  const visits = planVisits(reminders, ctx)
  const rank = { overdue: 0, soon: 1, unknown: 2, ok: 3 } as const
  reminders.sort((a, b) => rank[a.status] - rank[b.status] || (a.due_date ?? '9').localeCompare(b.due_date ?? '9') || b.progress - a.progress)
  return c.json({
    odometer: ctx.odo,
    estimate: ctx.usage && ctx.est_km !== null ? { km: ctx.est_km, per_month: Math.round(ctx.usage.per_day * 30.44), basis: ctx.usage.basis } : null,
    ignored: ctx.ignored,
    reminders,
    visits,
    car,
    today: ctx.today,
  })
})

// ---- service roadmap (schedules.ts is also bundled into the app, which shows the items for review) ----
/** Saves the car's profile and adds the chosen schedule items. Existing reminders keep their history. */
app.post('/api/cars/:id/roadmap', async (c) => {
  const car = await getCar(c.env.DB, Number(c.req.param('id')))
  if (!car) return c.json({ error: 'Not found' }, 404)
  const b = await c.req.json().catch(() => ({}))
  const schedule = findSchedule(str(b.model_key))
  if (!schedule) return c.json({ error: 'Pick a car model' }, 400)
  const heavy = !!b.heavy_use
  const year = intOrNull(b.year)
  const keys = new Set(Array.isArray(b.items) ? b.items.map(String) : [])
  const existing = await getReminders(c.env.DB, car.id)

  const stmts = [
    c.env.DB.prepare('UPDATE cars SET model_key = ?, year = ?, registered = ?, monthly_km = ?, heavy_use = ? WHERE id = ?')
      .bind(schedule.key, year && year >= 1980 && year <= 2100 ? year : null, isDate(b.registered) ? b.registered : null, intOrNull(b.monthly_km) || null, heavy ? 1 : 0, car.id),
  ]
  for (const item of schedule.items) {
    if (!keys.has(item.key)) continue
    const { km, months } = intervalFor(item, heavy)
    const old = matchReminder(item, existing)
    if (old) {
      stmts.push(
        c.env.DB.prepare('UPDATE service_reminders SET interval_km = ?, interval_months = ?, template_key = ?, first_km = ? WHERE id = ?').bind(km, months, item.key, item.first_km ?? null, old.id),
        clearMarker(c.env.DB, old.id),
      )
    } else {
      stmts.push(
        c.env.DB.prepare('INSERT INTO service_reminders (car_id, name, interval_km, interval_months, template_key, first_km) VALUES (?,?,?,?,?,?)').bind(car.id, item.name, km, months, item.key, item.first_km ?? null),
      )
    }
  }
  await c.env.DB.batch(stmts)
  return c.json({ ok: true })
})

// ---- odometer ----
app.post('/api/odometer', async (c) => {
  const b = await c.req.json().catch(() => ({}))
  const carId = Number(b.car_id)
  const km = intOrNull(b.km)
  const date = isDate(b.date) ? b.date : todayMY()
  if (!Number.isInteger(carId) || carId <= 0 || km === null) return c.json({ error: 'Car and km required' }, 400)
  const car = await getCar(c.env.DB, carId)
  if (!car) return c.json({ error: 'Not found' }, 404)
  if (!b.confirm) {
    const { good } = await carContext(c.env.DB, car)
    const probe: Point = { id: -1, km, date, source: 'probe' }
    if (good.length && cleanPoints([...good, probe]).good.length <= good.length) {
      const last = good[good.length - 1]
      return c.json({ error: `That does not fit your last reading (${last.km.toLocaleString('en-MY')} km on ${last.date}).`, needs_confirm: true }, 409)
    }
  }
  await c.env.DB.prepare('INSERT INTO odometer_readings (car_id, date, km) VALUES (?,?,?)').bind(carId, date, km).run()
  return c.json({ ok: true })
})

app.delete('/api/odometer/:id', async (c) => {
  await c.env.DB.prepare('DELETE FROM odometer_readings WHERE id = ?').bind(Number(c.req.param('id'))).run()
  return c.json({ ok: true })
})

// ---- reminders ----
function parseReminder(b: any): { v?: Pick<ReminderRow, 'car_id' | 'name' | 'interval_km' | 'interval_months' | 'last_done_date' | 'last_done_km'>; error?: string } {
  const name = str(b.name, 80)
  const car_id = Number(b.car_id)
  const interval_km = intOrNull(b.interval_km) || null
  const interval_months = intOrNull(b.interval_months) || null
  if (!name) return { error: 'Name required' }
  if (!Number.isInteger(car_id) || car_id <= 0) return { error: 'Pick a car' }
  if (!interval_km && !interval_months) return { error: 'Set a km or month interval' }
  const last_done_date = isDate(b.last_done_date) ? b.last_done_date : null
  const last_done_km = intOrNull(b.last_done_km)
  return { v: { car_id, name, interval_km, interval_months, last_done_date, last_done_km } }
}

app.post('/api/reminders', async (c) => {
  const { v, error } = parseReminder(await c.req.json().catch(() => ({})))
  if (!v) return c.json({ error }, 400)
  const r = await c.env.DB.prepare(
    'INSERT INTO service_reminders (car_id, name, interval_km, interval_months, last_done_date, last_done_km) VALUES (?,?,?,?,?,?)',
  ).bind(v.car_id, v.name, v.interval_km, v.interval_months, v.last_done_date, v.last_done_km).run()
  return c.json({ id: r.meta.last_row_id })
})

app.put('/api/reminders/:id', async (c) => {
  const { v, error } = parseReminder(await c.req.json().catch(() => ({})))
  if (!v) return c.json({ error }, 400)
  const id = Number(c.req.param('id'))
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE service_reminders SET name=?, interval_km=?, interval_months=?, last_done_date=?, last_done_km=? WHERE id=?')
      .bind(v.name, v.interval_km, v.interval_months, v.last_done_date, v.last_done_km, id),
    clearMarker(c.env.DB, id),
  ])
  return c.json({ ok: true })
})

app.delete('/api/reminders/:id', async (c) => {
  await c.env.DB.prepare('UPDATE service_reminders SET archived = 1 WHERE id = ?').bind(Number(c.req.param('id'))).run()
  return c.json({ ok: true })
})

/** Marks several reminders done in one go. Older entries never overwrite newer history, so past services can be filled in any order. */
export async function logService(db: D1Database, car: CarRow, ids: number[], date: string, kmIn: number | null) {
  const ctx = await carContext(db, car)
  const km = kmIn ?? kmAt(ctx.good, ctx.usage, date) // left blank: estimated for that date
  const stmts: D1PreparedStatement[] = []
  for (const id of ids) {
    stmts.push(
      db.prepare('UPDATE service_reminders SET last_done_date = ?1, last_done_km = ?2 WHERE id = ?3 AND car_id = ?4 AND (last_done_date IS NULL OR last_done_date <= ?1)').bind(date, km, id, car.id),
      clearMarker(db, id),
    )
  }
  if (kmIn !== null && !ctx.good.some((p) => p.date === date && p.km === kmIn)) {
    stmts.push(db.prepare('INSERT INTO odometer_readings (car_id, date, km) VALUES (?,?,?)').bind(car.id, date, kmIn))
  }
  await db.batch(stmts)
}

app.post('/api/service-log', async (c) => {
  const b = await c.req.json().catch(() => ({}))
  const car = await getCar(c.env.DB, Number(b.car_id))
  if (!car) return c.json({ error: 'Pick a car' }, 400)
  const ids: number[] = Array.isArray(b.ids) ? [...new Set<number>(b.ids.map(Number))].filter((n) => Number.isInteger(n) && n > 0).slice(0, 50) : []
  if (!ids.length) return c.json({ error: 'Tick what was done' }, 400)
  const date = isDate(b.date) ? b.date : todayMY()
  if (date > todayMY()) return c.json({ error: 'The date is in the future' }, 400)
  await logService(c.env.DB, car, ids, date, intOrNull(b.km))
  return c.json({ ok: true })
})

app.post('/api/reminders/:id/done', async (c) => {
  const id = Number(c.req.param('id'))
  const b = await c.req.json().catch(() => ({}))
  const r = await c.env.DB.prepare('SELECT car_id FROM service_reminders WHERE id = ?').bind(id).first<{ car_id: number }>()
  const car = r && (await getCar(c.env.DB, r.car_id))
  if (!car) return c.json({ error: 'Not found' }, 404)
  await logService(c.env.DB, car, [id], isDate(b.date) ? b.date : todayMY(), intOrNull(b.km))
  return c.json({ ok: true })
})

const DEFAULTS: { name: string; km: number | null; months: number | null }[] = [
  { name: 'Engine oil', km: 10000, months: 6 },
  { name: 'Tyre rotation', km: 10000, months: null },
  { name: 'Brake fluid', km: null, months: 24 },
  { name: 'Road tax', km: null, months: 12 },
  { name: 'Insurance', km: null, months: 12 },
]

app.post('/api/cars/:id/default-reminders', async (c) => {
  const carId = Number(c.req.param('id'))
  const stmts = DEFAULTS.map((d) =>
    c.env.DB.prepare('INSERT INTO service_reminders (car_id, name, interval_km, interval_months) VALUES (?,?,?,?)').bind(carId, d.name, d.km, d.months),
  )
  await c.env.DB.batch(stmts)
  return c.json({ ok: true })
})

export default app
