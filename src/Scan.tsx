import { useEffect, useRef, useState } from 'react'
import { api } from './api'
import { Sheet } from './sheet'
import type { ScanItem } from './types'
import { Icon } from './ui'
import { fmtDate, today } from './util'

const useful = (s: ScanItem) => s.unread === 0 && s.items.some((i) => !i.already)

/** Reads unread service receipts one by one, then lets the user confirm what to add to the service log. */
export function ScanSheet({ carId, onClose, toast }: { carId: number; onClose: (changed: boolean) => void; toast: (m: string) => void }) {
  const [list, setList] = useState<ScanItem[] | null>(null)
  const [progress, setProgress] = useState<{ n: number; of: number } | null>(null)
  const [err, setErr] = useState('')
  const changed = useRef(false)
  const stop = useRef(false)

  async function run() {
    setErr('')
    try {
      const all = await api.get<ScanItem[]>(`/scan?car_id=${carId}`)
      if (stop.current) return
      setList(all)
      const todo = all.filter((s) => s.unread > 0)
      for (let i = 0; i < todo.length; i++) {
        if (stop.current) return
        setProgress({ n: i + 1, of: todo.length })
        const s = await api.post<ScanItem>(`/scan/${todo[i].expense_id}`)
        if (stop.current) return
        setList((l) => l!.map((x) => (x.expense_id === s.expense_id ? s : x)))
      }
    } catch (e) { setErr(e instanceof Error ? e.message : 'Scan failed') }
    setProgress(null)
  }
  // The flag also makes React's development double-mount harmless.
  useEffect(() => { stop.current = false; const t = setTimeout(run, 0); return () => { stop.current = true; clearTimeout(t) } }, [carId])

  const hide = (id: number) => setList((l) => l!.filter((x) => x.expense_id !== id))
  const done = (id: number) => {
    changed.current = true
    hide(id)
    // Logging a service can settle other bills too (its parts were bought the day before): refresh what is left.
    api.get<ScanItem[]>(`/scan?car_id=${carId}`).then((all) => setList((l) => l!.map((x) => all.find((y) => y.expense_id === x.expense_id) ?? x))).catch(() => {})
  }
  const review = (list ?? []).filter(useful)
  const read = (list ?? []).filter((s) => s.unread === 0)
  const known = read.filter((s) => s.items.length > 0 && s.items.every((i) => i.already)).length
  const failed = read.filter((s) => s.errors.length > 0 && s.items.length === 0)

  return (
    <Sheet title="Scan receipts" onClose={() => onClose(changed.current)}>
      <div className="stack">
        {!list && !err && <p className="muted" style={{ margin: 0 }}>Looking for service receipts{'\u2026'}</p>}
        {progress && (
          <div role="status">
            <p style={{ margin: '0 0 8px' }}>Reading receipt {progress.n} of {progress.of}{'\u2026'}</p>
            <div className="bar"><i style={{ width: `${(progress.n / progress.of) * 100}%`, background: 'var(--accent)' }} /></div>
          </div>
        )}
        {err && <div><p className="error" style={{ marginBottom: 8 }}>{err}</p><button className="btn2 sm" onClick={run}>Try again</button></div>}
        {review.map((s) => <Review key={s.expense_id} s={s} onLater={() => hide(s.expense_id)} onDone={(n) => { done(s.expense_id); toast(n ? `${n} ${n === 1 ? 'item' : 'items'} logged` : 'Skipped') }} />)}
        {list && !progress && !err && review.length === 0 && (
          <div className="empty" style={{ padding: '12px 0' }}>
            <h2 className="disp" style={{ fontSize: 20 }}>All caught up</h2>
            <p className="muted">{list.length === 0 ? 'No service, parts, road tax or insurance expenses left to check for this car.' : 'Nothing new to add to your service log.'}</p>
          </div>
        )}
        {list && !progress && (known > 0 || failed.length > 0) && (
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>
            {known > 0 && <>{known} {known === 1 ? 'receipt matches' : 'receipts match'} work already in your log. </>}
            {failed.length > 0 && <>Could not read: {failed.map((s) => `${s.vendor || 'receipt'} (${fmtDate(s.date)})`).join(', ')}.</>}
          </p>
        )}
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>Receipts are read by Cloudflare's AI in this app's own account. It can misread, so check before you save.</p>
      </div>
    </Sheet>
  )
}

function Review({ s, onLater, onDone }: { s: ScanItem; onLater: () => void; onDone: (logged: number) => void }) {
  const [date, setDate] = useState(s.date)
  const [k, setK] = useState(s.km ? String(s.km) : '')
  // Parts-only bills start unticked: buying a part does not mean it was fitted.
  const [sel, setSel] = useState<Set<number>>(new Set(s.parts_only ? [] : s.items.filter((i) => !i.already).map((i) => i.id)))
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const toggle = (id: number) => setSel((x) => { const n = new Set(x); n.has(id) ? n.delete(id) : n.add(id); return n })

  async function apply(ids: number[]) {
    setBusy(true)
    setErr('')
    try { await api.post(`/scan/${s.expense_id}/apply`, { ids, date, km: k || null }); onDone(ids.length) } catch (e) { setErr(e instanceof Error ? e.message : 'Failed'); setBusy(false) }
  }
  return (
    <form className="card" style={{ display: 'grid', gap: 10 }} onSubmit={(e) => { e.preventDefault(); apply([...sel]) }}>
      <div className="between">
        <b style={{ fontSize: 16, minWidth: 0 }}>{s.vendor || s.note || 'Receipt'}</b>
        {s.receipts[0] && <a href={`/api/receipts/${s.receipts[0]}`} target="_blank" rel="noreferrer" style={{ color: 'var(--accent)', fontSize: 14, flex: 'none' }}>View receipt</a>}
      </div>
      {s.note && s.vendor && <span className="muted" style={{ fontSize: 13 }}>{s.note}</span>}
      {s.parts_only && <span className="tag warn" style={{ height: 'auto', whiteSpace: 'normal', padding: '5px 8px' }}><Icon name="alert" size={12} />Parts only, no labour on this bill. Once fitted, tick them and set the date.</span>}
      {s.warning && <span className="tag warn" style={{ height: 'auto', whiteSpace: 'normal', padding: '5px 8px' }}><Icon name="alert" size={12} />{s.warning}</span>}
      <div>
        {s.items.map((i) => (
          <label key={i.id} className="checkrow">
            <input type="checkbox" checked={sel.has(i.id)} onChange={() => toggle(i.id)} />
            <span>{i.name}</span>
            <span className="muted" style={{ fontSize: 13 }}>{i.already ? 'already logged' : ''}</span>
          </label>
        ))}
      </div>
      <div className="row2">
        <label><span className="lab">Done on</span><input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} required /></label>
        <label><span className="lab">At km</span><input inputMode="numeric" value={k} onChange={(e) => setK(e.target.value.replace(/\D/g, ''))} placeholder="blank = estimate" /></label>
      </div>
      {err && <p className="error">{err}</p>}
      <div className="row2">
        <button className="btn sm" disabled={busy || sel.size === 0}>{busy ? 'Saving\u2026' : `Log${sel.size ? ` (${sel.size})` : ''}`}</button>
        {s.parts_only
          ? <button type="button" className="btn2 sm" disabled={busy} onClick={onLater}>Not fitted yet</button>
          : <button type="button" className="btn2 sm" disabled={busy} onClick={() => apply([])}>Skip</button>}
      </div>
      {s.parts_only && <button type="button" className="linkbtn" style={{ justifySelf: 'start', fontSize: 13 }} disabled={busy} onClick={() => apply([])}>Don't ask about this bill again</button>}
    </form>
  )
}
