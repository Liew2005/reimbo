import { Hono } from 'hono'
import { type Env, intOrNull, isDate, todayMY } from './env'
import { cleanPoints } from './predict'
import { parseScan, reminderKind, type Scan, SCAN_PROMPT, serviceKinds } from './receipt'
import { carContext, getCar, getReminders, logService } from './service'
import { kvGet, kvSet } from './twofa'

// Reads service receipts with Workers AI (in the deployer's own Cloudflare account) and suggests service log entries.
// Nothing is logged until the user confirms it.

const app = new Hono<{ Bindings: Env }>()

// Mistral Small read our test receipts best (creased, sideways, handwritten). About 90 neurons a receipt,
// so DAILY_LIMIT stays well inside the free 10,000 neurons a day, even on a paid Workers plan.
const MODEL = '@cf/mistralai/mistral-small-3.1-24b-instruct'
const DAILY_LIMIT = 60
const MAX_IMAGE = 5 * 1024 * 1024
const IMAGES = ['image/jpeg', 'image/png', 'image/webp']
const RELEVANT = "e.category IN ('service', 'parts', 'road_tax', 'insurance')"

class ScanStop extends Error {}
const unreadable = (error: string): Scan => ({ lines: [], km: null, plate: null, labour: false, error })

function base64(buf: ArrayBuffer): string {
  const b = new Uint8Array(buf)
  let s = ''
  for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768))
  return btoa(s)
}

/** One credit per AI read. The allowance resets at 00:00 UTC, like Cloudflare's. */
async function spend(db: D1Database) {
  const day = new Date().toISOString().slice(0, 10)
  const [d, n] = ((await kvGet(db, 'scan_count')) ?? '').split(':')
  const used = d === day ? Number(n) || 0 : 0
  if (used >= DAILY_LIMIT) throw new ScanStop(`Daily limit of ${DAILY_LIMIT} receipts reached, to stay on the free plan. Carry on after 8 am.`)
  await kvSet(db, 'scan_count', `${day}:${used + 1}`)
}

async function readReceipt(env: Env, r: { r2_key: string; content_type: string | null }): Promise<Scan> {
  const obj = await env.RECEIPTS.get(r.r2_key)
  if (!obj) return unreadable('File missing')
  const type = r.content_type ?? ''
  const buf = await obj.arrayBuffer()
  const ai = env.AI as any
  let content: unknown
  try {
    if (type === 'application/pdf') {
      const [doc] = await ai.toMarkdown([{ name: 'receipt.pdf', blob: new Blob([buf], { type }) }])
      const text = String(doc?.data ?? '').split('## Contents').pop()!.trim().slice(0, 8000)
      if (text.length < 40) return unreadable('This PDF is a scan without text. Upload it as a photo to read it.')
      content = `${SCAN_PROMPT}\n\nReceipt text:\n${text}`
    } else if (IMAGES.includes(type)) {
      if (buf.byteLength > MAX_IMAGE) return unreadable('Photo too large to read')
      content = [{ type: 'text', text: SCAN_PROMPT }, { type: 'image_url', image_url: { url: `data:${type};base64,${base64(buf)}` } }]
    } else return unreadable('This file type cannot be read')
    await spend(env.DB)
    const out = await ai.run(MODEL, { messages: [{ role: 'user', content }], max_tokens: 1500, temperature: 0 })
    return parseScan(out?.choices?.[0]?.message?.content ?? out?.response) ?? unreadable('Could not make out this receipt')
  } catch (e) {
    if (e instanceof ScanStop) throw e
    const msg = e instanceof Error ? e.message : String(e)
    console.error('scan failed', msg)
    // Not saved, so it can be tried again.
    throw new ScanStop(/neuron|allocation|quota|limit|429|4006/i.test(msg) ? "Cloudflare's free AI allowance is used up for today. Carry on after 8 am." : 'The AI did not answer. Try again in a minute.')
  }
}

type ExpenseRow = { id: number; car_id: number; date: string; category: string; vendor: string | null; note: string | null; odometer_km: number | null; service_state: string | null }
type ReceiptRow = { id: number; expense_id: number; r2_key: string; content_type: string | null; scan: string | null }

/** What an expense says about servicing, from its receipts (once read), note and category. */
async function suggest(db: D1Database, expenses: ExpenseRow[], receipts: ReceiptRow[], carId: number) {
  const car = (await getCar(db, carId))!
  const reminders = await getReminders(db, carId)
  const ctx = await carContext(db, car)
  const plate = (await db.prepare('SELECT plate FROM cars WHERE id = ?').bind(carId).first<{ plate: string | null }>())?.plate?.toUpperCase().replace(/[^A-Z0-9]/g, '') || null
  return expenses.map((e) => {
    const own = receipts.filter((r) => r.expense_id === e.id)
    const scans = own.flatMap((r) => (r.scan ? [JSON.parse(r.scan) as Scan] : []))
    const lines = scans.flatMap((s) => s.lines)
    const kinds = serviceKinds([...lines, e.note ?? ''])
    if (e.category === 'road_tax' || e.category === 'insurance') kinds.add(e.category)
    const matched = reminders.filter((r) => { const k = reminderKind(r); return k !== null && kinds.has(k) })
    const items = matched.map((r) => ({ id: r.id, name: r.name, already: !!r.last_done_date && r.last_done_date >= e.date }))

    let km = e.odometer_km ?? scans.find((s) => s.km)?.km ?? null
    let warning: string | null = null
    if (km !== null && ctx.good.length && !ctx.good.some((p) => p.km === km) && cleanPoints([...ctx.good, { id: -1, km, date: e.date, source: 'probe' }]).good.length <= ctx.good.length) {
      warning = `The receipt seems to say ${km.toLocaleString('en-MY')} km, which does not fit your other readings.`
      km = null
    }
    const seen = scans.find((s) => s.plate)?.plate
    if (plate && seen && seen !== plate) warning = `The receipt is for ${seen}, not ${plate}.`
    // A parts shop bill proves the parts were bought, not that they were fitted.
    const parts_only = e.category === 'parts' && scans.length > 0 && !scans.some((s) => s.labour)
    return {
      expense_id: e.id, date: e.date, vendor: e.vendor, note: e.note, km, items, lines, parts_only, warning,
      receipts: own.map((r) => r.id),
      unread: own.filter((r) => !r.scan).length,
      errors: scans.flatMap((s) => (s.error ? [s.error] : [])),
    }
  })
}

const EXPENSE_COLS = 'e.id, e.car_id, e.date, e.category, e.vendor, e.note, e.odometer_km, e.service_state'
const receiptsFor = async (db: D1Database, where: string, arg: number) =>
  (await db.prepare(`SELECT r.id, r.expense_id, r.r2_key, r.content_type, r.scan FROM receipts r JOIN expenses e ON e.id = r.expense_id WHERE ${where} ORDER BY r.id`).bind(arg).all<ReceiptRow>()).results

/** Expenses that may hold service history and have not been reviewed, newest first. */
app.get('/api/scan', async (c) => {
  const carId = Number(c.req.query('car_id'))
  if (!(await getCar(c.env.DB, carId))) return c.json({ error: 'Not found' }, 404)
  const { results } = await c.env.DB.prepare(`SELECT ${EXPENSE_COLS} FROM expenses e WHERE e.car_id = ? AND e.service_state IS NULL AND ${RELEVANT} ORDER BY e.date DESC, e.id DESC LIMIT 200`).bind(carId).all<ExpenseRow>()
  const receipts = await receiptsFor(c.env.DB, `e.car_id = ? AND e.service_state IS NULL AND ${RELEVANT}`, carId)
  return c.json(await suggest(c.env.DB, results, receipts, carId))
})

/** Reads the receipts of one expense (skipping any already read) and returns the suggestion. */
app.post('/api/scan/:expenseId', async (c) => {
  if (!c.env.AI) return c.json({ error: 'Receipt scanning is not set up. Add the "ai" binding to wrangler.local.jsonc (see docs/DEPLOY.md) and deploy again.' }, 501)
  const id = Number(c.req.param('expenseId'))
  const e = await c.env.DB.prepare(`SELECT ${EXPENSE_COLS} FROM expenses e WHERE e.id = ?`).bind(id).first<ExpenseRow>()
  if (!e) return c.json({ error: 'Not found' }, 404)
  const receipts = await receiptsFor(c.env.DB, 'e.id = ?', id)
  for (const r of receipts) {
    if (r.scan) continue
    try {
      r.scan = JSON.stringify(await readReceipt(c.env, r))
    } catch (x) {
      if (x instanceof ScanStop) return c.json({ error: x.message }, 503)
      throw x
    }
    await c.env.DB.prepare('UPDATE receipts SET scan = ? WHERE id = ?').bind(r.scan, r.id).run()
  }
  return c.json((await suggest(c.env.DB, [e], receipts, e.car_id))[0])
})

/** Confirms a suggestion: logs the ticked items, or marks the expense as nothing to log. */
app.post('/api/scan/:expenseId/apply', async (c) => {
  const id = Number(c.req.param('expenseId'))
  const b = await c.req.json().catch(() => ({}))
  const e = await c.env.DB.prepare('SELECT car_id, date FROM expenses WHERE id = ?').bind(id).first<{ car_id: number; date: string }>()
  const car = e && (await getCar(c.env.DB, e.car_id))
  if (!e || !car) return c.json({ error: 'Not found' }, 404)
  const ids: number[] = Array.isArray(b.ids) ? [...new Set<number>(b.ids.map(Number))].filter((n) => Number.isInteger(n) && n > 0).slice(0, 50) : []
  const date = isDate(b.date) ? b.date : e.date
  if (date > todayMY()) return c.json({ error: 'The date is in the future' }, 400)
  if (ids.length) await logService(c.env.DB, car, ids, date, intOrNull(b.km))
  await c.env.DB.prepare('UPDATE expenses SET service_state = ? WHERE id = ?').bind(ids.length ? 'logged' : 'skipped', id).run()
  return c.json({ ok: true })
})

export default app
