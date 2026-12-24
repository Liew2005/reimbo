// Service prediction: pure functions, no imports, covered by scripts/test-predict.mjs.
//  1. cleanPoints   drops odometer typos
//  2. usageRate     km per day from recent readings, with fallbacks
//  3. computeReminder   due date = km or months, whichever comes first
//  4. planVisits    groups upcoming work into workshop visits

const DAY = 86400000
const MAX_KM_PER_DAY = 1000 // faster than this between two readings means a typo
const WINDOW_DAYS = 90
const MIN_SPAN_DAYS = 14
export const SOON_DAYS = 30
export const SOON_KM = 1000

const toMs = (d: string) => Date.parse(d + 'T00:00:00Z')
export const daysBetween = (a: string, b: string) => Math.round((toMs(b) - toMs(a)) / DAY)
export const addDays = (d: string, n: number) => new Date(toMs(d) + n * DAY).toISOString().slice(0, 10)

export function addMonths(d: string, months: number): string {
  const [y, m, day] = d.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1 + months, 1))
  const last = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate()
  dt.setUTCDate(Math.min(day, last))
  return dt.toISOString().slice(0, 10)
}

export type Point = { id: number; km: number; date: string; source: string }

const plausible = (a: Point, b: Point) => b.km >= a.km && b.km - a.km <= MAX_KM_PER_DAY * Math.max(1, daysBetween(a.date, b.date))

/** Keeps the longest run of readings that make sense together, so one typo cannot throw everything off. */
export function cleanPoints(points: Point[]): { good: Point[]; ignored: Point[] } {
  const p = [...points].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.km - b.km))
  const len: number[] = [], prev: number[] = []
  let end = -1
  for (let i = 0; i < p.length; i++) {
    len[i] = 1
    prev[i] = -1
    for (let j = 0; j < i; j++) if (len[j] + 1 > len[i] && plausible(p[j], p[i])) { len[i] = len[j] + 1; prev[i] = j }
    if (end < 0 || len[i] >= len[end]) end = i
  }
  const keep = new Set<number>()
  for (let i = end; i >= 0; i = prev[i]) keep.add(i)
  return { good: p.filter((_, i) => keep.has(i)), ignored: p.filter((_, i) => !keep.has(i)) }
}

export type Usage = { per_day: number; basis: 'recent' | 'older' | 'manual' | 'lifetime' } | null

/** Average km per day. Recent readings win, then older ones, then the figure typed in by the user, then the car's lifetime average. */
export function usageRate(good: Point[], car: { monthly_km: number | null; registered: string | null }): Usage {
  const last = good[good.length - 1]
  if (last) {
    const slope = (from: Point) => (last.km - from.km) / daysBetween(from.date, last.date)
    const recent = good.find((p) => daysBetween(p.date, last.date) <= WINDOW_DAYS)!
    if (daysBetween(recent.date, last.date) >= MIN_SPAN_DAYS && slope(recent) > 0) return { per_day: slope(recent), basis: 'recent' }
    const older = [...good].reverse().find((p) => daysBetween(p.date, last.date) >= MIN_SPAN_DAYS && p.km < last.km)
    if (older) return { per_day: slope(older), basis: 'older' }
  }
  if (car.monthly_km) return { per_day: car.monthly_km / 30.44, basis: 'manual' }
  if (last && car.registered && daysBetween(car.registered, last.date) >= 180) return { per_day: last.km / daysBetween(car.registered, last.date), basis: 'lifetime' }
  return null
}

/** Best guess of the odometer on any date: between readings, or carried forward at the usual rate. */
export function kmAt(good: Point[], usage: Usage, date: string): number | null {
  if (!good.length) return null
  const after = good.find((p) => p.date >= date)
  const before = [...good].reverse().find((p) => p.date <= date)
  if (before && after) {
    const span = daysBetween(before.date, after.date)
    return span === 0 ? before.km : Math.round(before.km + ((after.km - before.km) * daysBetween(before.date, date)) / span)
  }
  const rate = usage?.per_day ?? 0
  if (before) return Math.round(before.km + rate * daysBetween(before.date, date))
  return Math.max(0, Math.round(after!.km - rate * daysBetween(date, after!.date)))
}

export type ReminderRow = {
  id: number
  car_id: number
  name: string
  interval_km: number | null
  interval_months: number | null
  last_done_date: string | null
  last_done_km: number | null
  template_key: string | null
  first_km: number | null
}

export type Ctx = { odo: Point | null; est_km: number | null; usage: Usage; today: string }

export function computeReminder(r: ReminderRow, { odo, est_km, usage, today }: Ctx) {
  let next_km = r.interval_km && r.last_done_km !== null ? r.last_done_km + r.interval_km : null
  // Schedule item with no history on a car that has not reached its first interval yet: due at that interval.
  if (next_km === null && r.template_key && r.interval_km && !r.last_done_date && odo) {
    const first = r.first_km ?? r.interval_km
    if (odo.km < first) next_km = first
  }
  const next_date = r.interval_months && r.last_done_date ? addMonths(r.last_done_date, r.interval_months) : null
  const km_left = next_km !== null && est_km !== null ? next_km - est_km : null
  const days_left = next_date ? daysBetween(today, next_date) : null

  const km_date = km_left === null ? null : km_left <= 0 ? today : usage ? addDays(today, Math.min(36500, Math.ceil(km_left / usage.per_day))) : null
  const due_by = km_date && (!next_date || km_date < next_date) ? ('km' as const) : next_date ? ('time' as const) : null
  const due_date = due_by === 'km' ? km_date : next_date
  const due_days = due_date ? daysBetween(today, due_date) : null

  // Overdue needs a passed date or a real reading; an estimate alone only says "due about now".
  let status: 'ok' | 'soon' | 'overdue' | 'unknown' = 'ok'
  if (km_left === null && days_left === null) status = 'unknown'
  else if ((days_left !== null && days_left < 0) || (next_km !== null && odo && odo.km > next_km)) status = 'overdue'
  else if ((km_left !== null && km_left <= SOON_KM) || (due_days !== null && due_days <= SOON_DAYS)) status = 'soon'

  const parts: number[] = []
  if (km_left !== null && r.interval_km) parts.push(1 - km_left / (r.last_done_km === null ? r.first_km ?? r.interval_km : r.interval_km))
  if (days_left !== null && r.last_done_date && next_date) {
    const total = daysBetween(r.last_done_date, next_date)
    if (total > 0) parts.push(1 - days_left / total)
  }
  const progress = parts.length ? Math.max(0, Math.min(1, Math.max(...parts))) : 0
  return { ...r, next_km, next_date, km_left, days_left, due_date, due_days, due_by, status, progress }
}

export type Computed = ReturnType<typeof computeReminder>
export type Visit = { date: string; km: number | null; items: { id: number; name: string }[] }

export const PAPERWORK = /road ?tax|insurance|insurans|cukai/i
const GROUP_DAYS = 45

/** Projects every reminder forward and merges work that falls close together into one visit. */
export function planVisits(list: Computed[], { est_km, usage, today }: Ctx, horizonDays = 730): Visit[] {
  const end = addDays(today, horizonDays)
  const events: { date: string; id: number; name: string }[] = []
  for (const r of list) {
    if (!r.due_date || PAPERWORK.test(r.name)) continue
    let d = r.due_date < today ? today : r.due_date
    for (let n = 0; n < 24 && d <= end; n++) {
      events.push({ date: d, id: r.id, name: r.name })
      const next: string[] = []
      if (r.interval_months) next.push(addMonths(d, r.interval_months))
      if (r.interval_km && usage) next.push(addDays(d, Math.max(1, Math.round(r.interval_km / usage.per_day))))
      if (!next.length) break
      d = next.sort()[0]
    }
  }
  events.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id))
  const visits: Visit[] = []
  for (const e of events) {
    const v = visits[visits.length - 1]
    if (v && daysBetween(v.date, e.date) <= GROUP_DAYS && !v.items.some((i) => i.id === e.id)) v.items.push({ id: e.id, name: e.name })
    else visits.push({ date: e.date, km: est_km !== null && usage ? Math.round(est_km + usage.per_day * daysBetween(today, e.date)) : null, items: [{ id: e.id, name: e.name }] })
  }
  return visits
}

/** Which email is due for a reminder: 's' within 30 days, 'w' within 7, 'o' overdue. `last` is the stored marker, e.g. 's2026-12-01'. */
export function emailStage(r: Computed, last: string | null, today: string): 's' | 'w' | 'o' | null {
  if (r.status !== 'soon' && r.status !== 'overdue') return null
  const stage = r.status === 'overdue' ? 'o' : r.due_days !== null && r.due_days <= 7 ? 'w' : 's'
  if (!last) return stage
  const age = daysBetween(last.slice(1), today)
  if (age > 60) return stage
  const rank = { s: 0, w: 1, o: 2 } as Record<string, number>
  if (rank[stage] > (rank[last[0]] ?? 0)) return stage
  return stage === 'o' && age >= 7 ? stage : null
}
