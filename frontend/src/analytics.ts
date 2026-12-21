/** Второй журнал. Здесь нет адреса страницы, текста поиска, координат или содержимого ошибок. */
export function newRequestId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  // На HTTP за пределами loopback доступен getRandomValues, но не randomUUID.
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

export function firstTouch() {
  const headers: Record<string, string> = {
    'X-Analytics-Version': '2',
    'X-Device': innerWidth < 720 ? 'mobile' : innerWidth < 1024 ? 'tablet' : 'desktop',
  }
  const query = new URLSearchParams(location.search)
  for (const field of ['source', 'medium', 'campaign', 'content']) {
    const value = query.get('utm_' + field)?.toLowerCase()
    if (value) headers['X-Utm-' + field] = /^[a-z0-9_-]{1,40}$/.test(value) ? value : 'other'
  }
  return headers
}

type Landing = { flow_id: string }
type Selected = Landing & { crop_id: string }
type Calendar = Selected & { calendar_id: string }
type Result = Calendar & { forecast_id: string }
export type Material = (
  (Calendar & { context: 'reference' }) | (Result & { context: 'historical'; week_start: string })
) & {
  issue_id: string
  advice_id?: string
}
export type InterestContext =
  (Calendar & { answer_context: 'calendar_only' }) | (Result & { answer_context: 'result' })
export type Method = 'list' | 'map' | 'manual' | 'geolocation'
export type Stage = 'form' | 'map' | 'calendar' | 'forecast' | 'material' | 'interest'
type Payloads = Record<
  | 'landing_view'
  | 'crop_selector_open'
  | 'crop_search_empty'
  | 'location_selector_open'
  | 'map_open'
  | 'map_cancel',
  Landing
> &
  Record<'crop_selected' | 'calendar_click', Selected> &
  Record<
    | 'crop_change'
    | 'location_change'
    | 'forecast_available_view'
    | 'forecast_unavailable_view'
    | 'forecast_request_interest'
    | 'care_open',
    Calendar
  > &
  Record<
    | 'disease_open'
    | 'issue_open'
    | 'advice_available_view'
    | 'advice_click'
    | 'advice_open'
    | 'product_list_view',
    Material
  > &
  Record<'product_item_view' | 'product_open' | 'instruction_click', Material & { product_id: string }> & {
    location_selected: Landing & { method: Method }
    calendar_view: Calendar & { forecast_available: boolean }
    forecast_click: Calendar & { request_id: string }
    forecast_view: Result & { request_id: string }
    week_open: Result & { week_start: string }
    interest_view: InterestContext
    interest_click: InterestContext & { answer_request_id: string }
    error_view: Landing & {
      stage: Stage
      error_code: string
      crop_id?: string
      calendar_id?: string
      forecast_id?: string
    }
  }
type Name = keyof Payloads
type Entry = Payloads[Name] & {
  name: Name
  event_id: string
  occurred_at: string
  analytics_version: 2
  tab_id: string
  seq: number
}
type Journal = {
  key: string
  tab_id: string
  seq: number
  seen: string[]
  queue: Entry[]
}
type Sender = (item: Entry, key: string) => Promise<boolean>
const storageKey = 'dacha-journal-v2'
let journal: Journal | undefined
let send: Sender
let goal: (name: Name) => void
const inFlight = new Set<string>()
let retry: number | undefined
let backoff = 1000

function save() {
  try {
    if (journal) sessionStorage.setItem(storageKey, JSON.stringify(journal))
    else sessionStorage.removeItem(storageKey)
  } catch {
    // Календарь и очередь в памяти продолжают работать при отказе хранилища.
  }
}

function flush() {
  const current = journal
  if (!current) return
  for (const item of current.queue) dispatch(item, current)
}
function dispatch(item: Entry, current: Journal) {
  if (inFlight.has(item.event_id)) return
  inFlight.add(item.event_id)
  void send(item, current.key)
    .catch(() => false)
    .then((done) => {
      inFlight.delete(item.event_id)
      if (current !== journal) return
      if (done) {
        current.queue = current.queue.filter((entry) => entry.event_id !== item.event_id)
        if (!current.queue.length) backoff = 1000
        save()
      } else if (retry === undefined) {
        retry = window.setTimeout(() => {
          retry = undefined
          flush()
        }, backoff)
        backoff = Math.min(60_000, backoff * 2)
      }
    })
}
window.addEventListener('online', flush)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flush()
})

export function visitKey() {
  return journal?.key
}
export function endJournal() {
  window.clearTimeout(retry)
  retry = undefined
  journal = undefined
  backoff = 1000
  save()
}

export function startJournal(key: string, sender: Sender, goalSender: typeof goal) {
  send = sender
  goal = goalSender
  if (journal?.key === key) return
  if (journal) endJournal()
  // F5 продолжает последовательность. Новое окно может унаследовать копию
  // sessionStorage от opener. Не продолжаем его нумерацию и очередь.
  try {
    const existing = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null')
    const navigation = performance.getEntriesByType('navigation')[0] as
      PerformanceNavigationTiming | undefined
    if (
      existing?.key === key &&
      navigation?.type !== 'navigate' &&
      Array.isArray(existing.seen) &&
      Array.isArray(existing.queue) &&
      Number.isSafeInteger(existing.seq) &&
      typeof existing.tab_id === 'string'
    )
      journal = existing
  } catch {
    /* Вкладка без хранилища */
  }
  journal ??= { key, tab_id: newRequestId(), seq: 0, seen: [], queue: [] }
  flush()
}

export function track<N extends Name>(name: N, fields: Payloads[N]) {
  const j = journal
  if (!j) return
  const event: Entry = {
    ...fields,
    name,
    event_id: newRequestId(),
    analytics_version: 2,
    tab_id: j.tab_id,
    occurred_at: new Date().toISOString(),
    seq: ++j.seq,
  }
  if (j.queue.length >= 100) j.queue.shift()
  j.queue.push(event)
  save()
  // Отправить сразу только это событие. Ошибки предыдущих ждут backoff.
  dispatch(event, j)
  goal(name)
}

export function impression<N extends Name>(name: N, fields: Payloads[N]) {
  const j = journal
  if (!j) return
  const id = name === 'landing_view' ? name : name + ':' + JSON.stringify(fields, Object.keys(fields).sort())
  if (j.seen.includes(id)) return
  j.seen.push(id)
  track(name, fields)
}
