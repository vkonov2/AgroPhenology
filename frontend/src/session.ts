import {
  api,
  ApiError,
  matchesForecast,
  configureMetrics,
  type Advice,
  type Pair,
  type Calendar,
  type Choice,
  type Forecast,
} from './api'
import { monthOf, stamp, dayOf, signal } from './dates'
import { center, siteOf, siteKey } from './geo'
import { visitKey } from './analytics'

export const defaultLayers = {
  planting: true,
  development: true,
  harvest: true,
  care: true,
  observation: true,
  risk: true,
  prevention: true,
}
export type Layers = typeof defaultLayers
export type Saved = Pair & {
  calendar_id: string
  month: number
  date: string
  layers: Layers
  forecast_id?: string
  opened: string[]
  requested?: boolean
  choice?: Choice
}
export type View = {
  pair: Pair
  calendar: Calendar
  saved: Saved
  compare: boolean
  forecast?: Forecast
  advice: Record<string, Advice>
  restored?: boolean
  expired?: boolean
  missing?: string[]
}
export type Catalog = Awaited<ReturnType<typeof api.boot>>

// Different /calendar entries in one tab can refer to different crops. Move the
// previous state aside only when switching entries, keeping "dacha" compatible
// with an ordinary reload and older versions. No weather or exact point is saved.
type Snapshot = Saved & { entry?: string }
function readSlot(key: string): Snapshot | undefined {
  try {
    return JSON.parse(sessionStorage.getItem(key) || 'null') ?? undefined
  } catch {
    return
  }
}
const pastSlot = (key: string) => 'dacha-back:' + key

const uuid = (id: unknown): id is string =>
  typeof id === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)
const recentKey = 'dacha-recent'
const pairKey = (pair: Pair) => pair.crop_id + ':' + pair.cell_id
function validDate(prev: Saved) {
  return (
    typeof prev.date === 'string' &&
    /^2027-\d\d-\d\d$/.test(prev.date) &&
    monthOf(prev.date) === prev.month &&
    prev.month >= 1 &&
    prev.month <= 12 &&
    dayOf(prev.date) >= 1 &&
    dayOf(prev.date) <= new Date(2027, prev.month, 0).getDate()
  )
}
function knownPair(catalog: Catalog, prev: Saved) {
  return (
    catalog.crops.some((c) => c.crop_id === prev.crop_id) &&
    (catalog.places.some((p) => p.cell_id === prev.cell_id) || !!center(prev.cell_id))
  )
}

// The short list only points to existing Back snapshots from this visit.
// F5, switching towns in a cell and returning via Back cannot duplicate a pair.
function recentEntries(): (Saved & { entry: string })[] {
  try {
    const index = JSON.parse(sessionStorage.getItem(recentKey) || 'null')
    if (!visitKey() || index?.visit !== visitKey() || !Array.isArray(index.entries)) return []
    const latest = readSlot('dacha')
    const result = []
    for (const entry of index.entries.slice(0, 14)) {
      if (!uuid(entry)) continue
      const item = latest?.entry === entry ? latest : readSlot(pastSlot(entry))
      if (item?.entry === entry && uuid(item.calendar_id) && validDate(item)) result.push({ ...item, entry })
    }
    return result
  } catch {
    return []
  }
}

export function recentCalendars(catalog: Catalog, pair: Pair) {
  const seen = new Set([pairKey(pair)])
  return recentEntries().filter((item) => {
    if (!knownPair(catalog, item) || seen.has(pairKey(item))) return false
    seen.add(pairKey(item))
    return true
  })
}

function remember(entry: string, state: Saved) {
  try {
    const visit = visitKey()
    if (!visit) return
    const others = recentEntries().filter((s) => pairKey(s) !== pairKey(state))
    const entries = [entry, ...others.slice(0, 13).map((s) => s.entry)]
    sessionStorage.setItem(recentKey, JSON.stringify({ visit, entries }))
  } catch {
    // The optional index must never invalidate a successful save.
  }
}

export function persist(state: Saved) {
  const entry: string | undefined = history.state?.calendarEntry
  try {
    const previous = readSlot('dacha')
    if (previous?.entry && previous.entry !== entry)
      sessionStorage.setItem(pastSlot(previous.entry), JSON.stringify(previous))
    sessionStorage.setItem('dacha', JSON.stringify({ ...state, entry }))
    if (entry && (previous?.entry !== entry || previous.calendar_id !== state.calendar_id)) {
      sessionStorage.removeItem(pastSlot(entry))
      remember(entry, state)
    }
    return true
  } catch {
    // A stale snapshot must not resurrect another crop or old advice on F5.
    try {
      sessionStorage.removeItem('dacha')
      if (entry) sessionStorage.removeItem(pastSlot(entry))
    } catch {
      /* storage disabled */
    }
    return false
  }
}
function read(): Saved | undefined {
  const entry = history.state?.calendarEntry
  const latest = readSlot('dacha')
  if (!entry || latest?.entry === entry) return latest
  const previous = readSlot(pastSlot(entry))
  return previous?.entry === entry ? previous : undefined
}
export function fresh(pair: Pair, calendar: Calendar, last?: Saved): View {
  const compare = last?.crop_id === pair.crop_id && last.cell_id !== pair.cell_id
  const firstStage = calendar.layers
    .filter((l) => l.year_offset === 0 && (l.kind === 'planting' || l.kind === 'development'))
    .map((l) => l.start)
    .sort()[0]
  const first =
    (calendar.mode === 'demo' && calendar.events.find((e) => e.kind === 'planting')?.start) ||
    firstStage ||
    stamp(4, 5)
  const date = compare ? last.date : first
  const saved = {
    ...pair,
    calendar_id: calendar.calendar_id,
    month: monthOf(date),
    date,
    layers: { ...defaultLayers },
    opened: [],
  }
  return { pair, calendar, saved, compare, advice: {} }
}

export async function bootstrap(): Promise<{ catalog: Catalog; view?: View }> {
  const catalog = await api.boot()
  configureMetrics(catalog.config)
  const prev = read()
  if (location.pathname !== '/calendar') return { catalog }
  if (!prev || !knownPair(catalog, prev)) {
    history.replaceState(null, '', '/')
    return { catalog }
  }
  return {
    catalog,
    view: await reopen(catalog, prev, { compare: history.state?.compare === true, renewed: catalog.renewed }),
  }
}

export async function reopen(
  catalog: Catalog,
  prev: Saved,
  { compare = false, renewed = false, abort }: { compare?: boolean; renewed?: boolean; abort?: AbortSignal },
): Promise<View> {
  const crop = catalog.crops.find((c) => c.crop_id === prev.crop_id)!
  const pair = { crop_id: prev.crop_id, ...siteOf(siteKey(prev)) }
  const restoreId = !renewed && uuid(prev.calendar_id) && prev.calendar_id
  let cal: Calendar
  try {
    cal = await api.calendar(
      pair,
      catalog.config.mode,
      abort,
      undefined,
      restoreId ? { calendar_id: restoreId } : undefined,
    )
  } catch (e) {
    if (abort || !restoreId || !(e instanceof ApiError) || ![404, 409, 422].includes(e.status)) throw e
    cal = await api.calendar(pair, catalog.config.mode)
    return { ...fresh(pair, cal), expired: true }
  }
  const view = fresh(pair, cal)
  view.restored = !!restoreId
  if (renewed) return { ...view, expired: true }
  if (!validDate(prev)) return view
  const saved = view.saved
  view.compare = compare
  if (restoreId && prev.requested === true && !crop.forecast_available) saved.requested = true
  saved.date = prev.date
  saved.month = prev.month
  for (const layer of Object.keys(defaultLayers) as (keyof Layers)[]) {
    if (typeof prev.layers?.[layer] === 'boolean') saved.layers[layer] = prev.layers[layer]
  }
  if (!restoreId || !uuid(prev.forecast_id)) return view
  let f: Forecast
  try {
    f = await api.restore(prev.forecast_id, abort)
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return { ...fresh(pair, cal), expired: true }
    throw e
  }
  if (!matchesForecast(f, pair, cal, crop)) return { ...fresh(pair, cal), expired: true }
  view.forecast = f
  saved.forecast_id = f.forecast_id
  const opened = new Set(Array.isArray(prev.opened) ? prev.opened : [])
  saved.opened = f.weeks.filter((w) => signal(w) && opened.has(w.start)).map((w) => w.start)
  if (f.mode === 'historical') {
    saved.opened = saved.opened.filter((start) =>
      f.availability?.some((a) => a.issue_id === f.disease_id && a.week_start === start && a.can_open_advice),
    )
    return view
  }
  view.missing = []
  await Promise.all(
    saved.opened.map(async (start) => {
      try {
        view.advice[start] = await api.advice(f.forecast_id, start)
      } catch {
        view.missing!.push(start)
      }
    }),
  )
  return view
}
