import {
  api,
  ApiError,
  matchesForecast,
  configureMetrics,
  type Advice,
  type Pair,
  type Calendar,
  type Crop,
  type Choice,
  type Forecast,
} from './api'
import { monthOf, stamp, dayOf, signal } from './dates'
import { center, siteOf, siteKey } from './geo'
import { newRequestId, visitKey } from './analytics'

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
  restoreFailed?: boolean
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
const pastPrefix = 'dacha-back:'
const pastSlot = (key: string) => pastPrefix + key

const uuid = (id: unknown): id is string =>
  typeof id === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)
const recentKey = 'dacha-recent'
const pairKey = (pair: Pair) => pair.crop_id + ':' + pair.cell_id
const sameCalendar = (a: Saved, b: Saved) =>
  uuid(a.calendar_id) && a.calendar_id === b.calendar_id && a.crop_id === b.crop_id && a.cell_id === b.cell_id
const resultOf = ({ forecast_id, opened, requested }: Saved) => ({ forecast_id, opened, requested })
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

// Один календарь можно снова открыть через «Недавние». При изменении результата
// обновляем только его ссылку и отметки в истории. Так они не устареют даже
// после вытеснения пары из короткого списка, без отдельного кеша прогнозов.
function syncResult(previous: Saved, state: Saved) {
  if (!visitKey() || !sameCalendar(previous, state)) return
  const result = resultOf(state)
  if (JSON.stringify(resultOf(previous)) === JSON.stringify(result)) return
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (!key.startsWith(pastPrefix)) continue
      const old = readSlot(key)
      if (uuid(old?.entry) && key === pastSlot(old.entry) && sameCalendar(old, state))
        sessionStorage.setItem(key, JSON.stringify({ ...old, ...result }))
    }
  } catch {
    // Нехватка места для копии не должна удалять подтверждённый текущий результат.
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
    } else if (entry && previous) syncResult(previous, state)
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
  if (!previous || previous.entry !== entry) return
  // У уже открытых вкладок могли остаться старые записи. Дата, слои и местная
  // подпись принадлежат конкретной записи истории, а не последнему расчёту.
  const current = recentEntries().find((item) => sameCalendar(item, previous))
  return current ? { ...previous, ...resultOf(current) } : previous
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

// При window.open браузер может скопировать sessionStorage родительского окна.
// Только первый переход в таком окне начинает свою историю. При F5, «Назад»
// и последующих открытиях адреса в той же вкладке сохраняем выбранные календари.
function dropInheritedCalendars() {
  if (!window.opener || history.length !== 1 || history.state?.calendarEntry) return
  const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
  if (nav?.type !== 'navigate') return
  try {
    sessionStorage.removeItem('dacha')
    sessionStorage.removeItem(recentKey)
    for (const key of Object.keys(sessionStorage))
      if (key.startsWith(pastPrefix) && uuid(key.slice(pastPrefix.length))) sessionStorage.removeItem(key)
  } catch {
    // При недоступном хранилище форма работает без истории.
  }
}

export async function bootstrap(): Promise<{ catalog: Catalog; view?: View }> {
  dropInheritedCalendars()
  const catalog = await api.boot()
  configureMetrics(catalog.config)
  const prev = read()
  if (location.pathname !== '/calendar') return { catalog }
  if (!prev || !knownPair(catalog, prev)) {
    history.replaceState(null, '', '/')
    return { catalog }
  }
  const view = await reopen(catalog, prev, {
    compare: history.state?.compare === true,
    renewed: catalog.renewed,
  })
  // Прямой вход на /calendar не проходил через pushState. Даем ему отдельный
  // ключ только после успешного чтения, чтобы повтор при сбое не потерял пару.
  if (!history.state?.calendarEntry) {
    try {
      history.replaceState({ ...history.state, calendarEntry: newRequestId() }, '')
    } catch {
      // Даже при ограничениях браузера уже восстановленный календарь доступен.
    }
  }
  return { catalog, view }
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
  let restored: Awaited<ReturnType<typeof readForecast>>
  const prior = {
    forecast_id: prev.forecast_id,
    opened: Array.isArray(prev.opened)
      ? prev.opened.filter((date) => typeof date === 'string' && /^2027-\d\d-\d\d$/.test(date))
      : [],
  }
  try {
    restored = await readForecast(prior, pair, cal, crop, abort)
  } catch (e) {
    // When reload can fetch the calendar but not its result, keep the day
    // and the pointer for another GET. Never display unchecked observations.
    // The Recent dialog already has a usable calendar behind it and can retry.
    if (abort || cal.mode !== 'historical' || !crop.forecast_available) throw e
    Object.assign(saved, prior)
    return view
  }
  if (!restored) return { ...view, restoreFailed: true }
  const { f, opened } = restored
  view.forecast = f
  saved.forecast_id = f.forecast_id
  saved.opened = opened
  if (f.mode === 'historical') return view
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

export async function readForecast(
  prior: { forecast_id: string; opened: string[] },
  pair: Pair,
  calendar: Calendar,
  crop: Crop,
  abort?: AbortSignal,
) {
  let f: Forecast
  try {
    f = await api.restore(prior.forecast_id, abort)
  } catch (e) {
    if (e instanceof ApiError && [403, 404, 409, 422].includes(e.status)) return
    throw e
  }
  if (f?.forecast_id !== prior.forecast_id || !matchesForecast(f, pair, calendar, crop)) return
  const allowed = new Set(prior.opened)
  const opened = f.weeks
    .filter(
      (w) =>
        signal(w) &&
        allowed.has(w.start) &&
        (f.mode !== 'historical' ||
          f.availability?.some(
            (a) => a.issue_id === f.disease_id && a.week_start === w.start && a.can_open_advice,
          )),
    )
    .map((w) => w.start)
  return { f, opened }
}
