// Unit checks for the service prediction and schedule library. Usage: npm test   (Node 22.18+ runs the .ts files directly)
import { addDays, addMonths, cleanPoints, computeReminder, daysBetween, emailStage, kmAt, planVisits, usageRate } from '../worker/predict.ts'
import { parseScan, reminderKind, serviceKinds } from '../worker/receipt.ts'
import { intervalFor, matchReminder, SCHEDULES } from '../worker/schedules.ts'

let fails = 0
const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  got ' + JSON.stringify(x))); if (!ok) fails++ }
const today = '2026-12-24'
let id = 0
const p = (date, km) => ({ id: ++id, km, date, source: 'reading' })
const noCar = { monthly_km: null, registered: null }
const rem = (o) => ({ id: ++id, car_id: 1, name: 'X', interval_km: null, interval_months: null, last_done_date: null, last_done_km: null, template_key: null, first_km: null, ...o })
const ctx = (pts, car = noCar) => { const { good } = cleanPoints(pts); const usage = usageRate(good, car); return { odo: good.at(-1) ?? null, est_km: kmAt(good, usage, today), usage, today } }

// dates
check('month end clamps', addMonths('2026-08-31', 6) === '2027-02-28', addMonths('2026-08-31', 6))

// typos
let r = cleanPoints([p('2026-10-01', 177000), p('2026-11-01', 1785000), p('2026-11-15', 179000), p('2026-12-20', 180000)])
check('one digit too many is ignored', r.ignored.length === 1 && r.ignored[0].km === 1785000 && r.good.at(-1).km === 180000, r)
r = cleanPoints([p('2026-10-01', 177000), p('2026-11-01', 178000), p('2026-12-20', 18000)])
check('one digit missing on the latest is ignored', r.good.at(-1).km === 178000 && r.ignored[0].km === 18000, r)
check('no readings', cleanPoints([]).good.length === 0)

// usage
let u = usageRate([p('2026-01-01', 160000), p('2026-10-01', 176000), p('2026-12-10', 179500)], noCar)
check('rate uses the last 90 days', u.basis === 'recent' && Math.abs(u.per_day - 50) < 0.01, u)
u = usageRate([p('2026-12-20', 180000), p('2026-12-22', 180400)], { monthly_km: 1500, registered: null })
check('two readings 2 days apart fall back to the typed figure', u.basis === 'manual' && Math.round(u.per_day) === 49, u)
u = usageRate([p('2026-12-20', 180000)], { monthly_km: null, registered: '2014-12-20' })
check('lifetime average as last resort', u.basis === 'lifetime' && Math.round(u.per_day) === 41, u)
check('no data gives no rate', usageRate([p('2026-12-20', 180000)], noCar) === null)

// estimate
const pts = [p('2026-10-05', 176000), p('2026-12-14', 179500)] // 50 km/day
const c = ctx(pts)
check('odometer carried forward to today', c.est_km === 180000, c.est_km)
check('odometer interpolated between readings', kmAt(cleanPoints(pts).good, c.usage, '2026-11-09') === 177750)

// due dates
let x = computeReminder(rem({ interval_km: 10000, interval_months: 6, last_done_km: 173000, last_done_date: '2026-10-06' }), c)
check('km comes first', x.due_by === 'km' && x.km_left === 3000 && x.due_date === addDays(today, 60) && x.status === 'ok', x)
x = computeReminder(rem({ interval_km: 10000, interval_months: 6, last_done_km: 179000, last_done_date: '2026-07-10' }), c)
check('time comes first', x.due_by === 'time' && x.due_date === '2027-01-10' && x.status === 'soon', x)
x = computeReminder(rem({ interval_km: 10000, last_done_km: 169800 }), c)
check('past due only by estimate is "soon", not overdue', x.status === 'soon' && x.due_date === today, x)
x = computeReminder(rem({ interval_km: 10000, last_done_km: 169000 }), c)
check('past due by a real reading is overdue', x.status === 'overdue', x)
x = computeReminder(rem({ interval_months: 12, last_done_date: '2025-12-01' }), c)
check('past date is overdue', x.status === 'overdue' && x.days_left === -23, x)
x = computeReminder(rem({ template_key: 'coolant', interval_km: 120000, first_km: 210000 }), c)
check('coolant at 180k: first change at 210k', x.next_km === 210000 && x.status === 'ok' && x.due_days === 600, x)
x = computeReminder(rem({ template_key: 'spark_plugs', interval_km: 100000 }), c)
check('spark plugs at 180k with no history: unknown, not guessed', x.status === 'unknown' && x.due_date === null, x)
x = computeReminder(rem({ template_key: 'coolant', interval_km: 120000, first_km: 210000, last_done_km: 150000, last_done_date: '2024-01-01' }), c)
check('after the first change the normal interval applies', x.next_km === 270000, x)
x = computeReminder(rem({ interval_km: 10000, last_done_km: 175000 }), ctx([p('2026-12-24', 180000)]))
check('no usage rate: km left but no invented date', x.km_left === 5000 && x.due_date === null && x.status === 'ok', x)
check('no odometer at all does not crash', computeReminder(rem({ interval_km: 10000 }), ctx([])).status === 'unknown')

// visits
const list = [
  rem({ name: 'Engine oil', interval_km: 10000, interval_months: 6, last_done_km: 175000, last_done_date: '2026-09-15' }),
  rem({ name: 'Brake fluid', interval_months: 24, last_done_date: '2025-04-20' }),
  rem({ name: 'Road tax', interval_months: 12, last_done_date: '2026-03-20' }),
].map((q) => computeReminder(q, c))
const v = planVisits(list, c)
check('nearby work shares one visit', v[0].items.map((i) => i.name).join() === 'Engine oil,Brake fluid', v[0])
check('paperwork is not a workshop visit', !v.some((q) => q.items.some((i) => i.name === 'Road tax')))
check('visits repeat over two years, in order', v.length >= 4 && v.every((q, i) => !i || q.date > v[i - 1].date) && daysBetween(today, v.at(-1).date) <= 730, v)
check('visit odometer is estimated', v[0].km === 180000 + 50 * daysBetween(today, v[0].date), v[0])

// emails
const at = (o) => ({ status: 'soon', due_days: 25, ...o })
check('first email at 30 days', emailStage(at({}), null, today) === 's')
check('no repeat before 7 days left', emailStage(at({}), 's2026-12-10', today) === null)
check('second email at 7 days', emailStage(at({ due_days: 6 }), 's2026-12-01', today) === 'w')
check('no third email while still due soon', emailStage(at({ due_days: 2 }), 'w2026-12-20', today) === null)
check('overdue is sent right away', emailStage(at({ status: 'overdue' }), 'w2026-12-23', today) === 'o')
check('overdue repeats weekly', emailStage(at({ status: 'overdue' }), 'o2026-12-17', today) === 'o' && emailStage(at({ status: 'overdue' }), 'o2026-12-18', today) === null)
check('nothing when ok', emailStage(at({ status: 'ok' }), null, today) === null)

// schedule library
for (const s of SCHEDULES) {
  check(`${s.key}: items valid and sourced`, s.items.every((i) => (i.km || i.months) && s.sources[i.source]?.url.startsWith('https://')) && new Set(s.items.map((i) => i.key)).size === s.items.length)
}
const names = ['Engine oil', 'Tyre rotation', 'Brake fluid', 'Road tax', 'Insurance', 'Aircon filter', 'Air filter', 'Hybrid battery filter'].map((name) => ({ name, template_key: null }))
const m = (key) => matchReminder({ key }, names)?.name ?? null
check('existing reminders are recognised', m('engine_oil') === 'Engine oil' && m('cabin_filter') === 'Aircon filter' && m('air_filter') === 'Air filter' && m('hv_filter') === 'Hybrid battery filter' && m('spark_plugs') === null, names.map((n) => n.name))
check('heavy use shortens oil only', intervalFor(SCHEDULES[0].items[0], true).km === 5000 && intervalFor(SCHEDULES[0].items[1], true).km === 30000)

// receipts (wording taken from real Malaysian workshop bills)
const kinds = (...l) => [...serviceKinds(l)].sort().join()
check('big service bill', kinds('VALVE COVER GASKET', 'OIL SEPARATOR (O)', 'ENGINE MOUNTING SET', 'FRONT BRAKE PAD', 'BRAKE FLUID DOT 4 1L', 'SERVICE ENGINE OIL, AUTO TRANSMISSION FLUID, OIL FILTER (CUSTOMER BRING), BRAKE BLEEDING', 'WORKMANSHIP') === 'brake_fluid,engine_oil,transmission_fluid', kinds('SERVICE ENGINE OIL, AUTO TRANSMISSION FLUID, OIL FILTER'))
check('repairs are not services', kinds('ABSORBER ORI FRONT', 'NEW ORI ABS MASTER PUMP ASSEMBLY', 'ENGINE MOUNTING SET', 'VALVE COVER GASKET', 'OIL SEPARATOR (O)', 'FRONT BRAKE PAD', 'BULB', 'COOLANT HOSE', 'RADIATOR CAP', 'OIL SEAL', 'WATER PUMP', 'SPARK PLUG CABLE', 'CANISTER HOSE SET') === '', kinds('COOLANT HOSE', 'RADIATOR CAP', 'SPARK PLUG CABLE'))
check('plugs and air filter', kinds('SPARK PLUG P7 (DR17YIR-1)', 'AIR FILTER') === 'air_filter,spark_plugs')
check('aircon blower filter is the cabin filter', kinds('A/C BY PASS BLOWER', 'A/C BLOWER FILTER', 'FLASH SISTEM GAS & COMPRESSOR OIL') === 'cabin_filter', kinds('A/C BLOWER FILTER'))
check('air cond filter vs air filter', kinds('AIRCOND FILTER') === 'cabin_filter' && kinds('AIR COND FILTER') === 'cabin_filter' && kinds('AIR FILTER') === 'air_filter')
check('oil by grade', kinds('YZZE1/N2 OIL FILTER (G) THAI', 'TOYOTA FULLY 0W20 ENG OIL [G] 4L') === 'engine_oil')
check('ATF, also when misread as ATE', kinds('TOYOTA ATF.WS (G) THAILAND') === 'transmission_fluid' && kinds('PROTON X70 CBU 3292 ATE OIL (G)') === 'transmission_fluid')
check('coolant', kinds('TOYOTA RADIATOR COOLANT [G] 4L') === 'coolant')
check('alignment is not rotation', kinds('BALANCING AND ALIGNMENT') === '' && kinds('TYRE ROTATION') === 'tyre_rotation')
check('Malay wording', kinds('Tukar minyak hitam', 'Palam pencucuh') === 'engine_oil,spark_plugs' && kinds('Pembaharuan Cukai Jalan') === 'road_tax')
check('expense note counts', kinds('WORKMANSHIP', 'Workmanship for engine oil change') === 'engine_oil')
check('reminder names map to kinds', reminderKind({ name: 'Tyre rotation', template_key: null }) === 'tyre_rotation' && reminderKind({ name: 'Engine oil', template_key: null }) === 'engine_oil' && reminderKind({ name: 'X', template_key: 'hv_filter' }) === 'hv_filter' && reminderKind({ name: 'Dashcam', template_key: null }) === null)
let sc = parseScan('```json\n{"mileage_km": "77,632 KM", "plate": "W 1234 A", "lines": ["A", 5, " "], "labour": true}\n```')
check('fenced reply is parsed and cleaned', sc.km === 77632 && sc.plate === 'W1234A' && sc.lines.join() === 'A' && sc.labour, sc)
sc = parseScan({ mileage_km: 12, plate: null, lines: [], labour: null })
check('silly mileage dropped', sc.km === null && sc.plate === null && !sc.labour, sc)
check('prose or broken replies are rejected', parseScan('I cannot read this') === null && parseScan('{"lines": [') === null && parseScan({}) === null && parseScan(undefined) === null)

console.log(fails ? `${fails} FAILED` : 'ALL PASSED')
process.exit(fails ? 1 : 0)
