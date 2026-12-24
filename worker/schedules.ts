// Service schedule library. Every item says where its interval comes from.
// To add a car: copy a block, use the manufacturer's own schedule, and link the source.
// Intervals are "whichever comes first". No imports here, so the tests can load it directly.

export type ScheduleItem = {
  key: string
  name: string
  km: number | null
  months: number | null
  /** Longer interval for the very first replacement, counted from new. */
  first_km?: number
  /** Shorter interval for heavy use (mostly short trips, long idling, dusty roads). */
  heavy?: { km: number; months: number }
  note?: string
  source: string
}

export type Schedule = {
  key: string
  label: string
  years: string
  sources: Record<string, { label: string; url: string }>
  items: ScheduleItem[]
}

const PROTON_2021 = { label: 'Proton X70 warranty & service booklet (2021)', url: 'https://cms-assets.proton.com/proton-cms-blob/media/r23ddgxg/2021_x70_warranty_service_booklet.pdf' }

// Items shared by both 1.8 TGDi versions (engine 4G18TD).
const X70_18_COMMON: ScheduleItem[] = [
  { key: 'engine_oil', name: 'Engine oil + filter', km: 10000, months: 6, heavy: { km: 5000, months: 3 }, source: 'proton' },
  { key: 'air_filter', name: 'Engine air filter', km: 20000, months: 12, note: 'Clean at the services in between.', source: 'proton' },
  { key: 'cabin_filter', name: 'Cabin air filter', km: 20000, months: 12, note: 'Clean at the services in between.', source: 'proton' },
  { key: 'spark_plugs', name: 'Spark plugs', km: 20000, months: null, note: 'The 1.8 turbo needs these far more often than most cars.', source: 'proton' },
  { key: 'brake_fluid', name: 'Brake fluid', km: 40000, months: 24, source: 'proton' },
  { key: 'coolant', name: 'Engine coolant', km: 60000, months: 36, note: 'Sooner (40,000 km / 2 years) if it looks dirty.', source: 'proton' },
  { key: 'drive_belt', name: 'Drive belt', km: 120000, months: null, note: 'Inspect at 100,000 km.', source: 'proton' },
]

export const SCHEDULES: Schedule[] = [
  {
    key: 'toyota-prius-c-nhp10',
    label: 'Toyota Prius C 1.5 Hybrid (NHP10)',
    years: '2012 on',
    sources: {
      my: { label: 'Toyota Malaysia hybrid service price list (May 2022)', url: 'https://www.toyota.com.my/content/dam/malaysia/price-list-maintenance-packages/hybrid-electric/hybrid-1may2022.pdf' },
      nz: { label: 'Toyota New Zealand petrol hybrid service requirements (Sept 2023)', url: 'https://www.toyota.co.nz/globalassets/owners/servicing-your-toyota/toyota-petrol-hybrid-service-requirements.pdf' },
      us: { label: 'US Prius c schedule, as summarised by owners on PriusChat', url: 'https://www.priuschat.com/goto/post?id=1532921' },
    },
    items: [
      { key: 'engine_oil', name: 'Engine oil + filter', km: 10000, months: 6, heavy: { km: 5000, months: 3 }, source: 'my' },
      { key: 'brake_fluid', name: 'Brake fluid', km: 30000, months: 24, source: 'nz' },
      { key: 'hv_filter', name: 'Clean hybrid battery intake filter', km: 30000, months: 24, note: 'A clogged filter can overheat the hybrid battery. Check more often if you carry pets or drive dusty roads.', source: 'nz' },
      { key: 'cabin_filter', name: 'Cabin air filter', km: 48000, months: 36, note: 'Have it checked at every service.', source: 'us' },
      { key: 'air_filter', name: 'Engine air filter', km: 75000, months: 60, note: 'Have it checked at every service; replace sooner in dusty conditions.', source: 'nz' },
      { key: 'transmission_fluid', name: 'Hybrid transmission (eCVT) fluid', km: 90000, months: 72, note: 'Not listed by Toyota Malaysia. Ask the workshop.', source: 'nz' },
      { key: 'spark_plugs', name: 'Spark plugs (iridium)', km: 100000, months: null, source: 'my' },
      { key: 'coolant', name: 'Coolant (engine + inverter)', km: 120000, months: null, first_km: 210000, note: 'First change at 210,000 km, then every 120,000 km. Toyota NZ is stricter: 150,000 km, then every 75,000 km.', source: 'my' },
    ],
  },
  {
    key: 'proton-x70-18-6at',
    label: 'Proton X70 1.8 TGDi, 6-speed auto (imported)',
    years: '2018 to 2019',
    sources: {
      proton: PROTON_2021,
      cbu: { label: 'Paul Tan: X70 service costs over five years (Dec 2018)', url: 'https://paultan.org/2018/12/14/proton-x70-vs-honda-cr-v-service-costs-over-5-years/' },
    },
    items: [
      ...X70_18_COMMON,
      { key: 'transmission_fluid', name: 'Automatic transmission fluid', km: 60000, months: 36, source: 'cbu' },
    ],
  },
  {
    key: 'proton-x70-18-7dct',
    label: 'Proton X70 1.8 TGDi, 7-speed DCT (local)',
    years: '2020 on',
    sources: { proton: PROTON_2021 },
    items: [
      ...X70_18_COMMON,
      { key: 'transmission_fluid', name: 'DCT transmission oil', km: 90000, months: 48, source: 'proton' },
    ],
  },
]

export const findSchedule = (key: string | null | undefined) => SCHEDULES.find((s) => s.key === key) ?? null

export const intervalFor = (i: ScheduleItem, heavy: boolean) =>
  heavy && i.heavy ? { km: i.heavy.km as number | null, months: i.heavy.months as number | null } : { km: i.km, months: i.months }

const MATCH: Record<string, RegExp> = {
  engine_oil: /engine oil|oil change|minyak (hitam|enjin)/i,
  brake_fluid: /brake (fluid|oil)/i,
  hv_filter: /(hybrid|hv|battery).*filter/i,
  cabin_filter: /(cabin|air ?con|a\/c|pollen).*filter/i,
  air_filter: /^(?!.*(cabin|con|a\/c|pollen|hybrid|battery)).*air (filter|cleaner)/i,
  transmission_fluid: /transmission|gearbox|\batf\b|cvt|dct/i,
  spark_plugs: /spark ?plug/i,
  coolant: /coolant|radiator/i,
  drive_belt: /(drive|fan|serpentine) ?belt/i,
}

/** An existing reminder that already covers this schedule item (linked, or a similar name typed by hand). */
export function matchReminder<T extends { name: string; template_key: string | null }>(item: { key: string }, list: T[]): T | null {
  return list.find((r) => r.template_key === item.key) ?? list.find((r) => !r.template_key && MATCH[item.key]?.test(r.name)) ?? null
}
