import { archives } from './archives'

export type Mode = 'demo' | 'historical'
export type Config = { mode: Mode; metrika_enabled: boolean; metrika_id: string; webvisor_enabled: boolean }
export type Crop = { crop_id: string; title: string; disease_id: string; disease_title: string }
export type Place = { cell_id: string; title: string; region: string }
export type Pair = { crop_id: string; cell_id: string; town?: number }
export type Period = {
  kind: 'planting' | 'harvest' | 'prevention'
  title: string
  start: string
  end: string
}
export type Calendar = { crop_id: string; region: string; year: number; mode: Mode; events: Period[] }
export type Week = {
  start: string
  end: string
  hits: number
  valid: number
  level: 'insufficient' | 'none' | 'rare' | 'recurring' | 'frequent'
  hit_years: number[]
  missing_years: number[]
}
export type Forecast = Pair & {
  forecast_id: string
  year: number
  disease_id: string
  mode: Mode
  model_version: string
  data_version: string
  weather_cell?: { lat: number; lng: number }
  coverage?: { start: string; end: string }
  weeks: Week[]
}
export function matchesForecast(f: Forecast, pair: Pair, calendar: Calendar, crop: Crop) {
  if (
    f.crop_id !== pair.crop_id ||
    f.disease_id !== crop.disease_id ||
    f.cell_id !== pair.cell_id ||
    f.year !== calendar.year ||
    f.mode !== calendar.mode
  )
    return false
  if (f.mode === 'demo') return true
  const archive = archives.get(f.crop_id)
  return (
    !!archive &&
    typeof f.model_version === 'string' &&
    f.model_version.startsWith(archive.model + ':') &&
    typeof f.data_version === 'string' &&
    f.data_version.startsWith(archive.product + ':') &&
    Number.isFinite(f.weather_cell?.lat) &&
    Number.isFinite(f.weather_cell?.lng) &&
    !!f.coverage?.start &&
    !!f.coverage.end
  )
}
type Content = { sources: string[]; status: 'demo' | 'reviewed' | 'pending' }
export type Disease = Content & {
  disease_id: string
  title: string
  summary: string
  symptoms: string[]
  media: { src: string; alt: string; credit: string; license: string }[]
}
export type Advice = Content & {
  forecast_id: string
  week_start: string
  actions: string[]
  active_substances: string[]
  events: Period[]
}
export type Choice = 'interested' | 'later'
type EventName =
  | 'calendar_view'
  | 'forecast_click'
  | 'forecast_view'
  | 'week_open'
  | 'disease_open'
  | 'advice_open'
  | 'crop_change'
  | 'location_change'
  | 'interest_click'
  | 'error_view'

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code)
  }
}
export const reason = (e: unknown) => {
  if (e instanceof ApiError && e.code === 'SOURCE_UNAVAILABLE')
    return 'Расчёт временно недоступен. Попробуйте позже.'
  if (e instanceof ApiError && e.status === 503) return 'Сервис временно недоступен.'
  if (e instanceof ApiError && e.status === 404)
    return 'Результат недоступен. Обновите страницу и повторите расчёт.'
  return 'Не удалось получить ответ. Проверьте соединение.'
}
// Clear dependent UI when the server rotates the visit during an open tab.
export const visitEnded = 'dacha:visit-ended'
// An expired action and its event may fail together. Only the first response
// owns renewal, late responses from that visit must not restart the next one.
let visitGeneration = 0
let displayedForecast: string | undefined
let lastContact = 0
let activityTimer: number | undefined

// A late failure from a previous crop or calculation cannot expire its
// replacement. The ID stays in memory and is never used as a visit token.
export function activateCalendar(forecastId?: string) {
  visitGeneration++
  displayedForecast = forecastId
}

function notifyExpiry(generation: number, renew: boolean) {
  if (generation !== visitGeneration) return
  visitGeneration++
  window.clearTimeout(activityTimer)
  window.dispatchEvent(new CustomEvent(visitEnded, { detail: { renew } }))
}

// A layer toggle or keyboard move is a real interaction even if it only
// changes local state. Coalesce quick edits. No polling or analytics event
// is generated and any normal API call takes the place of this catalogue read.
export function noteInteraction() {
  window.clearTimeout(activityTimer)
  const afterPause = Date.now() - lastContact > 30_000
  activityTimer = window.setTimeout(
    () => {
      const generation = visitGeneration
      void request<Crop[]>('crops', undefined, undefined, (response) => {
        if (response.headers.get('X-Visit-Renewed') === '1') notifyExpiry(generation, true)
      }).catch(() => {
        /* A local control also works offline. */
      })
    },
    afterPause ? 0 : 1600,
  )
}
async function request<T>(
  path: string,
  body?: unknown,
  signal?: AbortSignal,
  inspect?: (r: Response) => void,
): Promise<T> {
  const generation = visitGeneration
  if (path !== 'config') {
    window.clearTimeout(activityTimer)
    lastContact = Date.now()
  }
  const timeout = AbortSignal.timeout(path === 'forecast' && body ? 90000 : 18000)
  const response = await fetch('/api/v1/' + path, {
    credentials: 'same-origin',
    cache: 'no-store',
    keepalive: path === 'events',
    ...(body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : {}),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  })
  if (!response.ok) {
    const data = await response.json().catch(() => null)
    if (response.status === 404) {
      const source = path === 'events' ? (body as { forecast_id?: string }).forecast_id : undefined
      const current = !source || source === displayedForecast
      const bound = !!source || path === 'interest' || path.startsWith('recommendations?')
      // Another tab can renew the cookie. The current visit is valid,
      // but snapshots tied to the previous visit will then return NOT_FOUND.
      if (current && (data?.error?.code === 'VISIT_EXPIRED' || (bound && data?.error?.code === 'NOT_FOUND')))
        notifyExpiry(generation, false)
    }
    throw new ApiError(response.status, data?.error?.code ?? 'FAILED')
  }
  if (path.startsWith('diseases/') && response.headers.get('X-Visit-Renewed') === '1') {
    notifyExpiry(generation, true)
  }
  inspect?.(response)
  return response.status === 204 ? (undefined as T) : response.json()
}
export const api = {
  async boot() {
    let renewed = false
    let choice: Choice | undefined
    const crops = await request<Crop[]>('crops', undefined, undefined, (r) => {
      renewed = r.headers.get('X-Visit-Renewed') === '1'
      const receipt = r.headers.get('X-Visit-Choice')
      if (receipt === 'interested' || receipt === 'later') choice = receipt
    })
    const [places, config] = await Promise.all([request<Place[]>('locations'), request<Config>('config')])
    return { crops, places, config, renewed, choice }
  },
  async calendar(
    { crop_id, cell_id }: Pair,
    mode: Mode,
    signal?: AbortSignal,
    inspect?: (r: Response) => void,
  ) {
    const cal = await request<Calendar>(
      'calendar?' + new URLSearchParams({ crop_id, cell_id, year: '2027' }),
      undefined,
      signal,
      inspect,
    )
    if (cal.mode !== mode || cal.crop_id !== crop_id || cal.year !== 2027)
      throw new ApiError(503, 'SOURCE_UNAVAILABLE')
    return cal
  },
  calculate: (
    { crop_id, cell_id }: Pair,
    request_id: string,
    signal: AbortSignal,
    inspect: (response: Response) => void,
  ) => request<Forecast>('forecast', { crop_id, cell_id, year: 2027, request_id }, signal, inspect),
  restore: (id: string) => request<Forecast>('forecast/' + encodeURIComponent(id)),
  disease: (id: string) => request<Disease>('diseases/' + encodeURIComponent(id)),
  advice: (forecast_id: string, week_start: string) =>
    request<Advice>('recommendations?' + new URLSearchParams({ forecast_id, week_start })),
  interest: (forecast_id: string, choice: Choice) =>
    request<{ saved: boolean; choice: Choice }>('interest', { forecast_id, choice }),
}

type Counter = (id: number, action: string, arg: unknown) => void
declare global {
  interface Window {
    ym?: Counter & { a?: unknown[][]; l?: number }
  }
}
let counterId = 0
export function configureMetrics(config: Config) {
  if (!config.metrika_enabled || !/^\d+$/.test(config.metrika_id) || counterId) return
  try {
    counterId = Number(config.metrika_id)
    if (!window.ym) {
      const queue: unknown[][] = []
      window.ym = Object.assign(
        (...args: unknown[]) => {
          queue.push(args)
        },
        { a: queue, l: Date.now() },
      )
      const script = document.createElement('script')
      script.async = true
      script.src = 'https://mc.yandex.ru/metrika/tag.js'
      document.head.append(script)
    }
    window.ym(counterId, 'init', { webvisor: config.webvisor_enabled, clickmap: false, trackLinks: false })
  } catch {
    counterId = 0
  }
}
export function newRequestId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  // Plain HTTP outside loopback exposes getRandomValues but not randomUUID.
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}
export function track(name: EventName, crop_id?: string, forecast_id?: string) {
  void request('events', { event_id: newRequestId(), name, crop_id, forecast_id }).catch(() => {})
  if (counterId)
    try {
      window.ym?.(counterId, 'reachGoal', name)
    } catch {
      /* optional */
    }
}
