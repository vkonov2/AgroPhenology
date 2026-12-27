import { Fragment, useId, useLayoutEffect, useState, type DOMAttributes, type ReactNode } from 'react'
import { createPortal, flushSync } from 'react-dom'
import {
  CalendarDays,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Eye,
  Flower2,
  Leaf,
  ArrowUpRight,
  Printer,
  ShoppingBasket,
  Sprout,
} from 'lucide-react'
import { type Calendar, type Crop, type Forecast, calendarFields } from './api'
import { type CalendarLayer, type Issue, type LayerKind, type SubstanceEntry } from './catalog'
import { track } from './analytics'
import {
  covers,
  dayOf,
  levelText,
  monthOf,
  monthSlice,
  months,
  pretty,
  range,
  rowsFor,
  stamp,
  withinSeason,
} from './dates'
import type { Layers } from './session'
import { Materials } from './Materials'
import { MonthStamp } from './MonthStamp'
import { CareArt, FieldEdge, PhaseArt, PlantingArt, SeasonArt, WatchArt } from './SeasonArt'
import { useExpandedPanel } from './shared'
import './care.css'
import './substance-guide.css'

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

function extraVariant(row: CalendarLayer) {
  return row.variant === 'Через рассаду' || row.variant === 'Прямой посев' ? '' : variantLabel(row)
}

export function dayMarkerLabel(row: CalendarLayer) {
  return [row.title, extraVariant(row), row.condition].filter(Boolean).join(' · ')
}

function EarlierPlanting({ row, year }: { row: CalendarLayer; year: number }) {
  return (
    <p>
      Посадка к урожаю {year} года — {periodText(row)} {year - 1} года
      {row.condition && ', ' + row.condition}.
    </p>
  )
}

function PlantingChoice({ rows }: { rows: CalendarLayer[] }) {
  if (rows.length < 2) return null
  if (rows.some((row) => row.phase_id === 'direct') && rows.some((row) => row.phase_id === 'transplant'))
    return <p className="plan-choice">Выберите способ — через рассаду или сразу в грунт.</p>
  if (rows.filter((row) => row.phase_id === 'transplant').length > 1)
    return <p className="plan-choice">Выберите один из вариантов высадки.</p>
  return null
}

type WorkPreview = {
  pointAtWork: (row?: CalendarLayer) => void
  focusWork: (row?: CalendarLayer) => void
}
type PlanJump = { move: Jump; preview?: WorkPreview }

// The season summary and month plan preview the same catalogue object.
// Only activation changes the date. Each list chooses its own jump target.
function periodActions(row: CalendarLayer, jump: PlanJump): DOMAttributes<HTMLButtonElement> {
  const { pointAtWork, focusWork } = jump.preview ?? {}
  return {
    onPointerEnter(event) {
      if (event.pointerType === 'mouse') pointAtWork?.(row)
    },
    onPointerLeave: () => pointAtWork?.(),
    onFocus(event) {
      if (event.currentTarget.matches(':focus-visible')) focusWork?.(row)
    },
    onBlur: () => focusWork?.(),
    onClick() {
      pointAtWork?.()
      focusWork?.()
      jump.move(row.start)
    },
  }
}

function SeasonOptions({ rows, jump }: { rows: CalendarLayer[]; jump: PlanJump }) {
  const direct = rows.find((e) => e.phase_id === 'direct')
  const seedlings = rows.find((e) => e.phase_id === 'seedlings')
  const planting = rows.filter((e) => e.phase_id === 'transplant')
  function option(row: CalendarLayer, label?: string) {
    return (
      <button type="button" {...periodActions(row, jump)}>
        <span>
          {label && <small>{label}</small>}
          <strong>{periodCaption(row)}</strong>
          {row.condition && <small className="season-condition">{row.condition}</small>}
        </span>
        <ChevronRight size={17} />
      </button>
    )
  }
  // Only present mutually exclusive routes when the catalogue supplies both.
  if (seedlings && planting.length === 1 && rows.length === (direct ? 3 : 2)) {
    return (
      <div className="season-routes">
        <div className="season-route season-steps" role="group" aria-label="Через рассаду">
          {option(seedlings, seedlings.title)}
          <ArrowRight className="route-link" size={20} aria-hidden />
          {option(planting[0], planting[0].title)}
        </div>
        {direct && (
          <>
            <span className="alternative">или</span>
            {option(direct, 'Сразу в грунт')}
          </>
        )}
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

export function SeasonDates({ calendar, jump }: { calendar: Calendar; jump: PlanJump }) {
  const earlier = calendar.layers.find((e) => e.year_offset === -1 && e.kind === 'planting')
  return (
    <section className="season-plan" aria-label="Основные сроки">
      <p>{calendar.applicability}</p>
      {earlier && <EarlierPlanting row={earlier} year={calendar.year} />}
      <div className="season-pairs">
        {(['planting', 'harvest'] as const).map((kind) => {
          const { label } = groups[kind]
          const rows = calendar.layers
            .filter((e) => e.year_offset === 0 && e.kind === kind)
            .sort((a, b) => a.start.localeCompare(b.start))
          return (
            <div key={kind} className={'season-item ' + kind} role="group" aria-label={label}>
              <FieldEdge planting={kind === 'planting'} />
              <div className="season-heading">
                <SeasonArt compact planting={kind === 'planting'} crop={calendar.crop_id} />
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
// Keep ordinals like «3-я» intact on narrow cards without changing the source text.
function periodCaption(row: CalendarLayer) {
  const text = periodText(row)
  if (!text.includes('декада')) return text
  return text.split(/(\d-я)/).map((part, i) => (i % 2 ? <span className="ordinal" key={i}>{part}</span> : part))
}

function PeriodLabel({
  row: l,
  standalone = false,
  separateVariant = false,
}: {
  row: CalendarLayer
  standalone?: boolean
  separateVariant?: boolean
}) {
  const variant = extraVariant(l)
  const period = periodCaption(l)
  // The condition already states the period for these entries in the care calendar.
  const datedCare = l.kind === 'care' && /^(С середины июня|В конце июля|В октябре),/.test(l.condition ?? '')
  return (
    <>
      {!standalone && l.kind === 'harvest' && l.title === groups.harvest.label ? (
        <>
          <strong>{variantLabel(l) ?? period}</strong>
          {l.variant && <small>{period}</small>}
          {l.condition && <small>{l.condition}</small>}
        </>
      ) : l.kind === 'care' && l.title === groups.care.label && l.condition && !l.variant ? (
        <>
          <strong>{l.condition}</strong>
          {!datedCare && <small>{period}</small>}
        </>
      ) : (
        <>
          <strong>{l.title}</strong>
          {variant &&
            (separateVariant ? (
              <span className="planting-variant">{variant}</span>
            ) : (
              <span> · {variant}</span>
            ))}
          <small>
            {!datedCare && period}
            {!datedCare && l.condition && ' · '}
            {l.condition}
          </small>
        </>
      )}
    </>
  )
}

function CareHeading({ row }: { row: CalendarLayer }) {
  const kind = row.phase_id === 'feeding' || row.phase_id === 'skip' ? row.phase_id : 'care'
  return (
    <span className="care-heading" data-kind={kind}>
      <span>
        <PeriodLabel row={row} />
      </span>
      <CareArt kind={kind} />
    </span>
  )
}

const observationTypes: Record<Issue['type'], string> = {
  pest: 'Вредитель',
  disease: 'Болезнь',
  disorder: 'Нарушение развития',
}

function PlanLabel({ row, calendar }: { row: CalendarLayer; calendar: Calendar }) {
  if (row.kind === 'development' || row.kind === 'planting') {
    const planting = row.kind === 'planting'
    const Illustration = planting ? PlantingArt : PhaseArt
    return (
      <span className={planting ? 'planting-caption' : 'phase-caption'}>
        <span>
          <PeriodLabel row={row} separateVariant={planting} />
        </span>
        <Illustration phase={row.phase_id ?? ''} crop={calendar.crop_id} />
      </span>
    )
  }
  if (row.kind === 'observation') {
    const issue = calendar.issues.find((item) => item.issue_id === row.issue_id)
    if (issue && observationTypes[issue.type])
      return <WatchHeading row={row} issue={issue} crop={calendar.crop_id} />
  }
  return <PeriodLabel row={row} />
}

function WatchHeading({ row, issue, crop }: { row: CalendarLayer; issue: Issue; crop: string }) {
  const variant = extraVariant(row)
  return (
    <span className="watch-heading">
      <span className="watch-name">
        <span className="watch-type">{observationTypes[issue.type]}</span>
        <strong>{row.title}</strong>
        {variant && <span> · {variant}</span>}
      </span>
      <WatchArt issue={issue} crop={crop} />
      <small className="watch-period">{periodCaption(row)}</small>
      {row.condition && <small className="watch-condition">{row.condition}</small>}
    </span>
  )
}

function CareDetail({ row, illustrated }: { row: CalendarLayer; illustrated: boolean }) {
  const nutrients = row.phase_id === 'skip' ? undefined : row.nutrients
  if (!row.guidance && !nutrients?.length) return null
  return (
    <div className="care-detail">
      {row.guidance && <p>{row.guidance}</p>}
      {!!nutrients?.length && (
        <dl>
          <dt>Элементы питания</dt>
          <dd>
            {illustrated
              ? nutrients.map((element, index) => (
                  <Fragment key={element}>
                    {index > 0 && <span className="sr">, </span>}
                    <span className="care-nutrient" data-element={element}>
                      {element}
                    </span>
                  </Fragment>
                ))
              : nutrients.join(', ')}
          </dd>
        </dl>
      )}
    </div>
  )
}

// Only the portion intersecting the displayed month. The full label above the
// strip keeps the original precision (month, decade, exact date, etc.).
export function MonthRange({ rows, month }: { rows: CalendarLayer[]; month: number }) {
  const slices = rows.map((row) => monthSlice(row, month))
  if (!slices.length) return null
  const { length, start, end } = slices[0]
  // Equal dates share a bar. CSS Grid puts overlapping periods on separate
  // tracks, keeping real gaps and never implying a continuous span.
  const bars = new Set(slices.map(({ start, end }) => `${start} / ${end + 1}`))
  return (
    <span
      className="month-range"
      data-days={length}
      data-span={bars.size === 1 ? (start === end ? start : start + '–' + end) : undefined}
      aria-hidden
    >
      <span style={{ gridTemplateColumns: `repeat(${length}, 1fr)` }}>
        {[...bars].map((gridColumn) => (
          <span key={gridColumn} style={{ gridColumn }} />
        ))}
      </span>
    </span>
  )
}

function PeriodRows({
  rows,
  month,
  selected,
  calendar,
  sharedIssue,
  jump,
}: {
  rows: CalendarLayer[]
  month?: number
  selected?: string
  calendar?: Calendar
  sharedIssue?: string
  jump?: PlanJump
}) {
  // Closing the care panel or switching months may unmount a focused button
  // before the browser dispatches blur or pointerleave.
  const { pointAtWork, focusWork } = jump?.preview ?? {}
  useLayoutEffect(() => () => {
    pointAtWork?.()
    focusWork?.()
  }, [pointAtWork, focusWork])
  return (
    <ul className="period-list">
      {rows.map((l, i) => {
        // Print uses the original plain labels and a comma-separated nutrient list.
        const illustrated = !!month && l.kind === 'care' && !!(l.guidance || l.nutrients?.length)
        const label = illustrated ? (
          <CareHeading row={l} />
        ) : calendar ? (
          <PlanLabel row={l} calendar={calendar} />
        ) : (
          <PeriodLabel row={l} />
        )
        return (
          <li
            key={i}
            data-selected={(selected && covers(l, selected)) || undefined}
            data-panel-entry={calendar && l.kind === 'observation' ? '' : undefined}
          >
            {jump ? (
              <button
                className="period-jump"
                type="button"
                {...periodActions(l, jump)}
                aria-description="Показать срок в календаре"
              >
                <span>
                  {label}
                  {month && <MonthRange month={month} rows={[l]} />}
                </span>
                <ArrowUpRight size={17} />
              </button>
            ) : (
              label
            )}
            {l.kind === 'care' && <CareDetail row={l} illustrated={illustrated} />}
            {calendar && l.issue_id && l.issue_id !== sharedIssue && (
              <IssueMaterial calendar={calendar} id={l.issue_id} />
            )}
          </li>
        )
      })}
    </ul>
  )
}

function GrowthStages({
  calendar,
  date,
  showWork,
  children,
}: {
  calendar: Calendar
  date: string
  showWork: ShowWork
  children: ReactNode
}) {
  const [open, expand] = useState(false)
  const panel = useExpandedPanel(open)
  const id = useId()
  // Keep the catalogue's original date precision and gaps between stages.
  const stages = calendar.layers
    .filter((l) => l.year_offset === 0 && l.kind === 'development')
    .sort((a, b) => a.start.localeCompare(b.start))
  return (
    <div className="reference-group reference-development" ref={panel}>
      <div className="phase-header">
        <h4>{groups.development.label}</h4>
        {stages.length > 1 && (
          <button type="button" aria-expanded={open} aria-controls={id} onClick={() => expand(!open)}>
            {open ? 'Свернуть' : 'Все стадии'}
            <ChevronDown size={16} />
          </button>
        )}
      </div>
      <div id={id}>
        {open ? (
          <ol className="phase-sequence" aria-label="Стадии роста за сезон">
            {stages.map((row) => (
              <li key={row.start + row.phase_id}>
                <button
                  type="button"
                  aria-current={covers(row, date) ? 'step' : undefined}
                  aria-description="Показать начало периода в календаре"
                  onClick={() => {
                    // This is a seasonal jump, not the clipped part of a month bar.
                    expand(false)
                    showWork(row.start)
                  }}
                >
                  <PhaseArt phase={row.phase_id ?? ''} crop={calendar.crop_id} />
                  <span>
                    <PeriodLabel row={row} />
                  </span>
                  <ArrowUpRight size={17} />
                </button>
              </li>
            ))}
          </ol>
        ) : (
          children
        )}
      </div>
    </div>
  )
}

function Care({
  month,
  rows,
  calendar,
  selected,
  jump,
}: {
  month: number
  rows: CalendarLayer[]
  calendar: Calendar
  selected?: string
  jump?: PlanJump
}) {
  const [open, setOpen] = useState(false)
  const section = useExpandedPanel(open)
  const detailed = rows.some((row) => row.guidance || row.nutrients?.length)
  const relative = rows.some((row) => row.condition?.startsWith('Через '))
  return (
    <div className="care-info" ref={section}>
      <button
        type="button"
        className="disclosure"
        aria-expanded={open}
        onClick={() => {
          if (!open) track('care_open', calendarFields(calendar))
          setOpen(!open)
        }}
      >
        <svg
          className="care-sketch"
          viewBox="0 0 64 64"
          aria-hidden
          focusable="false"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <ellipse cx="32" cy="55" rx="26" ry="3" fill="#795526" opacity=".14" />
          <g className="care-shoot">
            <path d="M13 54q1-18-10-18 1 11 10 11-2-12 11-16-1 13-9 13Z" fill="#448353" />
            <path d="M14 44q0-10 10-13L14 44M12 47Q11 36 3 36Z" fill="#a2c94b" />
          </g>
          <path className="care-drop" d="M14 26q-7 9 0 10 7-1 0-10" fill="#37aed3" />
          <g className="care-can">
            <path
              fill="none"
              stroke="#286577"
              strokeWidth="5"
              d="M46 28C68 12 62 47 49 43M27 29C15 5 43 2 43 21"
            />
            <path fill="none" stroke="#72babb" strokeWidth="2" d="M27 28C15 5 43 2 43 21" />
            <path fill="#438a9a" d="M32 44 14 23l4-3 15 13M25 25h27l-2 23q-10 6-24 0Z" />
            <path fill="#72bfbd" d="M26 26h17l-3 24q-7 1-13-2ZM15 23l3-3 9 11v4Z" />
            <path fill="#d2eee0" d="M29 27h3l-1 18h-2Z" />
            <ellipse cx="38" cy="25" rx="14" ry="4" fill="#204e62" stroke="#8acaca" strokeWidth="2" />
            <path fill="#e9a43c" stroke="#945323" strokeWidth="1.5" d="M10 19q10-5 10 3L10 28Z" />
            <path fill="#ffda78" d="M10 20q4-3 8-1l-8 5Z" />
          </g>
        </svg>
        Уход и подкормки
        <ChevronDown size={16} />
      </button>
      {open && (
        <>
          {(relative || !detailed) && (
            <p className="plan-choice">
              {relative
                ? 'Месяц указан для ориентира. Отсчитайте срок от даты высадки на вашем участке.'
                : 'Сроки примерные. Ориентируйтесь на состояние растений.'}
            </p>
          )}
          <PeriodRows month={month} rows={rows} jump={jump} selected={detailed ? selected : undefined} />
        </>
      )}
    </div>
  )
}

function SubstanceGuide({ entries, issues }: { entries: SubstanceEntry[]; issues: Calendar['issues'] }) {
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState('')
  const panel = useExpandedPanel(open, filter)
  const id = useId()
  // Only an explicit link in the guide makes an entry eligible for a problem filter.
  const linked = issues.filter((issue) => entries.some((item) => item.issue_ids.includes(issue.issue_id)))
  const items = entries
    .filter((entry) => !filter || entry.issue_ids.includes(filter))
    .sort((a, b) => a.name.localeCompare(b.name, 'ru'))
  return (
    <div className="substance-guide" ref={panel}>
      <button
        className="disclosure"
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <svg className="guide-book" viewBox="0 0 64 64" aria-hidden focusable="false" strokeLinejoin="round">
          <path fill="#23664d" d="M2 14h60v39H39q-7 7-14 0H2Z" />
          <path fill="#78a94d" d="M2 14h30v40L2 52Z" />
          <path
            fill="#fff5ce"
            stroke="#bd894c"
            strokeWidth="2"
            d="M32 17Q21 9 6 10v37q14-2 26 5 12-7 26-5V10q-15-1-26 7Z"
          />
          <path
            d="M32 17v35M12 33h12M12 39h9M39 26h13M39 32h10M39 38h13"
            stroke="#bd894c"
            strokeWidth="2.4"
          />
          <path fill="#568043" d="M24 28Q10 30 11 16q13 0 13 12" />
          <path
            className="guide-page"
            fill="#fffcdf"
            stroke="#c19354"
            strokeWidth="1.6"
            d="M32 17Q44 7 55 9v35q-12-3-23 8Z"
          />
          <path fill="#db643a" d="M44 11l7-1v12l-4-3-3 4Z" />
        </svg>
        Действующие вещества
        <ChevronDown size={16} />
      </button>
      <div id={id} className="substance-guide-body" hidden={!open}>
        {open && (
          <>
            <p>
              Справочник на весь сезон. По этому списку нельзя выбирать срок обработки или смешивать
              средства. Сверьте культуру и проблему с инструкцией к препарату.
            </p>
            {linked.length > 0 && (
              <>
                <p>Названия без явной связи с проблемой видны только в общем списке.</p>
                <div className="substance-filters" role="group" aria-label="Выберите проблему">
                  {[{ issue_id: '', title: 'Все' }, ...linked].map(({ issue_id, title }) => (
                    <button
                      key={issue_id}
                      type="button"
                      aria-pressed={filter === issue_id}
                      onClick={() => setFilter(issue_id)}
                    >
                      {title}
                    </button>
                  ))}
                </div>
              </>
            )}
            <div className="substance-results" aria-live="polite" aria-atomic="true">
              {(['substance', 'organism'] as const).map((kind) => {
                const names = items.filter((item) => item.kind === kind)
                if (!names.length) return null
                return (
                  <div key={kind}>
                    <h4>{kind === 'organism' ? 'Микроорганизмы' : 'Вещества'}</h4>
                    {kind === 'organism' && <p>Указаны виды без уточнения штаммов.</p>}
                    <ul>
                      {names.map(({ name }) => (
                        <li key={name}>{name}</li>
                      ))}
                    </ul>
                  </div>
                )
              })}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function rowsForMonth(calendar: Calendar, month: number) {
  return calendar.layers.filter(
    (l) => l.year_offset === 0 && monthOf(l.start) <= month && month <= monthOf(l.end),
  )
}
function undatedIssues(calendar: Calendar) {
  return calendar.issues.filter((issue) => !calendar.layers.some((l) => l.issue_id === issue.issue_id))
}

// Printed markers use the same shapes as the on-screen grid. SVG keeps
// them legible in grayscale, even with browser background graphics off.
function PaperMark({ kind }: { kind: LayerKind }) {
  const shape = {
    planting: <circle cx="6" cy="6" r="4.5" />,
    development: <path d="M6 0.6 11.4 6 6 11.4 .6 6Z" />,
    harvest: <rect x="1.5" y="1.5" width="9" height="9" />,
    care: <path d="M6 .5 11.6 10.5H.4Z" />,
    observation: <circle cx="6" cy="6" r="4.5" stroke="currentColor" strokeWidth="1.8" fill="none" />,
  }
  return (
    <svg aria-hidden className={'paper-mark ' + kind} viewBox="0 0 12 12" fill="currentColor">
      {shape[kind]}
    </svg>
  )
}

// Print the selected month only. Build it synchronously for the native print
// dialog so that hidden headings, activities and dates never duplicate the UI.
export function MonthSheet({
  calendar,
  crop,
  month,
  layers,
  forecast,
}: {
  calendar: Calendar
  crop: Crop
  month: number
  layers: Layers
  forecast?: Forecast
}) {
  const [printing, setPrinting] = useState(false)
  useLayoutEffect(() => {
    const show = () => flushSync(() => setPrinting(true))
    const hide = () => setPrinting(false)
    window.addEventListener('beforeprint', show)
    window.addEventListener('afterprint', hide)
    return () => {
      window.removeEventListener('beforeprint', show)
      window.removeEventListener('afterprint', hide)
    }
  }, [])
  if (!printing) return null
  const rows = rowsForMonth(calendar, month)
  const active = rows.filter((l) => layers[l.kind])
  const undated = layers.observation ? undatedIssues(calendar) : []
  const earlier = calendar.layers.find((l) => l.year_offset === -1 && l.kind === 'planting')
  const weather = layers.risk && forecast?.mode === 'historical' ? forecast : undefined
  const monthWeeks = rowsFor(month)
  const withSignals = weather?.weeks.some((week) => {
    const part = withinSeason(week, weather.coverage)
    return part && monthOf(part.start) <= month && month <= monthOf(part.end)
  })
  return createPortal(
    <article className="paper-month">
      <div className="paper-brand">
        <Sprout size={19} /> Цифровая дача
      </div>
      <h1>
        {crop.title}
        <span>
          {months[month - 1]} {calendar.year}
        </span>
      </h1>
      <p>{calendar.applicability}</p>
      {earlier && layers.planting && <EarlierPlanting row={earlier} year={calendar.year} />}
      <table>
        <thead>
          <tr>
            {['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((day) => (
              <th key={day}>{day}</th>
            ))}
            {withSignals && <th className="paper-signal">{crop.disease_title}</th>}
          </tr>
        </thead>
        <tbody>
          {monthWeeks.map((row, i) => {
            const first = row.find(Boolean)!
            const week = weather?.weeks.find((w) => covers(w, first))
            const part = week && withinSeason(week, weather?.coverage)
            const inMonth = part && row.some((day) => day && covers(part, day))
            return (
              <tr key={i}>
                {row.map((date, j) => (
                  <td key={j}>
                    {date && (
                      <>
                        {dayOf(date)}
                        {!!active.length && (
                          <span className="paper-day-marks">
                            {groupOrder
                              .filter((kind) => active.some((r) => r.kind === kind && covers(r, date)))
                              .map((kind) => (
                                <PaperMark key={kind} kind={kind} />
                              ))}
                          </span>
                        )}
                      </>
                    )}
                  </td>
                ))}
                {withSignals && (
                  <td className="paper-signal">
                    {week && part && inMonth ? (
                      <>
                        <strong>{levelText[week.level]}</strong>
                        {week.level === 'insufficient' ? (
                          <span>Сезонов с данными — {week.valid} из 5</span>
                        ) : (
                          <span>
                            {week.hits} из {week.valid} сезонов
                          </span>
                        )}
                        {part.start !== week.start || part.end !== week.end ? (
                          <span>Только {range(part.start, part.end)}</span>
                        ) : (
                          monthOf(part.start) !== monthOf(part.end) && (
                            <span>{range(part.start, part.end)}</span>
                          )
                        )}
                      </>
                    ) : (
                      'Вне периода расчёта'
                    )}
                  </td>
                )}
              </tr>
            )
          })}
        </tbody>
      </table>
      {forecast && !layers.risk && <p>Полосы риска скрыты.</p>}
      {weather && !withSignals && <p>{crop.disease_title}. Весь месяц вне периода расчёта.</p>}
      {withSignals && (
        <p>
          Сигнал за неделю показывает, как часто условия для болезни повторялись в прошлые сезоны. Сигнал не
          подтверждает болезнь.{' '}
          {crop.crop_id === 'strawberry' && 'Учитывайте его только во время цветения земляники.'}
        </p>
      )}
      {!active.length && (
        <p>{rows.length ? 'Метки этого месяца скрыты.' : 'На этот месяц в календаре нет событий.'}</p>
      )}
      {active.length > 0 && active.length < rows.length && <p>Показаны только выбранные метки.</p>}
      <div className="paper-groups">
        {groupOrder.map((kind) => {
          const entries = active.filter((l) => l.kind === kind)
          if (!entries.length) return null
          const { label } = groups[kind]
          return (
            <section key={kind}>
              <h2>
                <PaperMark kind={kind} />
                {label}
              </h2>
              {kind === 'planting' && <PlantingChoice rows={entries} />}
              <PeriodRows rows={entries} />
            </section>
          )
        })}
        {!!undated.length && (
          <section>
            <h2>Без привязки к датам</h2>
            {undated.map((issue) => (
              <p key={issue.issue_id}>
                {issue.title}
                {issue.condition && ' · ' + issue.condition}
              </p>
            ))}
          </section>
        )}
      </div>
      <section className="paper-notes">
        <h2>Мои заметки</h2>
        <div />
        <div />
        <div />
        <div />
      </section>
    </article>,
    document.body,
  )
}

type ShowWork = (date: string, reveal?: LayerKind[]) => void

function WorkLink({
  calendar,
  date,
  layers,
  hidden,
  showWork,
  dayOnly,
}: {
  calendar: Calendar
  date: string
  layers: Layers
  hidden: CalendarLayer[]
  showWork: ShowWork
  dayOnly: boolean
}) {
  const rows = calendar.layers.filter((row) => row.year_offset === 0 && layers[row.kind])
  if (hidden.length || !rows.length) {
    return (
      <button
        className="flat work-link"
        onClick={() => showWork(date, hidden.length ? hidden.map((row) => row.kind) : groupOrder)}
      >
        {hidden.length
          ? dayOnly
            ? 'Показать метки этого дня'
            : 'Показать метки этого месяца'
          : 'Показать все метки работ'}
        <ChevronRight size={16} />
      </button>
    )
  }
  // Prefer upcoming work. In late autumn and winter, offer the latest
  // past period within this year without inventing a date in the next one.
  // When planting and related care start together, lead with planting, as in the day plan.
  const priority = (row: CalendarLayer) => groupOrder.indexOf(row.kind)
  const next = rows
    .filter((row) => row.start > date)
    .sort((a, b) => a.start.localeCompare(b.start) || priority(a) - priority(b))[0]
  const target = next ?? rows.sort((a, b) => b.end.localeCompare(a.end) || priority(a) - priority(b))[0]
  const { Icon } = groups[target.kind]
  return (
    <button className="work-link period-jump" onClick={() => showWork(next ? target.start : target.end)}>
      <Icon size={20} />
      <span>
        <small>{next ? 'Дальше по календарю' : 'Ранее в этом году'}</small>
        <PeriodLabel row={target} standalone />
      </span>
      <ChevronRight size={18} />
    </button>
  )
}

function BloomArt() {
  return (
    <svg viewBox="0 0 64 64" aria-hidden focusable="false" strokeLinecap="round">
      <path d="M32 59Q37 44 31 25" stroke="#387451" strokeWidth="3" fill="none" />
      <path d="M33 59Q8 62 4 38Q28 37 33 59" fill="#579342" />
      <path d="M4 38Q28 37 33 59Z" fill="#a2c94b" />
      <path d="M34 53Q33 34 60 33Q55 52 34 53" fill="#33794d" />
      <path d="M34 53Q33 34 60 33Z" fill="#76b157" />
      <g className="plan-bloom">
        {[0, 72, 144, 216, 288].map((angle) => (
          <path
            key={angle}
            d="M31 24Q11 2 31 2Q51 2 31 24"
            transform={`rotate(${angle} 31 23)`}
            fill="#cca5ec"
            stroke="#8655ac"
            strokeWidth="1.5"
          />
        ))}
        <circle cx="31" cy="23" r="8" fill="#e69a29" />
        <circle cx="30" cy="22" r="6" fill="#ffd867" />
        <path d="M27 21h1m4-2h1m-2 6h1" stroke="#fff9cd" strokeWidth="2" />
      </g>
    </svg>
  )
}

export function ReferencePlan({
  calendar,
  date,
  layers,
  dayOnly = false,
  dateInTitle = false,
  sharedIssue,
  showMonth,
  showWork,
  previewWork,
}: {
  calendar: Calendar
  date: string
  layers: Layers
  dayOnly?: boolean
  dateInTitle?: boolean
  sharedIssue?: string
  showMonth?: () => void
  showWork?: ShowWork
  previewWork?: WorkPreview
}) {
  const month = monthOf(date)
  const rows = rowsForMonth(calendar, month).filter((l) => !dayOnly || covers(l, date))
  const active = rows.filter((l) => layers[l.kind])
  const withoutDates = undatedIssues(calendar)
  // A separately approved reference recommendation remains available even without a weekly signal.
  const skipIssue = calendar.availability.some((a) => a.issue_id === sharedIssue && a.can_open_advice)
    ? undefined
    : sharedIssue
  const jump =
    !dayOnly && showWork
      ? {
          move: (start: string) => showWork(monthOf(start) < month ? stamp(month) : start),
          preview: previewWork,
        }
      : undefined
  return (
    <section className="card reference" key={dayOnly ? date : month} aria-label="Справочный календарь">
      <div className="plan-title">
        <h3 tabIndex={-1} aria-description={showMonth ? 'Escape — вернуться к дате' : undefined}>
          {dayOnly ? <CalendarDays size={20} /> : <MonthStamp month={month} inPlan />}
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
      {!active.length && showWork && (
        <WorkLink
          calendar={calendar}
          date={date}
          layers={layers}
          hidden={rows}
          dayOnly={dayOnly}
          showWork={showWork}
        />
      )}
      {groupOrder.map((kind) => {
        const entries = active.filter((l) => l.kind === kind)
        if (!entries.length) return null
        if (kind === 'care')
          return (
            <Care
              month={month}
              key={kind}
              calendar={calendar}
              rows={entries}
              jump={jump}
              selected={dayOnly ? undefined : date}
            />
          )
        const periods = (
          <PeriodRows
            month={month}
            calendar={calendar}
            sharedIssue={skipIssue}
            jump={jump}
            rows={entries}
            selected={dayOnly ? undefined : date}
          />
        )
        if (kind === 'development' && showWork)
          return (
            <GrowthStages key={kind} calendar={calendar} date={date} showWork={showWork}>
              {periods}
            </GrowthStages>
          )
        const { label } = groups[kind]
        return (
          <div key={kind} className={'reference-group reference-' + kind}>
            {kind === 'harvest' ? (
              <div className="harvest-scene">
                <h4>{label}</h4>
                <FieldEdge planting={false} />
                <SeasonArt compact planting={false} crop={calendar.crop_id} />
              </div>
            ) : kind === 'planting' ? (
              <>
                <h4>{label}</h4>
                <PlantingChoice rows={entries} />
              </>
            ) : kind === 'observation' ? (
              <h4 className="watch-title">{label}</h4>
            ) : (
              <h4>
                <span className="plan-art" aria-hidden>
                  <BloomArt />
                </span>
                {label}
              </h4>
            )}
            {periods}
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
                {issue.issue_id !== skipIssue && <IssueMaterial calendar={calendar} id={issue.issue_id} />}
              </li>
            ))}
          </ul>
        </div>
      )}
      {calendar.mode === 'historical' && !!calendar.substance_guide?.length && (
        <SubstanceGuide key={calendar.crop_id} entries={calendar.substance_guide} issues={calendar.issues} />
      )}
      {!dayOnly && calendar.mode === 'historical' && typeof window.print === 'function' && (
        <button type="button" className="flat print-plan" onClick={() => window.print()}>
          <Printer size={17} />
          Распечатать месяц
        </button>
      )}
    </section>
  )
}
