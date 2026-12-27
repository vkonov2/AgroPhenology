import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { SeasonLandscape } from './SeasonLandscape'
import { MonthStamp } from './MonthStamp'
import {
  AlertCircle,
  Ban,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Eye,
  ShoppingBasket,
  Sprout,
  TriangleAlert,
  CircleDashed,
  Layers3,
} from 'lucide-react'
import type { Week, Period } from './api'
import type { CalendarLayer, LayerKind } from './catalog'
import { dayMarkerLabel, groups, groupOrder, MonthRange } from './Reference'
import type { Layers } from './session'
import { DemoBadge, canAnimate, Dialog, openDialogFrom, SeasonLeaves } from './shared'
import {
  covers,
  dayOf,
  weekdayOf,
  levelText,
  monthOf,
  monthSlice,
  months,
  pretty,
  range,
  rowsFor,
  shift,
  stamp,
  signal,
  abbreviations,
  periodLabel,
  withinSeason,
  type Interval,
} from './dates'

const kinds = { planting: Sprout, harvest: ShoppingBasket, risk: AlertCircle, prevention: Eye }
const labels = { planting: 'Посадка', harvest: 'Сбор', risk: 'Риск', prevention: 'Профилактика' }

// A cross-month week has one Monday and two views. The caption lives in
// unused grid tracks only. The button below retains the full accessible range.
function WeekBridge({ row, period }: { row: string[]; period?: Interval }) {
  const start = row.findIndex(Boolean)
  const end = row.indexOf('')
  if (!start && (!period || end === -1)) return null
  return (
    <span
      className="week-bridge"
      aria-hidden
      style={{ gridColumn: start ? `1 / ${start + 1}` : `${end + 1} / 8` }}
    >
      {start > 0 && (
        <svg className="meadow-flight" viewBox="0 0 96 36" fill="none" focusable="false">
          <path
            d="M2 25C18 27 33 11 26 8C16 4 17 26 40 27Q53 28 62 20"
            stroke="currentColor"
            strokeDasharray="2 4"
            strokeLinecap="round"
            strokeWidth="1.5"
          />
          <g transform="translate(78 17) rotate(24)">
            {[1, -1].map((side) => (
              <g key={side} transform={`scale(${side} 1)`}>
                <g className="meadow-wing">
                  <path
                    d="M0 1Q4-11 15-12Q16-2 7 2C17 8 4 17 0 5Z"
                    fill="#62bada"
                    stroke="#285258"
                    strokeWidth="1.5"
                  />
                  <path d="M3 0Q7-6 12-8Q10-2 3 0M3 4Q10 3 8 7Q5 10 3 4" fill="#c6f5f2" />
                </g>
              </g>
            ))}
            <path d="M0 10V-3M-4-8L0-2 4-8" stroke="#28493a" strokeWidth="1.8" strokeLinecap="round" />
          </g>
        </svg>
      )}
      {period && (
        <span data-short={periodLabel(period).length <= 16 || undefined}>{periodLabel(period)}</span>
      )}
    </span>
  )
}

function yearSummary(work: (CalendarLayer | Period)[], weeks?: Week[], coverage?: Interval) {
  return months.map((label, i) => {
    const num = i + 1
    const inMonth = (p: Interval) => monthOf(p.start) <= num && monthOf(p.end) >= num
    const entries = work.filter(inMonth)
    const kinds = groupOrder.filter((kind) => entries.some((e) => e.kind === kind))
    const periods = weeks?.filter((week) => {
      const part = withinSeason(week, coverage)
      return part && inMonth(part)
    })
    const risk = !!periods?.some(signal)
    const incomplete = !risk && periods?.some((w) => w.level === 'insufficient')
    const weather = !periods
      ? ''
      : !periods.length
        ? 'Вне расчёта'
        : risk
          ? 'Есть сигнал'
          : incomplete
            ? 'Мало данных'
            : 'Без сигнала'
    const title = [label + ' 2027', ...entries.map((e) => e.title), ...(risk ? ['Есть сигнал'] : [])].join(
      ' · ',
    )
    return { num, label, entries, kinds, weather, risk, incomplete, title, withWork: entries.length > 0 }
  })
}

function exactPeriods(entries: (CalendarLayer | Period)[], kind?: LayerKind) {
  if (!kind) return []
  const rows = entries.filter((e) => e.kind === kind)
  // A month, a ten-day period or an open end must not look as precise as
  // a dated interval. Keep the original marks for a mixed month too.
  return rows.every((e): e is CalendarLayer => 'precision' in e && e.precision === 'дни') ? rows : []
}

function MonthPicker({
  siteLabel,
  floweringOnly,
  year,
  month,
  move,
}: {
  year: ReturnType<typeof yearSummary>
  siteLabel?: string
  floweringOnly?: boolean
  month: number
  move: (num: number) => void
}) {
  const [open, show] = useState(false)
  // Highlight the visible calendar marks only for the lifetime of this dialog.
  const [spotlight, highlight] = useState<LayerKind>()
  const [listMatches, showList] = useState(false)
  const summary = useRef<HTMLDivElement>(null)
  function close() {
    show(false)
    highlight(undefined)
    showList(false)
  }
  const tiles = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!open) return
    const active = tiles.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')
    active?.focus({ preventScroll: true })
    active?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  }, [open])
  useLayoutEffect(() => {
    if (listMatches && spotlight) summary.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  }, [spotlight, listMatches])
  function toggle(kind: LayerKind) {
    // On short screens the matching tiles may lie above the visible area.
    const dialog = tiles.current?.closest('dialog')
    showList(!!dialog && dialog.scrollHeight > dialog.clientHeight + 1)
    highlight(spotlight === kind ? undefined : kind)
  }
  const matches = spotlight ? year.filter((m) => m.kinds.includes(spotlight)).map((m) => m.label) : []
  const keys = groupOrder.filter((kind) => year.some((row) => row.kinds.includes(kind)))
  function arrow(e: KeyboardEvent<HTMLButtonElement>, num: number) {
    if (e.altKey || e.ctrlKey || e.metaKey || !tiles.current) return
    const cols = getComputedStyle(tiles.current).gridTemplateColumns.split(' ').length
    const target = (
      {
        ArrowUp: num - cols,
        ArrowDown: num + cols,
        ArrowLeft: num - 1,
        ArrowRight: num + 1,
        Home: 1,
        End: 12,
      } as Record<string, number>
    )[e.key]
    if (target === undefined) return
    e.preventDefault()
    const to = tiles.current.children[target - 1]
    if (to instanceof HTMLButtonElement) to.focus()
  }
  return (
    <>
      <h2 aria-label={months[month - 1]}>
        <button
          type="button"
          className="pick-period"
          aria-label={'Выбрать месяц · ' + months[month - 1]}
          aria-haspopup="dialog"
          onClick={openDialogFrom(show)}
        >
          {months[month - 1]} <ChevronDown size={20} />
        </button>
      </h2>
      {open && (
        <Dialog title="Выберите месяц" onClose={close}>
          <div
            className="month-index"
            onFocus={({ target }) => {
              // Firefox may scroll just far enough to reveal the title of the tile.
              if (!target.matches(':focus-visible')) return
              requestAnimationFrame(() => {
                if (document.activeElement === target)
                  target.scrollIntoView({ block: 'nearest', behavior: 'instant' })
              })
            }}
          >
            <p className="ym-hide-content">{siteLabel} · 2027</p>
            <div className={'month-tiles ' + (spotlight ?? '')} ref={tiles}>
              {year.map(({ label, num, entries, kinds, weather, risk, incomplete }) => {
                const description = kinds.map((k) => groups[k].label).join(', ') || 'Нет выбранных меток'
                const rows = exactPeriods(entries, spotlight)
                const dates = rows
                  .map((row) => {
                    const { start, end } = monthSlice(row, num)
                    return dayMarkerLabel(row) + ' · ' + range(stamp(num, start), stamp(num, end))
                  })
                  .join('. ')
                return (
                  <button
                    type="button"
                    key={num}
                    aria-pressed={num === month}
                    data-month={num}
                    data-match={(spotlight && kinds.includes(spotlight)) || undefined}
                    aria-description={dates ? description + '. ' + dates : description}
                    title={dates || undefined}
                    onKeyDown={(e) => arrow(e, num)}
                    onClick={() => {
                      close()
                      move(num)
                    }}
                  >
                    <MonthStamp month={num} />
                    {month === num && <Check className="selected-month" size={16} aria-hidden />}
                    <span className="sr">{label}</span>
                    <strong aria-hidden>{label}</strong>
                    {label.length > 6 && (
                      <strong className="short-name" aria-hidden>
                        {label.slice(0, 3)}.
                      </strong>
                    )}
                    <span
                      className="work-marks"
                      aria-hidden
                      data-dated={!!dates || undefined}
                      style={
                        dates
                          ? ({ '--draw-after': matches.indexOf(label) * 42 + 'ms' } as CSSProperties)
                          : undefined
                      }
                    >
                      {kinds.length
                        ? kinds.map((k) => (
                            <i key={k} className={k} data-lit={k === spotlight || undefined} />
                          ))
                        : '—'}
                      {dates && <MonthRange key={spotlight} month={num} rows={rows} />}
                    </span>
                    {weather && (
                      <small data-signal={risk || undefined} data-incomplete={incomplete || undefined}>
                        {risk && <TriangleAlert size={12} />}
                        {weather}
                      </small>
                    )}
                  </button>
                )
              })}
            </div>
            {keys.length ? (
              <div className="month-guide" role="group" aria-label="Подсветить месяцы по виду работ">
                {keys.map((k) => (
                  <button
                    key={k}
                    type="button"
                    className={k}
                    aria-pressed={spotlight === k}
                    onClick={() => toggle(k)}
                  >
                    <i className={k} aria-hidden />
                    {groups[k].short}
                  </button>
                ))}
                <div
                  ref={summary}
                  role="status"
                  aria-atomic="true"
                  className={listMatches && spotlight ? 'matched-months ' + spotlight : 'sr'}
                >
                  {spotlight && (
                    <>
                      <b>{groups[spotlight].label}</b> {matches.join(', ')}
                    </>
                  )}
                </div>
              </div>
            ) : (
              <p>Метки скрыты. Их можно включить в календаре.</p>
            )}
            {year.some((m) => m.risk) && (
              <p className="month-note">
                Откройте месяц с сигналом, чтобы выбрать неделю для осмотра.
                {floweringOnly && ' Для земляники важны только недели цветения.'}
              </p>
            )}
          </div>
        </Dialog>
      )}
    </>
  )
}

const weekdays = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье']
type Props = {
  siteLabel?: string
  markDemo: boolean
  historical: boolean
  weekAction?: ReactNode
  date: string
  layers: Layers
  events: Period[]
  reference: CalendarLayer[]
  workPreview?: CalendarLayer
  available: boolean
  weeks?: Week[]
  coverage?: Interval
  floweringOnly?: boolean
  keyboardDetails?: () => void
  signalDate?: string
  setLayer: (k: keyof Layers) => void
  select: (date: string, open: boolean) => void
}
function focusSelectedDay(iso: string) {
  const day = document.querySelector<HTMLButtonElement>(`[data-date="${iso}"][aria-pressed="true"]`)
  day?.focus({ preventScroll: true })
  const row = day?.closest('.week')
  if (day && row) {
    const target = row.clientHeight < innerHeight - 120 ? row : day
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
}
// A native dialog may still be restoring focus to its trigger. Let that
// complete first. The selected-date guard discards stale callbacks.
export function focusDay(iso: string) {
  requestAnimationFrame(() => focusSelectedDay(iso))
}
export function Grid({
  date,
  layers,
  events,
  available,
  reference,
  workPreview,
  weeks,
  coverage,
  floweringOnly,
  signalDate,
  keyboardDetails,
  setLayer,
  select,
  markDemo,
  siteLabel,
  historical,
  weekAction,
}: Props) {
  const month = monthOf(date)
  const [showLayers, expand] = useState(false)
  const weekday = weekdayOf(date)
  const [pointedLayer, pointAt] = useState<LayerKind>()
  const [focusedLayer, focusOn] = useState<LayerKind>()
  const previousMonth = useRef(month)
  const dates = useRef<HTMLDivElement>(null)
  const touch = useRef<{ x: number; y: number } | null>(null)
  const calendar = useRef<HTMLElement>(null)
  const heading = useRef<HTMLDivElement>(null)
  const actions = useRef<HTMLDivElement>(null)
  const caption = useRef<HTMLDivElement>(null)
  const visibleDay = useRef<Element | null>(null)
  const arrowTarget = useRef('')
  useLayoutEffect(() => {
    // A jump can also come from a planting date, a week, or a new result.
    // Only decorate a newly committed month, never a restored first screen.
    const previous = previousMonth.current
    previousMonth.current = month
    if (dates.current && previous !== month && canAnimate())
      dates.current.dataset.turn = month > previous ? 'next' : 'previous'
  }, [month])
  // The period and the crop name can wrap when either the week or the
  // available width changes. Reserve the actual header rather than a preset.
  const measureTools = useCallback(() => {
    const card = calendar.current
    const title = heading.current
    if (!card || !title) return
    const month = title.offsetHeight
    const full = month + (actions.current?.offsetHeight ?? 0) + (caption.current?.offsetHeight ?? 0)
    const limit = innerHeight * (innerWidth >= 960 ? 0.34 : 0.42)
    card.style.setProperty('--month-clearance', month + 7 + 'px')
    card.style.setProperty('--tools-clearance', full + 7 + 'px')
    card.toggleAttribute('data-compact-tools', !showLayers && full <= limit)
  }, [showLayers])
  useLayoutEffect(() => {
    // The next key can arrive before the next resize callback. Focus the
    // committed button immediately, including after a month boundary.
    if (arrowTarget.current === date) {
      measureTools()
      focusSelectedDay(date)
    }
    arrowTarget.current = ''
  }, [date, measureTools])
  useLayoutEffect(() => {
    const control = heading.current
    const tools = actions.current
    const key = caption.current
    if (!control || !key) return
    measureTools()
    const observer = new ResizeObserver(measureTools)
    observer.observe(control, { box: 'border-box' })
    if (tools) observer.observe(tools, { box: 'border-box' })
    observer.observe(key, { box: 'border-box' })
    window.addEventListener('resize', measureTools)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measureTools)
    }
  }, [historical, available, measureTools])
  useLayoutEffect(() => {
    if (!showLayers) {
      const day = visibleDay.current
      visibleDay.current = null
      if (day?.isConnected && day.matches('[aria-pressed=true]')) {
        measureTools()
        day.closest('.week')?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
      }
      return
    }
    if (!actions.current || !heading.current) return
    // Opening the filters releases the pinned controls in a long month.
    if (actions.current.getBoundingClientRect().top < heading.current.getBoundingClientRect().bottom - 1)
      calendar.current?.scrollIntoView({ block: 'start', behavior: 'instant' })
  }, [showLayers, measureTools])
  function toggleLayers() {
    // Closing the filters should not lose a visible selection or pull a
    // visitor back to a week they have already scrolled away from.
    if (!showLayers && weekAction && caption.current) {
      const day = dates.current?.querySelector('.day[aria-pressed=true]')
      const rect = day?.closest('.week')?.getBoundingClientRect()
      if (
        day &&
        rect &&
        rect.top >= caption.current.getBoundingClientRect().bottom - 1 &&
        rect.bottom <= innerHeight + 1
      )
        visibleDay.current = day
    }
    expand(!showLayers)
  }
  const rows = rowsFor(month)
  const hasWeeks = weeks?.some((w) => {
    const part = withinSeason(w, coverage)
    return part && monthOf(part.start) <= month && monthOf(part.end) >= month
  })
  const referenceMode = historical || !available
  const markers = referenceMode ? reference.filter((e) => e.year_offset === 0) : []
  // The summary always contains the season's dates, including hidden layers.
  // Ignore a stale hover from a previous crop or a row with its layer turned off.
  const activeWork =
    workPreview && !pointedLayer && layers[workPreview.kind] && markers.includes(workPreview)
      ? workPreview
      : undefined
  const preview = pointedLayer ?? activeWork?.kind ?? focusedLayer
  const monthKinds = groupOrder.filter((kind) =>
    markers.some((e) => e.kind === kind && monthOf(e.start) <= month && monthOf(e.end) >= month),
  )
  const visibleKinds = monthKinds.filter((kind) => layers[kind])
  const work = [...events, ...markers].filter((e) => layers[e.kind])
  const year = yearSummary(work, layers.risk ? weeks : undefined, coverage)
  const move = (where: number) => {
    if (where < 1 || where > 12 || where === month) return
    select(stamp(where), false)
    if (calendar.current && calendar.current.getBoundingClientRect().top < -12) {
      calendar.current.scrollIntoView({
        block: 'start',
        behavior: canAnimate() ? 'smooth' : 'instant',
      })
    }
  }
  function chooseMonth(num: number) {
    move(num)
    // Native dialog close first restores the month trigger. On short
    // screens the heading may fit, with the whole first week below it.
    requestAnimationFrame(() => {
      const card = calendar.current
      const first = card?.querySelector('.week')
      if (!card || !first || document.querySelector('dialog[open]')) return
      if (first.getBoundingClientRect().bottom > innerHeight)
        card.scrollIntoView({ block: 'start', behavior: canAnimate() ? 'smooth' : 'instant' })
    })
  }
  function arrows(e: KeyboardEvent<HTMLButtonElement>, day: string) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
    const offset = ({ ArrowUp: -7, ArrowDown: 7, ArrowLeft: -1, ArrowRight: 1 } as Record<string, number>)[
      e.key
    ]
    let next = ''
    const last = (n: number) => new Date(2027, n, 0, 12).getDate()
    if (offset) next = shift(day, offset)
    else if (e.key === 'PageUp' || e.key === 'PageDown') {
      const target = month + (e.key === 'PageDown' ? 1 : -1)
      if (target >= 1 && target <= 12) next = stamp(target, Math.min(dayOf(day), last(target)))
    } else if (e.key === 'Home') next = stamp(month)
    else if (e.key === 'End') next = stamp(month, last(month))
    else return
    e.preventDefault()
    if (next) {
      // A focus move from an unselected day can land on the already selected
      // date. No date change means no layout effect on this path.
      if (next === date) {
        focusSelectedDay(next)
        return
      }
      arrowTarget.current = next
      select(next, false)
    }
  }
  return (
    <section
      ref={calendar}
      className={'grid-card card' + (referenceMode ? ' detailed-calendar' : '')}
      aria-label={historical ? 'Календарь осмотров' : 'Календарь работ'}
    >
      <div className="calendar-tools">
        <div className="month-control" ref={heading}>
          <div className="month-name">
            <div className="month-title">
              <div className="pick-month">
                {historical ? (
                  <MonthPicker
                    month={month}
                    year={year}
                    move={chooseMonth}
                    siteLabel={siteLabel}
                    floweringOnly={floweringOnly}
                  />
                ) : (
                  <>
                    <h2>
                      {months[month - 1]}
                      <ChevronDown size={20} />
                    </h2>
                    <select value={month} aria-label="Месяц" onChange={(e) => move(Number(e.target.value))}>
                      {months.map((m, i) => (
                        <option key={m} value={i + 1}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </>
                )}
              </div>
              <time className="calendar-year" dateTime="2027">
                2027
              </time>
            </div>
            {markDemo && <DemoBadge />}
            {siteLabel && <span className="month-site ym-hide-content">{siteLabel}</span>}
          </div>
          {historical && (
            <div className="calendar-view" aria-hidden>
              <SeasonLandscape month={month} />
            </div>
          )}
          <div
            className="year-rail"
            role="group"
            aria-label="Быстрый переход по году"
            style={{ '--year-index': month - 1 } as CSSProperties}
          >
            {year.map(({ num, label, title, withWork, risk }, i) => {
              return (
                <button
                  key={label}
                  type="button"
                  title={title}
                  aria-description={title}
                  aria-pressed={month === num}
                  data-period={
                    activeWork && monthOf(activeWork.start) <= num && num <= monthOf(activeWork.end)
                      ? activeWork.kind
                      : undefined
                  }
                  className={(withWork ? 'with-work ' : '') + (risk ? 'with-risk' : '')}
                  tabIndex={month === num ? 0 : -1}
                  onKeyDown={(e) => {
                    const next = num + (e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0)
                    if (next !== num) {
                      e.preventDefault()
                      move(next)
                      const sibling =
                        next > num ? e.currentTarget.nextElementSibling : e.currentTarget.previousElementSibling
                      if (sibling instanceof HTMLButtonElement) sibling.focus()
                    }
                  }}
                  onClick={() => move(num)}
                >
                  {abbreviations[i]}
                  <i />
                </button>
              )
            })}
          </div>
          <div className="arrows">
            <button
              className="icon"
              aria-label="Назад"
              aria-disabled={month === 1}
              onClick={() => move(month - 1)}
            >
              <ChevronLeft />
            </button>
            <button
              className="icon"
              aria-label="Вперёд"
              aria-disabled={month === 12}
              onClick={() => move(month + 1)}
            >
              <ChevronRight />
            </button>
          </div>
        </div>
        {referenceMode ? (
          <div className="layer-switch" ref={actions}>
            <div className="layers">
              {weekAction}
              {(!weekAction || monthKinds.length > 0) && (
                <div className="month-key" aria-label="Метки этого месяца" role="group">
                  {visibleKinds.map((k) => (
                    <span key={k}>
                      <i aria-hidden className={k} />
                      {groups[k].short}
                    </span>
                  ))}
                  {!visibleKinds.length && (monthKinds.length ? 'Метки скрыты' : 'В этом месяце нет меток')}
                </div>
              )}
              <button
                className="secondary layer-toggle"
                type="button"
                aria-expanded={showLayers}
                aria-controls="calendar-markers"
                onClick={toggleLayers}
              >
                <Layers3 size={17} />
                Метки
                <ChevronDown size={15} />
              </button>
            </div>
            <div
              id="calendar-markers"
              className="layer-list"
              data-open={showLayers}
              role="group"
              aria-label="Что показывать в календаре"
            >
              {groupOrder.map((k) => {
                const { label } = groups[k]
                return (
                  <label
                    key={k}
                    className={'layer ' + k}
                    onPointerEnter={(event) => {
                      if (event.pointerType === 'mouse') pointAt(k)
                    }}
                    onPointerLeave={() => pointAt(undefined)}
                  >
                    <input
                      type="checkbox"
                      checked={layers[k]}
                      onChange={() => setLayer(k)}
                      onFocus={(event) => {
                        if (event.currentTarget.matches(':focus-visible')) {
                          pointAt(undefined)
                          focusOn(k)
                        }
                      }}
                      onKeyDown={(event) => {
                        // Space can switch a mouse-focused checkbox to keyboard
                        // focus without a second focus event.
                        if (event.key === ' ') {
                          pointAt(undefined)
                          focusOn(k)
                        }
                      }}
                      onBlur={() => focusOn(undefined)}
                    />
                    <span>
                      <i aria-hidden className={k} />
                      {label}
                      <Check size={14} />
                    </span>
                  </label>
                )
              })}
              {weeks && (
                <label className="layer risk">
                  <input type="checkbox" checked={layers.risk} onChange={() => setLayer('risk')} />
                  <span>
                    <AlertCircle size={16} />
                    Полосы риска
                    <Check size={14} />
                  </span>
                </label>
              )}
              {events.some((e) => e.kind === 'prevention') && (
                <label className="layer prevention">
                  <input type="checkbox" checked={layers.prevention} onChange={() => setLayer('prevention')} />
                  <span>
                    <Eye size={16} />
                    Осмотры
                    <Check size={14} />
                  </span>
                </label>
              )}
            </div>
          </div>
        ) : (
          <div
            className="layers"
            role="group"
            aria-label={weekAction ? 'Выбранная неделя и риск' : 'Слои календаря'}
          >
            {weekAction}
            {(Object.keys(kinds) as (keyof typeof kinds)[]).map((k) => {
              const Icon = kinds[k]
              const disabled =
                k === 'risk' ? !weeks : k === 'prevention' && !events.some((e) => e.kind === 'prevention')
              return (
                <label
                  key={k}
                  className={'layer ' + k}
                  title={
                    disabled
                      ? k === 'risk'
                        ? 'Сначала рассчитайте риск'
                        : 'Сначала откройте профилактику'
                      : labels[k]
                  }
                >
                  <input
                    type="checkbox"
                    checked={!disabled && layers[k]}
                    disabled={disabled}
                    onChange={() => setLayer(k)}
                  />
                  <span>
                    <Icon size={16} />
                    {labels[k]}
                    <Check size={14} />
                  </span>
                </label>
              )
            })}
          </div>
        )}
        <div className="calendar-caption" ref={caption}>
          {floweringOnly && layers.risk && hasWeeks && (
            <p className="flowering-note">Сигналы только во время цветения.</p>
          )}
          {historical && !floweringOnly && layers.risk && hasWeeks && (
            <p className="weather-key">Сигналы по погоде прошлых сезонов</p>
          )}
          <div className="weekdays" aria-hidden style={{ '--weekday': weekday } as CSSProperties}>
            {['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((d, j) => (
              <span key={d} data-current={weekday === j || undefined}>
                {d}
              </span>
            ))}
          </div>
        </div>
      </div>
      <div
        key={month}
        ref={dates}
        className="dates"
        onTouchStart={(e) => {
          touch.current = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null
        }}
        onTouchCancel={() => {
          touch.current = null
        }}
        onTouchEnd={(e) => {
          if (!touch.current || e.changedTouches.length !== 1) return
          const dx = e.changedTouches[0].clientX - touch.current.x
          const dy = e.changedTouches[0].clientY - touch.current.y
          touch.current = null
          if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 2) move(month + (dx < 0 ? 1 : -1))
        }}
      >
        {rows.map((row, i) => {
          const first = row.find(Boolean)!
          const week = layers.risk ? weeks?.find((w) => covers(w, first)) : undefined
          const part = week && withinSeason(week, coverage)
          const visible = part ? row.filter((day) => day && covers(part, day)) : []
          const inView = visible[0]
          const startColumn = row.indexOf(inView)
          const partial = week && part && (week.start !== part.start || week.end !== part.end)
          const selected = !!part && covers(part, date)
          const isMissing = week?.level === 'insufficient'
          return (
            <div
              key={i}
              className="week"
              data-active={selected ? week?.level : undefined}
              style={{ '--row': i } as CSSProperties}
            >
              <div className="days">
                {historical && inView && (
                  <span
                    className="week-range"
                    aria-hidden
                    style={{ gridColumn: `${startColumn + 1} / span ${visible.length}` }}
                  />
                )}
                {historical && inView && !partial && part && monthOf(part.start) !== monthOf(part.end) && (
                  <WeekBridge row={row} period={part} />
                )}
                {historical && !weeks && !i && month >= 4 && month <= 9 && <WeekBridge row={row} />}
                {row.map((day, j) => {
                  if (!day) return <span key={j} />
                  const scheduled = events.filter((e) => covers(e, day))
                  const tasks = scheduled.filter((e) => layers[e.kind])
                  const referenceDay = markers.filter((e) => e.start <= day && day <= e.end && layers[e.kind])
                  // A plan entry highlights its own dates, even if other jobs share its colour.
                  const highlighted = activeWork
                    ? referenceDay.includes(activeWork)
                    : preview && referenceDay.some((entry) => entry.kind === preview)
                  const names = [
                    pretty(day) + ' 2027 года',
                    weekdays[j],
                    ...referenceDay.map(dayMarkerLabel),
                    ...scheduled.map((e) => e.title + (layers[e.kind] ? '' : ' (метка скрыта)')),
                  ]
                  const outside = layers.risk && coverage && !covers(coverage, day)
                  if (outside) names.push('Вне периода расчёта')
                  else if (week) names.push(levelText[week.level])
                  return (
                    <button
                      key={day}
                      type="button"
                      className="day"
                      style={{ '--column': j } as CSSProperties}
                      data-date={day}
                      data-period={highlighted ? preview : undefined}
                      data-outside={outside || undefined}
                      aria-label={names.join(', ')}
                      aria-pressed={date === day}
                      tabIndex={date === day ? 0 : -1}
                      onClick={(e) => {
                        select(day, true)
                        if (e.detail === 0) keyboardDetails?.()
                      }}
                      onKeyDown={(e) => arrows(e, day)}
                    >
                      {tasks.map((e) => {
                        const Icon = kinds[e.kind]
                        const start = j === 0 || day === e.start || dayOf(day) === 1
                        return e.kind === 'prevention' ? (
                          <Eye size={15} className="inspection" key={e.kind} />
                        ) : (
                          <span
                            key={e.kind}
                            className={[
                              'job',
                              e.kind,
                              start ? 'start' : '',
                              j === 6 || day === e.end || !row[j + 1] ? 'end' : '',
                            ].join(' ')}
                          >
                            {start && <Icon size={14} />}
                          </span>
                        )
                      })}
                      {!!referenceDay.length && (
                        <span className="date-markers" aria-hidden>
                          {visibleKinds
                            .filter((kind) => referenceDay.some((e) => e.kind === kind))
                            .map((kind) => (
                              <i key={kind} className={kind} />
                            ))}
                        </span>
                      )}
                      <span className="day-label" data-preview={highlighted ? preview : undefined}>
                        <span>{dayOf(day)}</span>
                        {historical && date === day && (
                          <svg className="date-sprout" aria-hidden focusable="false" viewBox="0 0 24 20">
                            <path d="M10 17Q-1 16 2 4Q13 5 10 17Z" fill="#9bcf50" />
                            <path d="M10 17Q9 2 23 2Q23 15 10 17Z" fill="#55a65b" />
                            <path d="M10 17Q9 2 23 2Z" fill="#c1df63" stroke="none" />
                          </svg>
                        )}
                      </span>
                    </button>
                  )
                })}
              </div>
              {week && part && inView && (
                <button
                  data-week={week.start}
                  aria-pressed={selected}
                  className={'band ' + week.level}
                  onFocus={({ currentTarget }) => {
                    // Firefox can leave the top line behind the pinned weekdays.
                    if (!currentTarget.matches(':focus-visible')) return
                    requestAnimationFrame(() => {
                      if (document.activeElement === currentTarget)
                        currentTarget.scrollIntoView({ block: 'nearest', behavior: 'instant' })
                    })
                  }}
                  onClick={(e) => {
                    select(inView, true)
                    if (e.detail === 0) keyboardDetails?.()
                  }}
                >
                  {isMissing ? <CircleDashed /> : week.level === 'none' ? <Ban /> : <TriangleAlert />}
                  <span className="band-text">
                    {levelText[week.level]} {partial && <small>Только {periodLabel(part)}</small>}
                  </span>{' '}
                  <span className="band-gap" />
                  {!isMissing && (
                    <span className="band-count">
                      <span className="band-years" aria-hidden>
                        <SeasonLeaves week={week} historical={historical} />
                      </span>
                      <b>
                        {week.hits} из {week.valid}
                        {historical && ' сезонов'}
                      </b>
                    </span>
                  )}
                  {!partial && <span className="sr">, {periodLabel(part)}</span>}
                  <ChevronRight className="end-arrow" />
                </button>
              )}
            </div>
          )
        })}
      </div>
      {(!weeks || !layers.risk || !hasWeeks) && (!historical || weeks || visibleKinds.length > 0) && (
        <div className="legend">
          {referenceMode
            ? !weeks
              ? 'Выберите дату, чтобы увидеть подробности.'
              : !layers.risk
                ? 'Полосы риска скрыты. Их можно включить в метках календаря.'
                : 'Вне периода расчёта.' +
                  (coverage
                    ? ' Расчёт доступен с ' + pretty(coverage.start) + ' по ' + pretty(coverage.end) + '.'
                    : '')
            : work.some((e) => monthOf(e.start) <= month && monthOf(e.end) >= month)
              ? 'Выберите дату, чтобы посмотреть работы на день.'
              : 'На этот месяц нет работ в выбранных слоях.'}
          {historical && signalDate && layers.risk && !hasWeeks && (
            <button
              type="button"
              className="flat signal-link"
              onClick={() => {
                select(signalDate, false)
                focusDay(signalDate)
              }}
            >
              К неделе с сигналом · {pretty(signalDate)}
              <ChevronRight size={16} />
            </button>
          )}
        </div>
      )}
    </section>
  )
}
