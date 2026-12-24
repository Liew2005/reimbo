import { useCallback, useEffect, useState } from 'react'
import { PAPERWORK } from '../worker/predict'
import { api, ApiError } from './api'
import { RoadmapSheet } from './Roadmap'
import { ScanSheet } from './Scan'
import { Sheet } from './sheet'
import type { Reminder, ScanItem, ServiceData, Visit } from './types'
import { Icon } from './ui'
import { fmtDate, km, monthLabel, today } from './util'

type Props = { carId: number; toast: (m: string) => void; onChanged: () => void }

const DOT = ' \u00b7 '

export function statusText(r: Reminder): string {
  if (r.status === 'unknown') return 'Set last done'
  if (r.status === 'overdue') {
    const parts: string[] = []
    if (r.km_left !== null && r.km_left < 0) parts.push(`${km(-r.km_left)} km over`)
    if (r.days_left !== null && r.days_left < 0) parts.push(`${-r.days_left} days over`)
    return parts.join(DOT)
  }
  if (r.due_days === null) return r.km_left !== null ? `${km(r.km_left)} km left` : 'OK'
  if (r.due_days <= 0) return 'Due about now'
  if (r.due_days <= 60) return `In ${r.due_days} days`
  return monthLabel(r.due_date!.slice(0, 7))
}

function detail(r: Reminder): string {
  const every = [r.interval_km && `${km(r.interval_km)} km`, r.interval_months && `${r.interval_months} mo`].filter(Boolean).join(' / ')
  return [
    r.km_left !== null && r.km_left > 0 && `~${km(r.km_left)} km left`,
    `every ${every}`,
    r.last_done_date ? `last ${fmtDate(r.last_done_date)}` : r.next_km !== null && `first at ${km(r.next_km)} km`,
  ].filter(Boolean).join(DOT)
}

const BASIS = { recent: 'from your last 90 days', older: 'from your older readings', manual: 'from the figure you typed in', lifetime: "from the car's lifetime average" }
const barColor = (s: Reminder['status']) => (s === 'overdue' ? 'var(--bad)' : s === 'soon' ? 'var(--warn)' : 'var(--accent)')

export function Service({ carId, toast, onChanged }: Props) {
  const [data, setData] = useState<ServiceData | null>(null)
  const [odo, setOdo] = useState('')
  const [log, setLog] = useState<number[] | null>(null)
  const [roadmap, setRoadmap] = useState(false)
  const [scan, setScan] = useState(false)
  const [edit, setEdit] = useState<Reminder | 'new' | null>(null)
  const [err, setErr] = useState('')

  const load = useCallback(() => {
    api.get<ServiceData>(`/service?car_id=${carId}`).then((d) => { setData(d); setErr(''); onChanged() }).catch((e) => setErr(e.message))
  }, [carId, onChanged])
  useEffect(load, [load])

  async function saveOdo(e: React.FormEvent) {
    e.preventDefault()
    if (!odo) return
    const body = { car_id: carId, km: Number(odo), date: today() }
    try {
      try {
        await api.post('/odometer', body)
      } catch (x) {
        if (!(x instanceof ApiError && x.needsConfirm)) throw x
        if (!confirm(`${x.message}\n\nSave ${km(Number(odo))} km anyway?`)) return
        await api.post('/odometer', { ...body, confirm: true })
      }
      setOdo('')
      toast('Odometer updated')
      load()
    } catch (x) { toast(x instanceof Error ? x.message : 'Failed') }
  }

  async function addDefaults() {
    await api.post(`/cars/${carId}/default-reminders`, {})
    load()
  }

  if (err && !data) return <p className="error">{err}</p>
  if (!data) return <><div className="pagehead"><h1 className="disp">Service</h1></div><p className="muted">Loading{'\u2026'}</p></>

  const { odometer, estimate, reminders, visits, ignored } = data
  const unknown = reminders.filter((r) => r.status === 'unknown' && !PAPERWORK.test(r.name))
  const readingOld = odometer && (Date.parse(data.today) - Date.parse(odometer.date)) / 86400000 > 30

  return (
    <>
      <div className="pagehead">
        <h1 className="disp">Service</h1>
        {reminders.length > 0 && <button className="btn sm" onClick={() => setLog([])}>Log service</button>}
      </div>
      <div className="stack">
        <form className="card" onSubmit={saveOdo} style={{ display: 'grid', gap: 10 }}>
          <span className="lab">Odometer{estimate && estimate.km !== odometer?.km ? ', estimated today' : ''}</span>
          <div className="odo mono">{estimate ? `${estimate.km !== odometer?.km ? '~' : ''}${km(estimate.km)} km` : odometer ? `${km(odometer.km)} km` : '\u2014'}</div>
          {odometer && (
            <span className="muted" style={{ fontSize: 13 }}>
              Last reading {km(odometer.km)} km on {fmtDate(odometer.date)}
              {estimate && <><br />About {km(estimate.per_month)} km a month, {BASIS[estimate.basis]}</>}
            </span>
          )}
          {readingOld && <span className="tag warn" style={{ justifySelf: 'start' }}><Icon name="alert" size={12} />Over 30 days old. A new reading sharpens the dates.</span>}
          {odometer && !estimate && <span className="muted" style={{ fontSize: 13 }}>Add another reading in two weeks or so, or set your monthly km in the roadmap, to get predicted dates.</span>}
          {ignored.map((p) => (
            <span key={p.source + p.id} className="muted between" style={{ fontSize: 13 }}>
              <span>Ignored {km(p.km)} km on {fmtDate(p.date)}: does not fit the others{p.source === 'expense' ? ' (fix it in Expenses)' : ''}</span>
              {p.source === 'reading' && <button type="button" className="linkbtn danger" onClick={async () => { await api.del(`/odometer/${p.id}`); load() }}>Delete</button>}
            </span>
          ))}
          <div style={{ display: 'flex', gap: 8 }}>
            <input inputMode="numeric" placeholder="New reading, km" value={odo} onChange={(e) => setOdo(e.target.value.replace(/\D/g, ''))} aria-label="New odometer reading" />
            <button className="btn sm" style={{ height: 48 }} disabled={!odo}>Update</button>
          </div>
        </form>

        {!data.car.model_key && (
          <div className="card" style={{ display: 'grid', gap: 10 }}>
            <b style={{ fontSize: 16 }}>Get the service roadmap for your car</b>
            <span className="muted" style={{ fontSize: 14 }}>Pick your model and Reimbo adds what the manufacturer recommends, then predicts when each item is due.</span>
            <button className="btn sm" style={{ justifySelf: 'start' }} onClick={() => setRoadmap(true)}>Choose my car</button>
          </div>
        )}

        {unknown.length > 0 && (
          <div className="card" style={{ display: 'grid', gap: 10 }}>
            <b style={{ fontSize: 16 }}>{unknown.length} {unknown.length === 1 ? 'item needs' : 'items need'} a starting point</b>
            <span className="muted" style={{ fontSize: 14 }}>Scan the receipts you already uploaded, or log a past service from the service book. No record? Ask the workshop to check these at your next visit: {unknown.map((r) => r.name).join(', ')}.</span>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button className="btn sm" onClick={() => setScan(true)}>Scan receipts</button>
              <button className="btn2 sm" onClick={() => setLog([])}>Log a past service</button>
            </div>
          </div>
        )}

        {visits.length > 0 && <Visits visits={visits} />}

        {reminders.length === 0 ? (
          <div className="empty">
            <Icon name="gauge" size={40} />
            <h2 className="disp" style={{ fontSize: 22 }}>No reminders yet</h2>
            <p className="muted">Track oil, tyres, road tax and insurance by km or months.</p>
            <button className="btn sm" onClick={addDefaults}>Add common reminders</button>
          </div>
        ) : (
          <section>
            <div className="group-h">
              <span className="lab">All items</span>
              <span style={{ display: 'flex', gap: 14 }}>
                <button className="linkbtn" onClick={() => setScan(true)}>Scan receipts</button>
                {data.car.model_key && <button className="linkbtn" onClick={() => setRoadmap(true)}>Roadmap</button>}
                <button className="linkbtn" onClick={() => setEdit('new')}>Add</button>
              </span>
            </div>
            {reminders.map((r) => (
              <div className="rem" key={r.id}>
                <div className="between">
                  <b style={{ fontSize: 16 }}>{r.name}</b>
                  <span className={'tag ' + (r.status === 'overdue' ? 'bad' : r.status === 'soon' ? 'warn' : r.status === 'unknown' ? 'plain' : 'ok')}>{statusText(r)}</span>
                </div>
                <div className="bar"><i style={{ width: `${Math.max(3, Math.min(100, r.progress * 100))}%`, background: barColor(r.status) }} /></div>
                <div className="between">
                  <span className="muted" style={{ fontSize: 13 }}>{detail(r)}</span>
                  <span style={{ display: 'flex', gap: 14, flex: 'none' }}>
                    <button className="linkbtn" onClick={() => setEdit(r)}>Edit</button>
                    <button className="linkbtn" onClick={() => setLog([r.id])}>Done</button>
                  </span>
                </div>
              </div>
            ))}
          </section>
        )}
      </div>
      {log && <LogSheet carId={carId} reminders={reminders} preset={log} onClose={() => setLog(null)} onSaved={(n) => { setLog(null); toast(`${n} ${n === 1 ? 'item' : 'items'} logged`); load() }} />}
      {scan && <ScanSheet carId={carId} toast={toast} onClose={(changed) => { setScan(false); if (changed) load() }} />}
      {roadmap && <RoadmapSheet car={data.car} reminders={reminders} onClose={() => setRoadmap(false)} onSaved={() => { setRoadmap(false); toast('Roadmap saved'); load() }} />}
      {edit && <ReminderSheet carId={carId} r={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load() }} />}
    </>
  )
}

function Visits({ visits }: { visits: Visit[] }) {
  const [all, setAll] = useState(false)
  const now = today()
  return (
    <section>
      <div className="group-h"><span className="lab">Coming up</span><span className="muted" style={{ fontSize: 12 }}>predicted, next 2 years</span></div>
      <ol className="visits">
        {(all ? visits : visits.slice(0, 3)).map((v) => (
          <li key={v.date}>
            <div className="between">
              <b>{v.date <= now ? 'Now' : `Around ${fmtDate(v.date)}`}</b>
              {v.km !== null && <span className="mono muted" style={{ fontSize: 13 }}>~{km(Math.round(v.km / 100) * 100)} km</span>}
            </div>
            <div className="muted" style={{ fontSize: 14 }}>{v.items.map((i) => i.name).join(DOT)}</div>
          </li>
        ))}
      </ol>
      {visits.length > 3 && <button className="linkbtn" onClick={() => setAll(!all)}>{all ? 'Show less' : `Show ${visits.length - 3} more`}</button>}
    </section>
  )
}

/** Tick everything done at one service. Also used for past services and after saving a Service expense. */
export function LogSheet({ carId, reminders, preset, date: d0, km: k0, title, expenseId, onClose, onSaved }: {
  carId: number; reminders: Reminder[]; preset: number[]; date?: string; km?: string; title?: string; expenseId?: number; onClose: () => void; onSaved: (n: number) => void
}) {
  const [date, setDate] = useState(d0 ?? today())
  const [k, setK] = useState(k0 ?? '')
  const [sel, setSel] = useState<Set<number>>(new Set(preset))
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const toggle = (id: number) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })

  // For a just-saved expense: read its receipt and tick what it lists. Ticks made by hand meanwhile are kept.
  const [hint, setHint] = useState(expenseId ? 'Reading the receipt\u2026' : '')
  useEffect(() => {
    if (!expenseId) return
    let on = true
    api.post<ScanItem>(`/scan/${expenseId}`).then((s) => {
      if (!on) return
      if (s.km) setK((cur) => cur || String(s.km))
      const found = s.items.map((i) => i.id)
      if (!found.length) return setHint(s.receipts.length ? 'Nothing recognised on the receipt. Tick what was done.' : '')
      if (s.parts_only) return setHint(`Parts only: ${s.items.map((i) => i.name).join(', ')}. Tick once fitted, or close this for now.`)
      setSel((cur) => new Set([...cur, ...found]))
      setHint('Ticked from your receipt. Check before you save.')
    }).catch(() => { if (on) setHint('Could not read the receipt. Tick what was done.') })
    return () => { on = false }
  }, [expenseId])

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setErr('')
    const body = { car_id: carId, date, km: k || null, ids: [...sel] }
    try { await api.post(expenseId ? `/scan/${expenseId}/apply` : '/service-log', body); onSaved(sel.size) } catch (x) { setErr(x instanceof Error ? x.message : 'Failed'); setBusy(false) }
  }
  return (
    <Sheet title={title ?? 'Log a service'} onClose={onClose}>
      <form className="stack" onSubmit={save}>
        {hint && <span className="tag plain" role="status" style={{ height: 'auto', whiteSpace: 'normal', padding: '6px 10px', fontSize: 13 }}>{hint}</span>}
        <div className="row2">
          <label><span className="lab">Done on</span><input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} required /></label>
          <label><span className="lab">At km</span><input inputMode="numeric" value={k} onChange={(e) => setK(e.target.value.replace(/\D/g, ''))} placeholder="blank = estimate" /></label>
        </div>
        <div>
          <div className="group-h"><span className="lab">What was done</span></div>
          {reminders.map((r) => (
            <label key={r.id} className="checkrow">
              <input type="checkbox" checked={sel.has(r.id)} onChange={() => toggle(r.id)} />
              <span>{r.name}</span>
              <span className="muted" style={{ fontSize: 13 }}>{r.last_done_date ? fmtDate(r.last_done_date) : 'no record'}</span>
            </label>
          ))}
        </div>
        {err && <p className="error">{err}</p>}
        <button className="btn" disabled={busy || sel.size === 0}>{busy ? 'Saving\u2026' : `Save${sel.size ? ` (${sel.size})` : ''}`}</button>
      </form>
    </Sheet>
  )
}

function ReminderSheet({ carId, r, onClose, onSaved }: { carId: number; r: Reminder | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(r?.name ?? '')
  const [ik, setIk] = useState(r?.interval_km ? String(r.interval_km) : '')
  const [im, setIm] = useState(r?.interval_months ? String(r.interval_months) : '')
  const [ld, setLd] = useState(r?.last_done_date ?? '')
  const [lk, setLk] = useState(r?.last_done_km != null ? String(r.last_done_km) : '')
  const [err, setErr] = useState('')
  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim()) return setErr('Give it a name')
    if (!ik && !im) return setErr('Set a km or month interval')
    const body = { car_id: carId, name, interval_km: ik || null, interval_months: im || null, last_done_date: ld || null, last_done_km: lk || null }
    try { r ? await api.put(`/reminders/${r.id}`, body) : await api.post('/reminders', body); onSaved() } catch (x) { setErr(x instanceof Error ? x.message : 'Failed') }
  }
  async function remove() {
    if (r && confirm(`Remove "${r.name}"?`)) { await api.del(`/reminders/${r.id}`); onSaved() }
  }
  return (
    <Sheet title={r ? 'Edit reminder' : 'New reminder'} onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <label><span className="lab">Name</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Tyre rotation" /></label>
        <div className="row2">
          <label><span className="lab">Every km</span><input inputMode="numeric" value={ik} onChange={(e) => setIk(e.target.value.replace(/\D/g, ''))} placeholder="10000" /></label>
          <label><span className="lab">Every months</span><input inputMode="numeric" value={im} onChange={(e) => setIm(e.target.value.replace(/\D/g, ''))} placeholder="6" /></label>
        </div>
        <div className="row2">
          <label><span className="lab">Last done</span><input type="date" value={ld} max={today()} onChange={(e) => setLd(e.target.value)} /></label>
          <label><span className="lab">At km</span><input inputMode="numeric" value={lk} onChange={(e) => setLk(e.target.value.replace(/\D/g, ''))} placeholder="optional" /></label>
        </div>
        {err && <p className="error">{err}</p>}
        <button className="btn">Save</button>
        {r && <button type="button" className="btn2 danger" onClick={remove}>Remove</button>}
      </form>
    </Sheet>
  )
}
