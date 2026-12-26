import { useState } from 'react'
import {
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Eye,
  Flower2,
  Leaf,
  ShoppingBasket,
  Sprout,
} from 'lucide-react'
import { type Calendar, calendarFields } from './api'
import { type CalendarLayer, type LayerKind } from './catalog'
import { track } from './analytics'
import { dayOf, monthOf, months, pretty, range } from './dates'
import type { Layers } from './session'
import { Materials } from './Materials'

export const groups = {
  planting: { label: 'Посев и посадка', short: 'Посадка', Icon: Sprout },
  development: { label: 'Стадии роста', short: 'Стадии роста', Icon: Flower2 },
  harvest: { label: 'Сбор урожая', short: 'Сбор', Icon: ShoppingBasket },
  care: { label: 'Уход', short: 'Уход', Icon: Leaf },
  observation: { label: 'За чем следить', short: 'Наблюдения', Icon: Eye },
}
export const groupOrder = Object.keys(groups) as LayerKind[]
const lowercase = (date: string) => months[monthOf(date) - 1].toLowerCase()
const genitive = (date: string) => pretty(date).split(' ')[1]

function periodText(row: CalendarLayer) {
  const { start, end, precision } = row
  if (precision === 'с указанной даты') return 'с ' + pretty(start)
  if (precision === 'дни') return range(start, end)
  const [a, b = a] = precision.split(' — ')
  function boundary(date: string, label: string) {
    if (label === 'месяц') return lowercase(date)
    if (label === 'декада') return Math.min(3, Math.ceil(dayOf(date) / 10)) + '-я декада ' + genitive(date)
    if (label.endsWith(' месяца')) return label.replace('месяца', genitive(date))
    return pretty(date)
  }
  const left = boundary(start, a)
  const right = boundary(end, b)
  return left === right ? left : left + ' – ' + right
}

type Jump = (date: string) => void

function variantLabel(row: CalendarLayer) {
  if (row.kind === 'harvest' && (row.variant === 'Летние' || row.variant === 'Осенние'))
    return row.variant + ' сорта'
  return row.variant
}

function SeasonOptions({ rows, jump }: { rows: CalendarLayer[]; jump: Jump }) {
  const direct = rows.find((e) => e.phase_id === 'direct')
  const seedlings = rows.find((e) => e.phase_id === 'seedlings')
  const planting = rows.filter((e) => e.phase_id === 'transplant')
  function option(row: CalendarLayer, label?: string) {
    return (
      <button type="button" onClick={() => jump(row.start)}>
        <span>
          {label && <small>{label}</small>}
          <strong>{periodText(row)}</strong>
          {row.condition && <small className="season-condition">{row.condition}</small>}
        </span>
        <ChevronRight size={17} />
      </button>
    )
  }
  // Only present mutually exclusive routes when the catalogue supplies both.
  if (rows.length === 3 && seedlings && direct && planting.length === 1) {
    return (
      <div className="season-routes">
        <div className="season-route" role="group" aria-label="Через рассаду">
          {option(seedlings, 'Посев на рассаду')}
          {option(planting[0], 'Высадка рассады')}
        </div>
        <span className="alternative">или</span>
        {option(direct, 'Сразу в грунт')}
      </div>
    )
  }
  if (rows.length === 3 && seedlings && planting.length === 2) {
    return (
      <div className="season-routes">
        {option(seedlings, seedlings.title)}
        <div className="season-route" role="group" aria-label="Варианты высадки рассады">
          {option(planting[0], planting[0].variant ?? planting[0].title)}
          <span className="alternative">или</span>
          {option(planting[1], planting[1].variant ?? planting[1].title)}
        </div>
      </div>
    )
  }
  const either = rows.length > 1 && rows.every((e) => e.kind === 'planting' && e.variant)
  return (
    <div className="season-options">
      {rows.map((row, i) => (
        <div key={i}>
          {!!i && either && <span className="alternative">или</span>}
          {option(
            row,
            variantLabel(row) || (rows.length > 1 && row.kind === 'planting' ? row.title : undefined),
          )}
        </div>
      ))}
    </div>
  )
}

export function SeasonDates({ calendar, jump }: { calendar: Calendar; jump: Jump }) {
  const earlier = calendar.layers.find((e) => e.year_offset === -1 && e.kind === 'planting')
  return (
    <section className="season-plan" aria-label="Основные сроки">
      <p>{calendar.applicability}</p>
      {earlier && (
        <p>
          Посадка к урожаю {calendar.year} года — {periodText(earlier)} {calendar.year - 1} года.
        </p>
      )}
      <div className="season-pairs">
        {(['planting', 'harvest'] as const).map((kind) => {
          const { Icon, label } = groups[kind]
          const rows = calendar.layers
            .filter((e) => e.year_offset === 0 && e.kind === kind)
            .sort((a, b) => a.start.localeCompare(b.start))
          return (
            <div key={kind} className={'season-item ' + kind} role="group" aria-label={label}>
              <div className="season-heading">
                <Icon size={20} />
                {label}
              </div>
              <SeasonOptions rows={rows} jump={jump} />
            </div>
          )
        })}
      </div>
    </section>
  )
}

function IssueMaterial({ calendar, id }: { calendar: Calendar; id: string }) {
  const issue = calendar.issues.find((i) => i.issue_id === id)
  const info = calendar.availability.find((i) => i.issue_id === id)
  return issue && info && (info.can_open_issue || info.can_open_advice) ? (
    <Materials key={calendar.calendar_id + id} calendar={calendar} issue={issue} availability={info} />
  ) : null
}
function PeriodRows({
  rows,
  selected,
  calendar,
}: {
  rows: CalendarLayer[]
  selected?: string
  calendar?: Calendar
}) {
  return (
    <ul className="period-list">
      {rows.map((l, i) => (
        <li key={i} data-selected={(selected && l.start <= selected && selected <= l.end) || undefined}>
          {l.kind === 'harvest' && l.title === groups.harvest.label ? (
            <>
              <strong>{variantLabel(l) ?? periodText(l)}</strong>
              {l.variant && <small>{periodText(l)}</small>}
              {l.condition && <small>{l.condition}</small>}
            </>
          ) : (
            <>
              <strong>{l.title}</strong>
              {l.variant && l.variant !== 'Через рассаду' && l.variant !== 'Прямой посев' && (
                <span> · {l.variant}</span>
              )}
              <small>
                {periodText(l)}
                {l.condition && <> · {l.condition}</>}
              </small>
            </>
          )}
          {calendar && l.issue_id && <IssueMaterial calendar={calendar} id={l.issue_id} />}
        </li>
      ))}
    </ul>
  )
}

function Care({ rows, calendar }: { rows: CalendarLayer[]; calendar: Calendar }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="care-info">
      <button
        className="disclosure"
        aria-expanded={open}
        onClick={() => {
          if (!open) track('care_open', calendarFields(calendar))
          setOpen(!open)
        }}
      >
        <Leaf size={17} />
        Уход и подкормки
        <ChevronDown size={16} />
      </button>
      {open && <PeriodRows rows={rows} />}
    </div>
  )
}

export function ReferencePlan({
  calendar,
  date,
  layers,
  dayOnly = false,
  dateInTitle = false,
  showMonth,
}: {
  calendar: Calendar
  date: string
  layers: Layers
  dayOnly?: boolean
  dateInTitle?: boolean
  showMonth?: () => void
}) {
  const month = monthOf(date)
  const rows = calendar.layers.filter(
    (l) =>
      l.year_offset === 0 &&
      (dayOnly ? l.start <= date && date <= l.end : monthOf(l.start) <= month && month <= monthOf(l.end)),
  )
  const active = rows.filter((l) => layers[l.kind])
  const withoutDates = calendar.issues.filter(
    (issue) => !calendar.layers.some((l) => l.issue_id === issue.issue_id),
  )
  return (
    <section className="card reference" key={dayOnly ? date : month} aria-label="Справочный календарь">
      <div className="plan-title">
        <h3>
          <CalendarDays size={20} />
          {dayOnly
            ? dateInTitle
              ? 'Что в этот день'
              : showMonth
                ? pretty(date)
                : pretty(date) + ' · в календаре'
            : months[month - 1] + ' · план на месяц'}
        </h3>
        {showMonth && (
          <button type="button" className="flat" onClick={showMonth}>
            Весь месяц
          </button>
        )}
      </div>
      {!active.length && (
        <p>
          {rows.length
            ? 'События скрыты. Включите нужные метки над календарём.'
            : 'На этот период в календаре нет событий.'}
        </p>
      )}
      {groupOrder.map((kind) => {
        const entries = active.filter((l) => l.kind === kind)
        if (!entries.length) return null
        if (kind === 'care') return <Care key={kind} calendar={calendar} rows={entries} />
        const { Icon, label } = groups[kind]
        return (
          <div key={kind} className={'reference-group reference-' + kind}>
            <h4>
              <Icon size={16} />
              {label}
            </h4>
            <PeriodRows calendar={calendar} rows={entries} selected={dayOnly ? undefined : date} />
          </div>
        )
      })}
      {!!withoutDates.length && !dayOnly && layers.observation && (
        <div className="reference-group">
          <h4>Без привязки к датам</h4>
          <ul className="period-list">
            {withoutDates.map((issue) => (
              <li key={issue.issue_id}>
                <strong>{issue.title}</strong>
                {issue.condition && <small>{issue.condition}</small>}
                <IssueMaterial calendar={calendar} id={issue.issue_id} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
