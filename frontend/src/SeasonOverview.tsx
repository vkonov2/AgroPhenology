import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type PointerEvent } from 'react'
import { ArrowRight, CalendarDays, ChevronRight } from 'lucide-react'
import type { Forecast, Week } from './api'
import { MonthStamp } from './MonthStamp'
import { SeasonLeaves } from './shared'
import {
  abbreviations,
  covers,
  firstSignal,
  monthOf,
  months,
  pretty,
  signal,
  periodLabel,
  withinSeason,
  type Interval,
} from './dates'

export const seasonWithoutSignals = (f: Forecast) =>
  f.weeks.every((w) => w.level === 'insufficient')
    ? 'Для сводки не хватает наблюдений'
    : 'В доступные недели сигналов не было'

// The illustration sits above the data. A continuous sky connects the spring
// blossom on the left with the autumn orchard at the other end of the season.
function Orchard() {
  return (
    <svg className="season-orchard" viewBox="0 0 560 76" aria-hidden focusable="false">
      <g className="orchard-day">
        <circle cx="197" cy="36" r="30" fill="#fff5a8" opacity=".36" />
        <circle cx="197" cy="36" r="17" fill="#ffbf47" />
        <circle cx="197" cy="33" r="14" fill="#ffda66" />
      </g>
      <g className="orchard-night" fill="#fff2b0">
        <path d="M206 14A16 16 0 1 0 214 41A19 19 0 0 1 206 14" />
        <path
          d="M135 15v7m-3.5-3.5h7M248 22v6m-3-3h6M389 12v7m-3.5-3.5h7"
          stroke="#fff9c9"
          strokeWidth="1.6"
        />
        <path
          d="M227 9h.1M344 18h.1M475 22h.1M153 34h.1M271 29h.1M115 27h.1M419 29h.1M51 12h.1"
          stroke="#fff8d7"
          strokeWidth="2.6"
          strokeLinecap="round"
        />
      </g>
      <g className="orchard-cloud" fill="#fffdf3">
        <path d="M54 33q7-6 28-5 5-10 15-7 11-18 25-2 9-4 18 7 21 1 23 6Z" />
        <path d="M328 25q12-4 24-4 9-10 18-3 15-1 24 6ZM148 40q30-6 65-1Z" opacity=".83" />
      </g>
      <path d="M0 49Q57 27 131 47T271 41Q337 22 397 40T560 44V80H0Z" fill="#a5c4a0" />
      <path d="M0 59Q57 29 148 52Q192 64 284 47T484 54L560 46V80H0Z" fill="#679b7a" />
      <path d="M0 54Q72 32 156 56T290 48Q366 39 466 52T560 51V80H0Z" fill="#cedb74" />
      <path d="M290 48Q349 43 437 63Q379 42 290 48M301 51Q344 53 372 65Q337 56 301 51" fill="#eff3a0" />
      <path d="M0 61Q101 49 169 56T323 66Q458 41 560 54V80H0Z" fill="#80b466" />
      <path d="M0 62Q97 48 198 65Q288 75 372 58Q472 41 560 60V80H0Z" fill="#568e5b" />
      <path d="M241 52c14 2 6 6 33 8s13 6 1 16h67q-5-9-45-15c-32-5-34-4-46-9" fill="#ffe1a0" />
      <g fill="#356d55">
        {[67, 81, 91, 352, 365, 380, 391, 477, 489].map((x, i) => (
          <path
            key={x}
            transform={`translate(${x} 59) scale(${[1, 0.76, 1.15, 0.84, 1.3, 1, 0.71, 1.02, 0.68][i]})`}
            d="M0-29Q-3-18-6-15L-3-16L-9-8L-5-9L-11 0H11L5-9L9-8L3-16L6-15Z"
          />
        ))}
      </g>
      <g transform="translate(431 32)">
        <path d="M-10 3L-15 25H16L11 3Z" fill="#ffedbe" />
        <path d="M5 4L9 25H16L11 4Z" fill="#cb8351" />
        <path d="M-15 5Q-13-8 0-11Q13-8 15 5Z" fill="#bd5830" />
        <path d="M-4 25V17Q0 11 4 17V25" fill="#644939" />
        <path d="M-16 7H16" stroke="#80523c" strokeWidth="2" />
        <g className="windmill">
          {[0, 90, 180, 270].map((angle) => (
            <g key={angle} transform={`rotate(${angle + 32})`} stroke="#80523c" strokeWidth="1.5">
              <path d="M0-7H6V-30H0Z" fill="#fff6da" />
              <path d="M0 0V-30M0-13h6m-6-6h6m-6-6h6" fill="none" />
            </g>
          ))}
          <circle r="4" fill="#90522c" stroke="#ffe0a6" strokeWidth="2" />
        </g>
      </g>
      <g stroke="#fff8db" fill="none" strokeLinecap="round">
        <path d="M87 61L159 64M87 66L159 69M366 64L475 61M366 69L475 66" strokeWidth="2.6" />
        {[89, 102, 115, 128, 141, 154, 368, 381, 394, 407, 420, 433, 446, 459, 472].map((x) => (
          <path key={x} d={`M${x} 59v12`} strokeWidth="4" />
        ))}
      </g>
      {[32, 527].map((x, i) => (
        <g key={x} transform={`translate(${x} 63)`}>
          <path
            d="M-20-19Q-38-31-23-44Q-22-58-6-56Q7-65 18-50Q36-48 30-30Q37-14 17-11Q1-4-20-19"
            fill={i ? '#d4722a' : '#d9786e'}
          />
          <path
            d="M-25-25Q-36-40-21-46Q-18-61-4-55Q11-64 18-49Q35-47 27-32Q13-36 11-26Q-1-36-9-22Z"
            fill={i ? '#f7b537' : '#ffbfc0'}
          />
          <path d="M-4 0L-2-26L-19-40L-1-31L1-48L4-26L19-38L4-20L6 0Z" fill="#795138" />
          <path
            d="M-14-49h.1M-22-37h.1M-16-29h.1M8-50h.1M11-38h.1M21-28h.1M-4-44h.1M21-43h.1"
            stroke={i ? '#ffde79' : '#fff4db'}
            strokeWidth="5.6"
            strokeLinecap="round"
          />
        </g>
      ))}
      <path
        d="M0 44Q14 39 23 55Q36 45 42 59Q54 44 64 56Q81 51 84 60Q107 60 113 76H0ZM437 76Q448 62 464 66Q471 54 484 60Q490 39 509 53Q520 45 530 55Q542 40 560 43V76Z"
        fill="#296b4a"
      />
      <path
        d="M0 64Q14 49 30 65Q45 57 53 69Q66 57 76 72L101 76H0ZM459 76Q471 63 491 69Q503 51 517 64Q526 57 537 63Q547 54 560 57V76Z"
        fill="#73a83e"
      />
      <path
        d="M10 59h.1M23 67h.1M36 58h.1M51 64h.1M64 60h.1M72 69h.1M489 65h.1M508 58h.1M522 66h.1M541 57h.1M552 65h.1"
        stroke="#ffe482"
        strokeWidth="4.3"
        strokeLinecap="round"
      />
      <path
        className="orchard-birds"
        d="M269 13q6-1 10 5 1-6 10-7-7 3-10 11-4-7-10-9m22 13q5-1 8 3 2-5 8-5-5 2-8 8-3-4-8-6"
        fill="#366958"
      />
    </svg>
  )
}

// Only a click navigates. A stationary mouse must not hide keyboard navigation.
type Preview = { month: number; monday?: string }
function useSeasonPreview() {
  const [pointer, point] = useState<Preview>()
  const [keyboard, focus] = useState<Preview>()
  const lastMouse = useRef<{ x: number; y: number } | null>(null)
  const active = pointer ?? keyboard
  function clear() {
    point(undefined)
    focus(undefined)
  }
  function bind(target: Preview) {
    return {
      onPointerMove(event: PointerEvent<HTMLButtonElement>) {
        // Scrolling a focused row into view can send pointerenter, and even a
        // synthetic move at the old coordinates. Neither is mouse navigation.
        if (event.pointerType !== 'mouse') return
        const { clientX: x, clientY: y } = event
        if (keyboard && lastMouse.current?.x === x && lastMouse.current.y === y) return
        lastMouse.current = { x, y }
        if (pointer?.month !== target.month || pointer.monday !== target.monday) point(target)
      },
      onPointerLeave(event: PointerEvent<HTMLButtonElement>) {
        if (event.clientX !== lastMouse.current?.x || event.clientY !== lastMouse.current.y) {
          lastMouse.current = null
        }
        point(undefined)
      },
      onFocus(event: FocusEvent<HTMLButtonElement>) {
        if (event.currentTarget.matches(':focus-visible')) {
          point(undefined)
          focus(target)
        }
      },
      onBlur: () => focus(undefined),
      onClickCapture: clear,
    }
  }
  function matches(start: string) {
    return active?.monday ? active.monday === start : active?.month === monthOf(start)
  }
  return { active, bind, clear, matches }
}

// The widths of four- and five-week groups, gaps and padding depend on
// layout. Aim at the rendered mark without changing the height of a bar.
function OrchardBee({ destination }: { destination: string | number }) {
  const marker = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const bee = marker.current
    const sky = bee?.parentElement
    const chart = sky?.parentElement?.querySelector('.season-chart')
    if (!bee || !sky || !chart) return
    const target =
      chart.querySelector('i[data-match]') ??
      chart.querySelector('button[data-match]') ??
      chart.querySelector('i[data-selected]')
    if (!target) return
    const aim = (fly: boolean) => {
      const box = target.getBoundingClientRect()
      if (!box.width) return
      const x = box.left + box.width / 2 - sky.getBoundingClientRect().left
      const last = parseFloat(bee.style.getPropertyValue('--landing'))
      if (Math.abs(last - x) > 0.5) {
        if (fly) bee.toggleAttribute('data-west', last > x)
        bee.toggleAttribute('data-flying', fly)
      }
      bee.style.setProperty('--landing', x + 'px')
    }
    aim(true)
    const observer = new ResizeObserver(() => aim(false))
    observer.observe(sky)
    observer.observe(target)
    return () => observer.disconnect()
  }, [destination])
  return (
    <span ref={marker} className="orchard-bee" aria-hidden>
      <svg key={destination} viewBox="0 0 52 42" fill="none" focusable="false" strokeLinecap="round">
        <g transform="rotate(-12 26 23)">
          <path d="M17 25L9 22l6 7" fill="#4a332a" />
          <g className="bee-wings" stroke="#548477" strokeWidth="1.25">
            <path d="M29 22C13 13 22-4 30 5Q37 12 29 22" fill="#bfe7ef" />
            <path d="M29 22C16 26 3 12 12 7Q23 3 29 22Z" fill="#f3ffff" />
            <path d="M15 12Q18 12 21 16" stroke="#94d5e0" />
          </g>
          <ellipse cx="25" cy="27" rx="13" ry="9" fill="#ffc334" stroke="#482d24" strokeWidth="1.6" />
          <path d="M18 20Q13 27 18 34L22 36Q18 27 23 18M27 18Q22 27 26 36L31 35Q27 27 32 19" fill="#523729" />
          <path d="M35 21q-4-10-7-8m10 7q2-9 6-7" stroke="#472c20" strokeWidth="1.8" />
          <circle cx="37" cy="25" r="8" fill="#482e25" />
          <circle cx="40" cy="23" r="1.6" fill="white" />
          <path d="M35 27h2" stroke="#fc9177" strokeWidth="2" />
        </g>
      </svg>
    </span>
  )
}

// Both views use the original Monday, even for a week clipped by coverage.
function byMonday<T>(rows: T[], monday: (row: T) => string) {
  const grouped = new Map<number, T[]>()
  for (const row of rows) {
    const key = monthOf(monday(row))
    if (!grouped.has(key)) grouped.set(key, [])
    grouped.get(key)!.push(row)
  }
  return grouped
}

const weekForm = new Intl.PluralRules('ru')
function numberOfWeeks(count: number) {
  const form = weekForm.select(count)
  return count + ' ' + (form === 'one' ? 'неделя' : form === 'few' ? 'недели' : 'недель')
}

function monthReading(weeks: Week[]) {
  if (!weeks.length) return 'Вне расчёта'
  const measured = weeks.filter((w) => w.level !== 'insufficient')
  if (!measured.length) return 'Без оценки'
  const hits = measured.filter(signal).length
  const missing = weeks.length - measured.length
  return missing
    ? hits + ' с сигналом · ' + missing + ' без оценки'
    : 'С сигналом — ' + numberOfWeeks(hits)
}

function SeasonChart({
  weeks,
  coverage,
  date,
  jump,
  preview,
}: {
  preview: ReturnType<typeof useSeasonPreview>
  weeks: Week[]
  coverage?: Interval
  date: string
  jump: (date: string) => void
}) {
  const chart = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = chart.current
    if (!node || !window.IntersectionObserver) return
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      node.dataset.arrived = 'true'
      observer.disconnect()
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  if (!weeks.length) return null
  const byMonth = byMonday(weeks, (w) => w.start)
  const included = weeks.filter((w) => withinSeason(w, coverage))
  const outside = weeks.length - included.length
  const hits = included.filter(signal).length
  const missing = included.filter((w) => w.level === 'insufficient').length
  const none = included.length - hits - missing
  const inPeriod = !coverage || covers(coverage, date)
  const selected = inPeriod && included.find((w) => covers(w, date))
  const marker = preview.active?.monday ?? preview.active?.month ?? (selected && selected.start)
  const activeWeek = typeof marker === 'string' ? included.find((w) => w.start === marker) : undefined
  const part = activeWeek && withinSeason(activeWeek, coverage)
  const activeMonth =
    typeof marker === 'number' ? byMonth.get(marker)?.filter((w) => withinSeason(w, coverage)) : undefined
  return (
    <div className="season-overview" role="group" aria-label="Обзор по понедельникам">
      <div ref={chart} className="season-panel">
        <div className="orchard-scene">
          <Orchard />
          {marker && <OrchardBee destination={marker} />}
        </div>
        <div className="season-chart">
          {[...byMonth].map(([month, group]) => {
            const visible = group.filter((w) => withinSeason(w, coverage))
            const target =
              firstSignal(visible) ?? visible.find((w) => w.level === 'insufficient') ?? visible[0]
            const go = (target && withinSeason(target, coverage)?.start) ?? group[0].start
            const current = inPeriod && group.some((w) => covers(w, date))
            const summary =
              '. Недель с сигналом — ' +
              visible.filter(signal).length +
              ', без оценки — ' +
              visible.filter((w) => w.level === 'insufficient').length +
              (visible.length < group.length ? ', вне расчёта — ' + (group.length - visible.length) : '') +
              '. Перейти к ' +
              pretty(go)
            return (
              <button
                type="button"
                key={month}
                {...preview.bind({ month })}
                data-match={preview.active?.month === month || undefined}
                aria-label={abbreviations[month - 1] + summary}
                aria-description={months[month - 1] + ' 2027'}
                title={months[month - 1] + summary}
                aria-current={current ? 'true' : undefined}
                onClick={() => jump(go)}
              >
                <span className="season-marks" aria-hidden>
                  {group.map((w) => {
                    const mark = withinSeason(w, coverage) ? w.level : 'outside'
                    const measured = mark !== 'outside' && signal(w) && w.valid > 0
                    return (
                      <i
                        key={w.start}
                        data-match={preview.active?.monday === w.start || undefined}
                        data-mark={mark}
                        style={measured ? { height: (w.hits / w.valid) * 100 + '%' } : undefined}
                        data-selected={w === selected || undefined}
                      />
                    )
                  })}
                </span>
                {abbreviations[month - 1]}
              </button>
            )
          })}
        </div>
        <div className="season-readout">
          <CalendarDays size={17} aria-hidden />
          {activeWeek && part ? (
            <>
              <strong>{periodLabel(part).replace(/(\d) /g, '$1 ')}</strong>
              <span data-signal={signal(activeWeek) || undefined}>
                {activeWeek.level === 'insufficient'
                  ? 'Без оценки'
                  : signal(activeWeek)
                    ? activeWeek.hits + ' из ' + activeWeek.valid + ' сезонов'
                    : 'Без сигнала'}
              </span>
            </>
          ) : typeof marker === 'number' && activeMonth ? (
            <>
              <strong>{months[marker - 1]}</strong>
              <span>{monthReading(activeMonth)}</span>
            </>
          ) : (
            <strong>Выберите месяц на графике</strong>
          )}
        </div>
      </div>
      <div className="season-total">Всего недель — {weeks.length}</div>
      <div className="season-key">
        <span>
          <b>
            <i data-mark="frequent" />
            {hits}
          </b>{' '}
          с сигналом
        </span>
        <span>
          <b>
            <i data-mark="none" />
            {none}
          </b>{' '}
          без сигнала
        </span>
        <span>
          <b>
            <i data-mark="insufficient" />
            {missing}
          </b>{' '}
          без оценки
        </span>
        {outside > 0 && (
          <span>
            <b>
              <i data-mark="outside" />
              {outside}
            </b>{' '}
            вне расчёта
          </span>
        )}
      </div>
    </div>
  )
}

export function SeasonOverview({
  forecast,
  date,
  showChart,
  compare,
  jump,
}: {
  forecast: Forecast
  date: string
  showChart: boolean
  compare: boolean
  jump: (date: string, details: boolean) => void
}) {
  const preview = useSeasonPreview()
  const [frequentOnly, setFrequentOnly] = useState(false)
  const historical = forecast.mode === 'historical'
  const support = historical ? forecast.coverage : undefined
  const top = firstSignal(forecast.weeks)
  const firstDay = top && withinSeason(top, support)?.start
  const listedWeeks = forecast.weeks.flatMap((w) => {
    const part = withinSeason(w, support)
    return part && (signal(w) || w.level === 'insufficient') ? [{ w, part }] : []
  })
  const frequentCount = listedWeeks.filter(({ w }) => w.level === 'frequent').length
  const canFilter = historical && frequentCount > 0 && frequentCount < listedWeeks.length
  const shown = canFilter && frequentOnly ? listedWeeks.filter(({ w }) => w.level === 'frequent') : listedWeeks
  function weekLink({ w, part }: (typeof listedWeeks)[number]) {
    return (
      <button
        key={w.start}
        {...preview.bind({ month: monthOf(w.start), monday: w.start })}
        data-match={preview.matches(w.start) || undefined}
        data-level={w.level}
        aria-pressed={covers(part, date)}
        onClick={() => jump(part.start, true)}
      >
        <span>{periodLabel(part)}</span>
        {historical && signal(w) && (
          <span className="week-leaves" aria-hidden>
            <SeasonLeaves week={w} historical />
          </span>
        )}
        <b>
          {w.level === 'insufficient'
            ? 'Без оценки'
            : w.hits + ' из ' + w.valid + (historical ? ' сезонов' : '')}
        </b>
        <ChevronRight size={15} aria-hidden />
      </button>
    )
  }

  return (
    <>
      {showChart && (
        <SeasonChart
          preview={preview}
          weeks={forecast.weeks}
          coverage={support}
          date={date}
          jump={(date) => jump(date, false)}
        />
      )}
      {showChart && forecast.weeks.length > 0 && (
        <p className="season-note">
          Чем выше оранжевый столбик, тем чаще возникали условия для болезни в прошлые сезоны.{' '}
          Нажмите на месяц, чтобы открыть календарь.
        </p>
      )}
      {historical && forecast.crop_id === 'strawberry' && (
        <p className="season-note">Учитывайте сигнал только во время цветения земляники.</p>
      )}
      {top && firstDay ? (
        <>
          {compare && (
            <button className="next" onClick={() => jump(firstDay, true)}>
              {top.level === 'frequent'
                ? 'Первая неделя с частым сигналом'
                : historical && top.level === 'recurring'
                  ? 'Первый повторяющийся сигнал'
                  : 'Первая неделя с сигналом'}{' '}
              · {pretty(firstDay)} <ArrowRight size={16} />
            </button>
          )}
          {canFilter && (
            <label className="frequent-filter">
              <input
                type="checkbox"
                checked={frequentOnly}
                onChange={(e) => {
                  preview.clear()
                  setFrequentOnly(e.target.checked)
                }}
              />
              Только частые сигналы
              <b>{numberOfWeeks(frequentCount)}</b>
            </label>
          )}
          {historical ? (
            <div className="links monthly-weeks">
              {[...byMonday(shown, ({ w }) => w.start)].map(([month, rows]) => (
                <div key={month} className="week-group" data-for-month={month}>
                  <h4>
                    <MonthStamp month={month} inPlan />
                    {months[month - 1]}
                  </h4>
                  {rows.map(weekLink)}
                </div>
              ))}
            </div>
          ) : (
            <div className="links">{shown.map(weekLink)}</div>
          )}
        </>
      ) : (
        <p className="empty-season" tabIndex={-1}>
          {seasonWithoutSignals(forecast)}
        </p>
      )}
    </>
  )
}
