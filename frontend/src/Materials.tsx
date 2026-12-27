import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowUpRight, BookOpen, ChevronDown, MapPin, ShieldCheck } from 'lucide-react'
import { api, calendarFields, errorCode, type Calendar, type Forecast } from './api'
import { impression, track, type Material } from './analytics'
import type { Availability, CalendarLayer, Issue, IssueDetails, Product, ReviewedAdvice } from './catalog'
import {
  abbreviations,
  covers,
  dayOf,
  monthOf,
  months,
  monthSlice,
  periodLabel,
  rowsFor,
  signal,
  withinSeason,
  type Interval,
} from './dates'
import { useExposure } from './visibility'
import { Busy, Failure, useExpandedPanel } from './shared'

const why: Record<Availability['reason'], string> = {
  available: '',
  not_reviewed: 'Проверенных рекомендаций по обработке пока нет.',
  version_mismatch: 'Для этого расчёта нет подходящих рекомендаций.',
  no_signal: 'В эту неделю сигнала нет.',
  insufficient_data: 'Недостаточно данных для совета по погоде.',
  unavailable: 'Рекомендации сейчас недоступны.',
}
const byName = new Intl.Collator('ru')
const safeURL = (raw: string) => {
  try {
    const url = new URL(raw)
    return url.protocol === 'https:' ? url : null
  } catch {
    return null
  }
}

function Sources({ items }: { items: string[] }) {
  if (!items.length) return null
  return (
    <div className="source-list">
      <strong>Источники</strong>
      {[...new Set(items)].map((s) => {
        const url = safeURL(s)
        return url ? (
          <a key={s} href={url.href} target="_blank" rel="noopener noreferrer">
            {url.hostname}
            <ArrowUpRight size={14} />
          </a>
        ) : (
          <span key={s}>{s}</span>
        )
      })}
    </div>
  )
}

function ProductRow({ item, scope, listSeen }: { item: Product; scope: Material; listSeen: () => void }) {
  const [open, expand] = useState(false)
  const fields = { ...scope, product_id: item.product_id }
  const seen = () => {
    listSeen()
    impression('product_item_view', fields)
  }
  const ref = useExposure<HTMLButtonElement>(JSON.stringify(fields), seen)
  const instruction = safeURL(item.instruction_url)
  const source = safeURL(item.source)
  return (
    <div className="product">
      <button
        className="disclosure"
        ref={ref}
        aria-expanded={open}
        onClick={() => {
          if (!open) {
            seen()
            track('product_open', fields)
          }
          expand(!open)
        }}
      >
        {item.title} <ChevronDown size={16} />
      </button>
      {open && (
        <div className="product-copy">
          <strong>{item.form}</strong>
          <p>{item.composition}</p>
          <ul>
            {item.restrictions.split(' · ').map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
          <small>Проверено {item.checked_at.split('-').reverse().join('.')}</small>
          {source && (
            <a href={source.href} target="_blank" rel="noopener noreferrer">
              Запись в реестре <ArrowUpRight size={14} />
            </a>
          )}
          {instruction && (
            <a
              href={instruction.href}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => track('instruction_click', fields)}
            >
              Инструкция <ArrowUpRight size={14} />
            </a>
          )}
        </div>
      )}
    </div>
  )
}

function Products({ products, scope }: { products: Product[]; scope: Material }) {
  const [open, setOpen] = useState(false)
  const groups = new Map<string, Product[]>()
  for (const p of products) {
    if (!groups.has(p.composition)) groups.set(p.composition, [])
    groups.get(p.composition)!.push(p)
  }
  const listSeen = () => impression('product_list_view', scope)
  return (
    <div className="products">
      <button className="disclosure" aria-expanded={open} onClick={() => setOpen(!open)}>
        Проверенные препараты для ЛПХ
        <ChevronDown size={17} />
      </button>
      {open &&
        [...groups].map(([composition, items]) => (
          <div key={composition}>
            <div className="composition">{composition}</div>
            {items
              .sort((a, b) => byName.compare(a.title, b.title))
              .map((p) => (
                <ProductRow key={p.product_id} item={p} scope={scope} listSeen={listSeen} />
              ))}
          </div>
        ))}
    </div>
  )
}

function AdviceContent({ item, scope }: { item: ReviewedAdvice; scope: Material }) {
  const article = { ...scope, advice_id: item.advice_id }
  return (
    <div className="material-copy">
      {item.checks.length > 0 && (
        <>
          <h4>Что проверить</h4>
          <ul>
            {item.checks.map((text, i) => (
              <li key={i}>{text}</li>
            ))}
          </ul>
        </>
      )}
      {item.actions.length > 0 && (
        <>
          <h4>Что можно сделать без препаратов</h4>
          <ul>
            {item.actions.map((text, i) => (
              <li key={i}>{text}</li>
            ))}
          </ul>
        </>
      )}
      {!!item.active_substances.length && (
        <>
          <h4>Действующие вещества</h4>
          <p>{item.active_substances.join(', ')}</p>
        </>
      )}
      {item.products.length > 0 && <Products products={item.products} scope={article} />}
      {item.note && <p className="pending-material">{item.note}</p>}
      <Sources items={item.sources} />
    </div>
  )
}

// Only illustrate the actual dates of a reference interval. No inferred days
// for approximate periods, no controls or extra dates in the accessible text.
function ObservationCalendar({ period }: { period: CalendarLayer }) {
  const first = monthOf(period.start)
  const count = monthOf(period.end) - first + 1
  if (period.precision !== 'дни' || count < 1 || count > 2) return null
  return (
    <div className="watch-calendar" aria-hidden>
      {Array.from({ length: count }, (_, n) => {
        const month = first + n
        return (
          <div className="watch-page" key={month}>
            <span className="watch-month">{months[month - 1]}</span>
            <div className="watch-week watch-weekdays">
              {['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((d) => (
                <span key={d}>{d}</span>
              ))}
            </div>
            {rowsFor(month).map((week, index) => (
              <div className="watch-week" key={index}>
                {week.map((date, column) => (
                  <span key={column} data-in-range={covers(period, date) || undefined}>
                    {date && dayOf(date)}
                  </span>
                ))}
              </div>
            ))}
          </div>
        )
      })}
    </div>
  )
}

// This illustration follows the same regional dates as the month plan.
// It never uses the forecast week or adds precision to the visible text.
function ObservationMonths({ period }: { period: Interval }) {
  const start = monthOf(period.start)
  const end = monthOf(period.end)
  const first = Math.max(1, start - 1)
  const last = Math.min(12, end + 1)
  if (last - first > 3) return null
  return (
    <div className="observation-months" aria-hidden>
      {Array.from({ length: last - first + 1 }, (_, index) => {
        const month = first + index
        const active = month >= start && month <= end
        const slice = active && monthSlice(period, month)
        return (
          <span key={month} data-observe={active || undefined}>
            {abbreviations[month - 1]}
            <span style={slice ? { gridTemplateColumns: `repeat(${slice.length}, 1fr)` } : undefined}>
              {slice && <i style={{ gridColumn: `${slice.start} / ${slice.end + 1}` }} />}
            </span>
          </span>
        )
      })}
    </div>
  )
}

// Keep the scale regional. Only compare a week to a single period with
// explicit dates, and only when the entire covered part lies outside it.
function LocalTiming({
  forecast,
  start,
  period,
}: {
  forecast: Forecast
  start?: string
  period?: CalendarLayer
}) {
  const week = forecast.weeks.find((w) => w.start === start)
  const part = week && withinSeason(week, forecast.coverage)
  if (
    forecast.mode === 'historical' &&
    period?.precision === 'дни' &&
    period.issue_id === forecast.disease_id &&
    week &&
    signal(week) &&
    part &&
    (part.end < period.start || part.start > period.end)
  ) {
    return (
      <div className="local-timing">
        <div>
          <MapPin size={16} aria-hidden />
          <strong>{periodLabel(part)}</strong>
          <span>Ваш район</span>
        </div>
        <p>
          Эта неделя {part.end < period.start ? 'раньше' : 'позже'} обычного срока для средней полосы.
          Сигнал был в {week.hits} из {week.valid} прошлых сезонов
          {week.valid < 5 && ' с данными'}.
        </p>
      </div>
    )
  }
  return (
    <p>
      Здесь указаны обычные сроки для средней полосы. В вашем районе подходящие условия могут возникнуть
      и в другие недели.
    </p>
  )
}

type Props = {
  calendar: Calendar
  issue: Issue
  availability: Availability
  forecast?: Forecast
  mark?: (week: string) => void
}
/** Загружаем справку и проверенный совет независимо. Не сохраняем ответы с препаратами. */
export function Materials({ calendar, issue, availability, forecast, mark }: Props) {
  const { issue_id } = issue
  const { week_start, can_open_issue, can_open_advice } = availability
  const infoLabel = availability.has_description ? 'О проблеме' : 'О сроках наблюдения'
  const fields = calendarFields(calendar)
  const scope: Material =
    forecast && week_start
      ? { ...fields, issue_id, forecast_id: forecast.forecast_id, context: 'historical', week_start }
      : { ...fields, issue_id, context: 'reference' }
  const [info, setInfo] = useState<IssueDetails>()
  const panel = useExpandedPanel(!!info)
  const infoButton = useRef<HTMLButtonElement>(null)
  const periods =
    info?.summary && !availability.has_description
      ? calendar.layers.filter(
          (row) => row.kind === 'observation' && row.year_offset === 0 && row.issue_id === issue_id,
        )
      : []
  const period = periods[0]
  const [advice, setAdvice] = useState<ReviewedAdvice>()
  const [pending, wait] = useState<'info' | 'advice'>()
  const [failed, fail] = useState<'info' | 'advice'>()
  const errorPanel = useExpandedPanel(!!failed)
  const current = useRef(true)
  useLayoutEffect(() => {
    current.current = true
    return () => {
      current.current = false
    }
  }, [])
  const seen = () => impression('advice_available_view', scope)
  const adviceButton = useExposure<HTMLButtonElement>(
    can_open_advice && !pending && !advice ? JSON.stringify(scope) : undefined,
    seen,
  )
  async function open(kind: 'info' | 'advice') {
    if (pending) return
    if (kind === 'info' && info) {
      setInfo(undefined)
      return
    }
    if (kind === 'advice' && advice) {
      setAdvice(undefined)
      return
    }
    fail(undefined)
    wait(kind)
    try {
      if (kind === 'info') {
        const data = await api.issue(calendar.calendar_id, issue_id)
        if (!current.current) return
        if (data.issue_id !== issue_id) throw new Error()
        setInfo(data)
        track(issue.type === 'disease' ? 'disease_open' : 'issue_open', scope)
      } else {
        seen()
        track('advice_click', scope)
        let item: ReviewedAdvice | undefined
        if (forecast && week_start) {
          const result = await api.advice(forecast.forecast_id, week_start)
          if (result.forecast_id !== forecast.forecast_id || result.week_start !== week_start)
            throw new Error()
          item = result
        } else {
          const data = await api.issue(calendar.calendar_id, issue_id, true)
          if (data.issue_id !== issue_id) throw new Error()
          item = data.advice ?? undefined
        }
        if (!current.current) return
        if (!item) throw new Error()
        if (item.status !== 'reviewed' || item.reason !== 'available') {
          setAdvice({ ...item, reason: item.reason === 'available' ? 'unavailable' : item.reason })
          return
        }
        if (!item.checks.length && !item.actions.length && !item.products.length) throw new Error()
        setAdvice(item)
        track('advice_open', { ...scope, advice_id: item.advice_id })
        if (week_start) mark?.(week_start)
      }
    } catch (e) {
      if (!current.current) return
      fail(kind)
      track('error_view', {
        ...fields,
        forecast_id: forecast?.forecast_id,
        stage: 'material',
        error_code: errorCode(e),
      })
    } finally {
      if (current.current) wait(undefined)
    }
  }
  return (
    <div className="material" ref={panel}>
      {can_open_issue && (
        <button
          className="disclosure"
          ref={infoButton}
          aria-label={infoLabel + ' · ' + issue.title}
          aria-expanded={!!info}
          aria-disabled={!!pending}
          onClick={() => open('info')}
        >
          <BookOpen size={17} />
          {infoLabel}
          {pending === 'info' ? <Busy /> : <ChevronDown size={16} />}
        </button>
      )}
      {info && (
        <div className="material-copy" data-timing={!!period || undefined}>
          {(forecast || !period || issue.title !== info.title) && <h4>{info.title}</h4>}
          {info.summary && <p>{info.summary}</p>}
          {period && (
            <div className="observation-visual" aria-hidden>
              {!forecast && <ObservationCalendar period={period} />}
              <ObservationMonths period={period} />
            </div>
          )}
          {forecast && !availability.has_description && (
            <LocalTiming
              forecast={forecast}
              start={week_start}
              period={periods.length === 1 ? period : undefined}
            />
          )}
          {!!info.symptoms?.length && (
            <>
              <strong>На что обратить внимание</strong>
              <ul>
                {info.symptoms.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            </>
          )}
          <Sources items={info.sources ?? []} />
          {!can_open_advice && !forecast && <p className="pending-material">{why[availability.reason]}</p>}
        </div>
      )}
      {can_open_advice && (
        <button
          ref={adviceButton}
          className="secondary prevent"
          aria-disabled={!!pending}
          aria-expanded={!!advice}
          onClick={() => open('advice')}
        >
          {pending === 'advice' ? <Busy /> : <ShieldCheck size={18} />}
          {advice ? 'Скрыть профилактику' : 'Показать профилактику'}
        </button>
      )}
      {!can_open_advice && forecast && !['no_signal', 'insufficient_data'].includes(availability.reason) && (
        <p className="pending-material">{why[availability.reason]}</p>
      )}
      {failed && (
        <div ref={errorPanel}>
          <Failure
            message="Не удалось загрузить материал."
            retry={() => {
              // The retry button disappears as soon as the request starts.
              const trigger = failed === 'info' ? infoButton : adviceButton
              trigger.current?.focus({ preventScroll: true })
              void open(failed)
            }}
          />
        </div>
      )}
      {advice &&
        (advice.reason === 'available' && advice.status === 'reviewed' ? (
          <>
            {week_start && (
              <p className="pending-material" role="status">
                Осмотр отмечен в календаре.
              </p>
            )}
            <AdviceContent item={advice} scope={scope} />
          </>
        ) : (
          <p className="pending-material" role="status">
            {why[advice.reason]}
          </p>
        ))}
    </div>
  )
}
