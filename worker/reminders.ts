import { mailFrom, todayMY } from './env'
import { daysBetween, emailStage, SOON_DAYS, SOON_KM } from './predict'
import { dueReminders } from './service'
import { kvGet, kvSet } from './twofa'

type Env = { DB: D1Database; RESEND_API_KEY?: string; REMINDER_EMAIL?: string; MAIL_FROM?: string }
type Due = Awaited<ReturnType<typeof dueReminders>>['due'][number]

const NUDGE_DAYS = 30 // ask for a fresh odometer reading at most this often
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const km = (n: number) => n.toLocaleString('en-MY')
const day = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

export function line(r: Due): string {
  const bits: string[] = []
  if (r.status === 'overdue') {
    if (r.km_left !== null && r.km_left < 0) bits.push(`about ${km(-r.km_left)} km over`)
    if (r.days_left !== null && r.days_left < 0) bits.push(`${-r.days_left} days over`)
  } else {
    if (r.due_date && r.due_days !== null) bits.push(r.due_days <= 0 ? 'due about now' : `${r.due_by === 'km' ? 'around' : 'by'} ${day(r.due_date)}`)
    if (r.km_left !== null && r.km_left > 0 && (r.km_left <= SOON_KM || (r.due_by === 'km' && (r.due_days ?? 99) <= SOON_DAYS))) bits.push(`about ${km(r.km_left)} km left`)
  }
  return `${r.name} (${r.car_name}): ${bits.join(', ')}`
}

/**
 * Daily job. Each item is mailed about 30 days before its predicted date, again at 7 days, then weekly once overdue.
 * Cars with an old odometer reading get a nudge, because the predictions depend on it.
 */
export async function runReminders(env: Env): Promise<{ sent: number; skipped: string }> {
  if (!env.RESEND_API_KEY || !env.REMINDER_EMAIL) return { sent: 0, skipped: 'email not configured' }
  const today = todayMY()
  const { due, stale } = await dueReminders(env.DB)

  const fresh: { r: Due; stage: string }[] = []
  for (const r of due) {
    const stage = emailStage(r, await kvGet(env.DB, `reminder_sent_${r.id}`), today)
    if (stage) fresh.push({ r, stage })
  }
  const nudge: typeof stale = []
  for (const s of stale) {
    const last = await kvGet(env.DB, `odo_nudge_${s.car_id}`)
    if (!last || daysBetween(last, today) >= NUDGE_DAYS) nudge.push(s)
  }
  if (!fresh.length && !nudge.length) return { sent: 0, skipped: due.length ? 'already reminded' : 'nothing due' }

  const overdue = fresh.filter((f) => f.r.status === 'overdue').map((f) => line(f.r))
  const soon = fresh.filter((f) => f.r.status === 'soon').map((f) => line(f.r))
  const odo = nudge.map((s) => `${s.car_name}: last reading ${km(s.km)} km on ${day(s.date)}`)
  const counts = [overdue.length && `${overdue.length} overdue`, soon.length && `${soon.length} due soon`].filter(Boolean).join(', ')
  const subject = counts ? `Reimbo: ${counts}` : 'Reimbo: time for a new odometer reading'

  const sections: [string, string, string[]][] = [
    ['Overdue', '#b42318', overdue],
    ['Due soon', '#9a4a07', soon],
    ['Update your odometer', '#14532d', odo],
  ]
  const shown = sections.filter(([, , list]) => list.length)
  const footer = 'Dates are estimates from your usual mileage. Open Reimbo, then Service, to update the odometer or log a service.'
  const text = shown.map(([t, , list]) => `${t.toUpperCase()}\n${list.map((l) => '  - ' + l).join('\n')}\n`).join('\n') + '\n' + footer + '\n'
  const html = `<div style="font-family:system-ui,sans-serif;color:#1c1f1d;max-width:480px">
<h2 style="margin:0 0 12px;color:#14532d">${esc(subject)}</h2>
${shown.map(([t, colour, list]) => `<p style="margin:12px 0 4px;color:${colour};font-weight:600">${t}</p><ul>${list.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`).join('\n')}
<p style="color:#5b615d">${footer}</p></div>`

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: mailFrom(env), to: [env.REMINDER_EMAIL], subject, text, html }),
  })
  if (!res.ok) throw new Error(`Resend ${res.status}: ${await res.text()}`)
  for (const f of fresh) await kvSet(env.DB, `reminder_sent_${f.r.id}`, f.stage + today)
  for (const s of nudge) await kvSet(env.DB, `odo_nudge_${s.car_id}`, today)
  return { sent: fresh.length + nudge.length, skipped: '' }
}
