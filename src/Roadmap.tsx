import { useMemo, useState } from 'react'
import { findSchedule, intervalFor, matchReminder, SCHEDULES } from '../worker/schedules'
import { api } from './api'
import { Sheet } from './sheet'
import type { CarProfile, Reminder } from './types'
import { km, today } from './util'

const every = (k: number | null, m: number | null) => 'every ' + [k && `${km(k)} km`, m && (m % 12 === 0 ? `${m / 12} yr` : `${m} mo`)].filter(Boolean).join(' / ')

/** Pick the car model, review the manufacturer's items, then add them as reminders. */
export function RoadmapSheet({ car, reminders, onClose, onSaved }: { car: CarProfile; reminders: Reminder[]; onClose: () => void; onSaved: () => void }) {
  const [model, setModel] = useState(car.model_key ?? '')
  const [year, setYear] = useState(car.year ? String(car.year) : '')
  const [registered, setRegistered] = useState(car.registered ?? '')
  const [monthly, setMonthly] = useState(car.monthly_km ? String(car.monthly_km) : '')
  const [heavy, setHeavy] = useState(!!car.heavy_use)
  const [changed, setChanged] = useState<Record<string, boolean>>({})
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  const schedule = findSchedule(model)
  const rows = useMemo(() => (schedule?.items ?? []).map((item) => {
    const iv = intervalFor(item, heavy)
    const old = matchReminder(item, reminders)
    const same = !!old && old.interval_km === iv.km && old.interval_months === iv.months
    return { item, iv, old, same }
  }), [schedule, heavy, reminders])
  // New items start ticked. Anything already tracked with a different interval is the user's call.
  const ticked = (r: (typeof rows)[number]) => changed[r.item.key] ?? (!r.old || r.same || r.old.template_key === r.item.key)

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setErr('')
    try {
      await api.post(`/cars/${car.id}/roadmap`, {
        model_key: model, year: year || null, registered: registered || null, monthly_km: monthly || null, heavy_use: heavy,
        items: rows.filter(ticked).map((r) => r.item.key),
      })
      onSaved()
    } catch (x) { setErr(x instanceof Error ? x.message : 'Failed'); setBusy(false) }
  }

  return (
    <Sheet title="Service roadmap" onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <label>
          <span className="lab">Car model</span>
          <select value={model} onChange={(e) => { setModel(e.target.value); setChanged({}) }}>
            <option value="">Choose{'\u2026'}</option>
            {SCHEDULES.map((s) => <option key={s.key} value={s.key}>{s.label}, {s.years}</option>)}
          </select>
        </label>
        {!schedule && <p className="muted" style={{ margin: 0, fontSize: 14 }}>Not listed? Close this and add your own reminders from the service book.</p>}
        {schedule && (
          <>
            <div className="row2">
              <label><span className="lab">Year</span><input inputMode="numeric" maxLength={4} value={year} onChange={(e) => setYear(e.target.value.replace(/\D/g, ''))} placeholder="optional" /></label>
              <label><span className="lab">Registered</span><input type="date" value={registered} max={today()} onChange={(e) => setRegistered(e.target.value)} /></label>
            </div>
            <label>
              <span className="lab">Rough km per month</span>
              <input inputMode="numeric" value={monthly} onChange={(e) => setMonthly(e.target.value.replace(/\D/g, ''))} placeholder="1500, used until there are enough readings" />
            </label>
            <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
              <input type="checkbox" checked={heavy} onChange={(e) => setHeavy(e.target.checked)} style={{ marginTop: 3 }} />
              <span>Heavy use <span className="muted" style={{ display: 'block', fontSize: 13 }}>Mostly short trips, long idling or dusty roads. Shortens the engine oil interval.</span></span>
            </label>
            <div>
              <div className="group-h"><span className="lab">Recommended</span><span className="muted" style={{ fontSize: 12 }}>whichever comes first</span></div>
              {rows.map((r) => (
                <label key={r.item.key} className="checkrow" style={{ gridTemplateColumns: '22px 1fr', alignItems: 'start' }}>
                  <input type="checkbox" checked={ticked(r)} onChange={(e) => setChanged((c) => ({ ...c, [r.item.key]: e.target.checked }))} style={{ marginTop: 3 }} />
                  <span>
                    <b style={{ fontWeight: 600 }}>{r.item.name}</b>
                    <span className="muted" style={{ display: 'block', fontSize: 13 }}>
                      {every(r.iv.km, r.iv.months)}
                      {r.item.note && <><br />{r.item.note}</>}
                      <br />Source: <a href={schedule.sources[r.item.source].url} target="_blank" rel="noreferrer" style={{ color: 'var(--accent)' }}>{schedule.sources[r.item.source].label}</a>
                    </span>
                    {r.old && !r.same && <span className="tag warn" style={{ height: 'auto', whiteSpace: 'normal', marginTop: 4, padding: '3px 8px' }}>You track this {every(r.old.interval_km, r.old.interval_months)}. Tick to switch; history is kept.</span>}
                  </span>
                </label>
              ))}
            </div>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>A guide, not a replacement for your service book. If they differ, follow the book.</p>
          </>
        )}
        {err && <p className="error">{err}</p>}
        <button className="btn" disabled={busy || !schedule}>{busy ? 'Saving\u2026' : 'Save roadmap'}</button>
      </form>
    </Sheet>
  )
}
