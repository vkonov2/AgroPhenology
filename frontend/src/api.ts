import {
  newRequestId,
  startJournal,
  endJournal,
  firstTouch,
  visitKey,
  type InterestContext,
} from './analytics'
import type {
  Availability,
  CalendarLayer,
  Issue,
  IssueDetails,
  ReviewedAdvice,
  SubstanceEntry,
} from './catalog'
export { newRequestId }
import { archives } from './archives'

export type Mode = 'demo' | 'historical'
export type Config = { mode: Mode; metrika_enabled: boolean; metrika_id: string; webvisor_enabled: boolean }
export type Crop = {
  crop_id: string
  title: string
  aliases: string[]
  disease_id: string | null
  disease_title: string | null
  forecast_issue_ids: string[]
  calendar_available: boolean
  reference_available: boolean
  forecast_available: boolean
}
export type Place = { cell_id: string; title: string; region: string }
export type Pair = { crop_id: string; cell_id: string; town?: number }
export type Period = {
  kind: 'planting' | 'harvest' | 'prevention'
  title: string
  start: string
  end: string
}
export type Calendar = {
  // In-memory metadata from the response headers, outside the calendar JSON.
  receipt?: VisitReceipt
  crop_id: string
  region: string
  year: number
  mode: Mode
  events: Period[]
  calendar_id: string
  flow_id: string
  applicability: string
  content_version: string
  layers: CalendarLayer[]
  issues: Issue[]
  substance_guide?: SubstanceEntry[]
  availability: Availability[]
}
export function calendarFields(c: Calendar) {
  return { crop_id: c.crop_id, calendar_id: c.calendar_id, flow_id: c.flow_id }
}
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
  calendar_id?: string
  availability: Availability[]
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
    !crop.forecast_available ||
    !Array.isArray(f?.weeks) ||
    (f.calendar_id && f.calendar_id !== calendar.calendar_id) ||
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
export type Advice = ReviewedAdvice & {
  forecast_id: string
  week_start: string
  actions: string[]
  active_substances: string[]
  events: Period[]
}
export type Choice = 'interested' | 'later'
type VisitReceipt = { choice?: Choice; version: number }
export function readChoice(response: Response): VisitReceipt | undefined {
  const choice = response.headers.get('X-Visit-Choice')
  const version = Number(response.headers.get('X-Choice-Version'))
  if (!Number.isSafeInteger(version)) return
  if (choice === 'none' && version === 0) return { version }
  if (version > 0 && (choice === 'interested' || choice === 'later')) return { choice, version }
}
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
  endJournal()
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
    headers: path === 'crops' ? firstTouch() : undefined,
    ...(body
      ? {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...((path === 'events' || path === 'interest') && visitKey()
              ? { 'X-Visit-Key': visitKey()! }
              : {}),
          },
          body: JSON.stringify(body),
        }
      : {}),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  })
  if (!response.ok) {
    const data = await response.json().catch(() => null)
    if (response.status === 404) {
      const source = path === 'events' ? (body as { forecast_id?: string }).forecast_id : undefined
      const current = !source || source === displayedForecast
      const bound =
        !!source ||
        path === 'interest' ||
        path.startsWith('recommendations?') ||
        path === 'forecast' ||
        // An explicitly reopened snapshot can also belong to a visit that
        // has already been replaced in another tab. F5 has its own recovery.
        (signal && path.startsWith('calendar?') && path.includes('calendar_id=')) ||
        path.startsWith('calendar/')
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
  if (path === 'crops' || path.startsWith('calendar?')) {
    const key = response.headers.get('X-Visit-Key')
    if (key)
      startJournal(
        key,
        async (item) => {
          try {
            await request('events', item)
            return true
          } catch (e) {
            return e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 429
          }
        },
        sendGoal,
      )
  }
  inspect?.(response)
  return response.status === 204 ? (undefined as T) : response.json()
}
export const api = {
  async receipt(signal?: AbortSignal) {
    let renewed = false
    let choice: Choice | undefined
    let version = 0
    const crops = await request<Crop[]>('crops', undefined, signal, (r) => {
      renewed = r.headers.get('X-Visit-Renewed') === '1'
      const receipt = readChoice(r)
      choice = receipt?.choice
      version = receipt?.version ?? 0
    })
    return { crops, renewed, choice, version }
  },
  async boot() {
    const { crops, renewed, choice, version } = await this.receipt()
    const [places, config] = await Promise.all([request<Place[]>('locations'), request<Config>('config')])
    if (config?.mode !== 'historical' && config?.mode !== 'demo')
      throw new ApiError(503, 'CONFIG_UNAVAILABLE')
    return { crops, places, config, renewed, choice, version }
  },
  async calendar(
    { crop_id, cell_id }: Pair,
    mode: Mode,
    signal?: AbortSignal,
    inspect?: (r: Response) => void,
    context: { calendar_id: string } | { flow_id: string } = { flow_id: newRequestId() },
  ) {
    let receipt: VisitReceipt | undefined
    const cal = await request<Calendar>(
      'calendar?' + new URLSearchParams({ crop_id, cell_id, year: '2027', ...context }),
      undefined,
      signal,
      (r) => {
        receipt = readChoice(r)
        inspect?.(r)
      },
    )
    if (
      cal.mode !== mode ||
      cal.crop_id !== crop_id ||
      cal.year !== 2027 ||
      ('calendar_id' in context && cal.calendar_id !== context.calendar_id)
    )
      throw new ApiError(503, 'SOURCE_UNAVAILABLE')
    return { ...cal, receipt }
  },
  calculate: (
    { crop_id, cell_id }: Pair,
    request_id: string,
    signal: AbortSignal,
    inspect: (response: Response) => void,
    calendar_id?: string,
  ) =>
    request<Forecast>('forecast', { crop_id, cell_id, year: 2027, request_id, calendar_id }, signal, inspect),
  restore: (id: string, signal?: AbortSignal) =>
    request<Forecast>('forecast/' + encodeURIComponent(id), undefined, signal),
  issue: (calendar_id: string, issue_id: string, advice = false) =>
    request<IssueDetails>(
      'calendar/' +
        encodeURIComponent(calendar_id) +
        '/issues/' +
        encodeURIComponent(issue_id) +
        (advice ? '?advice=true' : ''),
    ),
  async answer(
    context: InterestContext,
    choice: Choice,
    answer_request_id: string,
    expected_version: number,
  ) {
    let latest: { choice: Choice; version: number } | undefined
    const receipt = await request<{ saved: boolean; choice: Choice; version: number }>(
      'interest',
      {
        calendar_id: context.calendar_id,
        forecast_id: 'forecast_id' in context ? context.forecast_id : undefined,
        answer_context: context.answer_context,
        choice,
        answer_request_id,
        expected_version,
      },
      undefined,
      (r) => {
        const current = readChoice(r)
        if (current?.choice) latest = { choice: current.choice, version: current.version }
      },
    )
    return latest && latest.version > receipt.version ? { ...receipt, ...latest } : receipt
  },
  disease: (id: string) => request<Disease>('diseases/' + encodeURIComponent(id)),
  advice: (forecast_id: string, week_start: string) =>
    request<Advice>('recommendations?' + new URLSearchParams({ forecast_id, week_start })),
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
function sendGoal(name: string) {
  // Только прежние разрешённые цели без параметров визита.
  if (
    !counterId ||
    ![
      'calendar_view',
      'forecast_click',
      'forecast_view',
      'week_open',
      'disease_open',
      'advice_open',
      'crop_change',
      'location_change',
      'interest_click',
      'error_view',
    ].includes(name)
  )
    return
  try {
    window.ym?.(counterId, 'reachGoal', name)
  } catch {
    /* optional */
  }
}
export function errorCode(e: unknown) {
  if (e instanceof ApiError) {
    if (e.status === 503) return 'unavailable'
    if (e.status === 409) return 'conflict'
    if (e.status === 404) return 'expired'
    if (e.status === 422) return 'invalid'
    return 'unknown'
  }
  return e instanceof DOMException && e.name === 'TimeoutError' ? 'timeout' : 'network'
}
