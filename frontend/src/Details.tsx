import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowUpRight,
  BookOpen,
  ChartColumn,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleDashed,
  CircleHelp,
  Eye,
  Leaf,
  MapPin,
  Minus,
  Pencil,
  Search,
  Shield,
  ShieldCheck,
  ShoppingBasket,
  Smile,
  Sprout,
  Target,
  TriangleAlert,
} from 'lucide-react'
import {
  api,
  readChoice,
  reason,
  newRequestId,
  calendarFields,
  errorCode,
  type Calendar,
  ApiError,
  type Week,
  type Forecast,
  type Disease,
  type Advice,
  type Crop,
  type Choice,
  type Period,
} from './api'
import {
  covers,
  levelText,
  periodLabel,
  pretty,
  range,
  seasonCount,
  shift,
  signal,
  withinSeason,
  type Interval,
} from './dates'
import { Busy, Dialog, Failure, canAnimate, openDialogFrom } from './shared'
import type { Layers } from './session'
import { track, impression, visitKey, type InterestContext } from './analytics'
import { AnswerPlant, InspectionPlant } from './SeasonArt'
import { Materials } from './Materials'
import type { Availability } from './catalog'
import { useExposure } from './visibility'
import './signal-guide.css'

function Sources({ links }: { links: string[] }) {
  return links.length ? (
    <div className="sources">
      Источники{' '}
      {links
        .filter((s) => s.startsWith('https://'))
        .map((href) => (
          <a key={href} href={href} target="_blank" rel="noopener noreferrer">
            {new URL(href).hostname}
            <ArrowUpRight size={14} />
          </a>
        ))}
    </div>
  ) : null
}
function DiseaseInfo({ f, calendar, week }: { f: Forecast; calendar: Calendar; week?: Week }) {
  const [d, put] = useState<Disease>()
  const [open, show] = useState(false)
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  async function lookup(retry = false) {
    if (busy) return
    if (open && !retry) {
      show(false)
      return
    }
    show(true)
    const opened = () =>
      track(
        'disease_open',
        week
          ? {
              ...calendarFields(calendar),
              issue_id: f.disease_id,
              context: 'historical',
              forecast_id: f.forecast_id,
              week_start: week.start,
            }
          : { ...calendarFields(calendar), issue_id: f.disease_id, context: 'reference' },
      )
    if (d) opened()
    if (d) return
    wait(true)
    fail('')
    try {
      put(await api.disease(f.disease_id))
      opened()
    } catch (e) {
      fail(reason(e))
      track('error_view', {
        ...calendarFields(calendar),
        forecast_id: f.forecast_id,
        stage: 'material',
        error_code: errorCode(e),
      })
    } finally {
      wait(false)
    }
  }
  return (
    <div className="disease">
      <button
        className="disclosure"
        onClick={() => lookup()}
        aria-expanded={open}
        aria-busy={busy}
        aria-disabled={busy}
      >
        <BookOpen size={19} />О болезни{busy ? <Busy /> : <ChevronDown size={18} />}
      </button>
      {open && error && <Failure message={error} retry={() => lookup(true)} />}
      {open &&
        d &&
        (d.status === 'pending' ? (
          <p>Описание на проверке.</p>
        ) : (
          <div className="reveal">
            <h4>{d.title}</h4>
            <p>{d.summary}</p>
            {d.media.map((item) => (
              <figure key={item.src}>
                <img src={item.src} alt={item.alt} width="360" height="200" />
                <figcaption>
                  {item.credit} · {item.license}
                </figcaption>
              </figure>
            ))}
            <strong>На что обратить внимание</strong>
            <ul>
              {d.symptoms.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
            <Sources links={d.sources} />
          </div>
        ))}
    </div>
  )
}
function Observation({ advice, week }: { advice: Advice; week: Week }) {
  if (advice.status === 'pending') return <p>Проверенные сведения пока не добавлены</p>
  return (
    <div data-observation={week.start} tabIndex={-1} className="observation reveal">
      <h4>
        <Eye size={20} />
        Осмотр растений
      </h4>
      <p>
        <strong>{range(week.start, week.end)}.</strong> В эти даты условия повторялись в прошлые сезоны.
        Обратите внимание на изменения листьев и плодов.
      </p>
      {advice.actions.map((a) => (
        <p key={a}>{a}</p>
      ))}
      {!!advice.events.length && (
        <div className="added">
          <Check size={16} />
          Осмотр добавлен на {pretty(advice.events[0].start)}
        </div>
      )}
      <h4>Действующие вещества</h4>
      <p>{advice.active_substances.join(', ') || 'Проверенные сведения пока не добавлены'}</p>
      <Sources links={advice.sources} />
    </div>
  )
}
// One answer belongs to the visit. Closing the sheet, changing crop or
// crossing the desktop breakpoint must not create a second pending write.
export function useVisitInterest() {
  const [choice, confirm] = useState<Choice>()
  const [conflict, setConflict] = useState(false)
  const [pending, setPending] = useState<Choice>()
  const [error, fail] = useState('')
  const [attempt, set] = useState<Choice>()
  const current = useRef<symbol | null>(null)
  const revision = useRef(0)
  const version = useRef(0)
  const owner = useRef(visitKey())
  const operation = useRef<{ id: string; expected: number; context: InterestContext; value: Choice } | null>(
    null,
  )
  function onRecalculation() {
    const before = revision.current
    const pending = !!current.current
    return (response: Response) => {
      // A receipt written locally after the calculation started wins over
      // the older response, even if the write has already finished.
      if (pending || before !== revision.current) return
      const fresh = readChoice(response)
      if (fresh && fresh.version > version.current) reset(fresh.choice, fresh.version)
    }
  }
  const reset = useCallback((value?: Choice, initialVersion = 0) => {
    owner.current = visitKey()
    version.current = initialVersion
    operation.current = null
    revision.current++
    current.current = null
    setPending(undefined)
    fail('')
    set(undefined)
    setConflict(false)
    confirm(value)
  }, [])
  function onCalendar(calendar: Calendar, renewed = false) {
    // Another tab may already have replaced the cookie. In that case the
    // server does not flag this request as a renewal and versions restart.
    const receipt = calendar.receipt
    if (
      renewed ||
      owner.current !== visitKey() ||
      (!current.current && receipt && receipt.version > version.current)
    )
      reset(receipt?.choice, receipt?.version)
  }
  async function respond(context: InterestContext, value: Choice, retry = false) {
    if (current.current) return
    const token = (current.current = Symbol())
    revision.current++
    set(value)
    setPending(value)
    fail('')
    setConflict(false)
    if (!retry || !operation.current) {
      operation.current = { id: newRequestId(), expected: version.current, context, value }
      impression('interest_view', context)
      track('interest_click', { ...context, answer_request_id: operation.current.id })
    }
    const op = operation.current
    try {
      const receipt = await api.answer(op.context, op.value, op.id, op.expected)
      if (current.current !== token) return
      if (!receipt.saved) throw new Error()
      version.current = receipt.version
      confirm(receipt.choice)
      setConflict(receipt.choice !== op.value)
    } catch (e) {
      if (current.current !== token) return
      track('error_view', {
        flow_id: context.flow_id,
        calendar_id: context.calendar_id,
        crop_id: context.crop_id,
        forecast_id: 'forecast_id' in context ? context.forecast_id : undefined,
        stage: 'interest',
        error_code: errorCode(e),
      })
      if (e instanceof ApiError && e.status === 409) {
        try {
          const fresh = await api.receipt()
          if (current.current === token) {
            reset(fresh.choice, fresh.version)
            setConflict(!!fresh.choice && fresh.choice !== op.value)
          }
          return
        } catch {
          /* Повтор не меняет ключ ответа. */
        }
      }
      fail(reason(e))
    } finally {
      if (current.current === token) {
        current.current = null
        setPending(undefined)
      }
    }
  }
  return {
    choice,
    conflict,
    pending,
    error,
    attempt,
    respond,
    reset,
    onCalendar,
    onRecalculation,
    failedContext: operation.current?.context,
  }
}
export type VisitInterest = ReturnType<typeof useVisitInterest>
export function Interest({ context, state }: { context: InterestContext; state: VisitInterest }) {
  const [editing, edit] = useState(false)
  const { choice, pending, attempt } = state
  const same =
    state.failedContext?.calendar_id === context.calendar_id &&
    ('forecast_id' in state.failedContext ? state.failedContext.forecast_id : undefined) ===
      ('forecast_id' in context ? context.forecast_id : undefined)
  const error = same ? state.error : ''
  const showReceipt = choice && !editing && !pending && !error
  const questionRef = useExposure<HTMLDivElement>(
    showReceipt || pending ? undefined : JSON.stringify(context),
    () => impression('interest_view', context),
  )
  const busy = !!pending
  const card = useRef<HTMLElement>(null)
  // Only an action in this mounted card can request a focus change. A receipt
  // restored on reload, from another tab or after a resize must stay passive.
  const follow = useRef<'keyboard' | 'pointer' | null>(null)
  useLayoutEffect(() => {
    const region = card.current
    if (!follow.current || !region) return
    if (busy) {
      // Disabling the submitter can leave focus on the document. Watch for
      // intervening navigation, including scrolling without focusing a control.
      const cancel = () => {
        follow.current = null
      }
      const controller = new AbortController()
      for (const type of ['focusin', 'pointerdown', 'touchmove', 'wheel', 'keydown']) {
        window.addEventListener(type, cancel, { capture: true, passive: true, signal: controller.signal })
      }
      return () => controller.abort()
    }
    // Firefox can lose the keyboard indication when the previous button
    // was disabled during a save. Other engines use their native heuristics.
    const options = { preventScroll: true, focusVisible: follow.current === 'keyboard' }
    follow.current = null
    if (document.querySelector('dialog[open]')) return
    const target = region.querySelector<HTMLButtonElement>(
      error ? '.failure button' : showReceipt ? '.edit-interest' : '[data-choice="' + choice + '"]',
    )
    if (!target) return
    const receipt = target.closest<HTMLElement>('.interest-answer')
    if (receipt && !state.conflict && canAnimate()) {
      // Remove the trigger on completion or cancellation so resuming motion
      // cannot play an old confirmation again.
      receipt.dataset.bloom = ''
      const motions = receipt
        .getAnimations({ subtree: true })
        .filter((a) => a instanceof CSSAnimation && a.animationName.startsWith('answer-'))
      void Promise.allSettled(motions.map((a) => a.finished)).then(() => delete receipt.dataset.bloom)
    }
    target.focus(options)
    const outcome = target.closest('.failure') ?? region
    const room = (window.visualViewport?.height ?? innerHeight) - 24
    const reveal = outcome.clientHeight < room ? outcome : target
    reveal.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  }, [busy, choice, error, showReceipt, state.conflict])
  function respond(value: Choice, retry = false) {
    edit(false)
    void state.respond(context, value, retry)
  }
  return (
    <section
      ref={card}
      className="interest card"
      aria-live="polite"
      onClickCapture={(event) => {
        if (!busy && (event.target as Element).closest('button'))
          follow.current = event.detail === 0 ? 'keyboard' : 'pointer'
      }}
    >
      {showReceipt ? (
        <div className="interest-answer">
          <h3>
            <Check size={23} aria-hidden />
            Ответ сохранён
          </h3>
          <AnswerPlant open />
          <p>{choice === 'interested' ? 'Хочу попробовать в сезоне' : 'Пока нет'}</p>
          {state.conflict && <p>Показан более новый ответ из другой вкладки. Его можно изменить.</p>}
          <button className="flat edit-interest" onClick={() => edit(true)}>
            <Pencil size={14} aria-hidden />
            Изменить ответ
          </button>
        </div>
      ) : (
        <>
          <div ref={questionRef} className="interest-question">
            <h3>
              Хотите попробовать сервис в сезоне 2027 года?
              <AnswerPlant />
            </h3>
            <div className="interest-buttons">
              <button
                data-choice="interested"
                disabled={busy}
                onClick={() => respond('interested')}
                className="secondary"
              >
                {busy && attempt === 'interested' ? <Busy /> : <Leaf size={17} />}Хочу попробовать в сезоне
              </button>
              <button data-choice="later" disabled={busy} className="flat" onClick={() => respond('later')}>
                {busy && attempt === 'later' && <Busy />}
                <span>Пока нет</span>
              </button>
            </div>
          </div>
          {error && attempt && <Failure message={error} retry={() => respond(attempt, true)} />}
        </>
      )}
    </section>
  )
}

// Use the server's level even when only three or four seasons are available.
// Historical frequency can guide an inspection, never prescribe a treatment.
const inspectionGuide: Record<
  Exclude<Week['level'], 'insufficient'>,
  { Icon: typeof Smile; title?: string; cadence?: string; check: ReactNode }
> = {
  none: {
    Icon: Smile,
    title: 'Ухаживайте как обычно',
    check: (
      <>
        <b>При поливе</b> осматривайте листья. В этом сезоне условия могут измениться.
      </>
    ),
  },
  rare: {
    Icon: Search,
    title: 'Осмотр при обычном обходе',
    check: (
      <>
        Загляните <b>под листья</b> и проверьте молодые побеги.
      </>
    ),
  },
  recurring: {
    Icon: Target,
    cadence: 'каждые 3–5 дней',
    check: 'Проверяйте, не появились ли пятна на листьях.',
  },
  frequent: {
    Icon: Shield,
    cadence: 'каждый день',
    check: 'Начните обход с этой культуры. Отмечайте новые пятна на листьях.',
  },
}

function InspectionSky() {
  return (
    <svg className="inspection-sky" viewBox="0 0 145 80" aria-hidden focusable="false" fill="none">
      <g className="inspection-light">
        <circle cx="51" cy="31" r="26" fill="#ffdb74" opacity=".14" />
        <circle cx="51" cy="31" r="20" fill="#ffe680" opacity=".2" />
        <circle className="inspection-sun" cx="51" cy="31" r="15" fill="#ffda71" />
        <path className="inspection-moon" d="M56 17A15 15 0 1 0 65 37Q46 38 56 17Z" fill="#fff3bc" />
        <path
          className="inspection-moon"
          d="M66 12v8m-4-4h8M82 21v5m-2.5-2.5h5M30 7v5m-2.5-2.5h5"
          stroke="#fffde2"
          strokeWidth="1.8"
        />
      </g>
      <path
        className="inspection-cloud"
        d="M9 33q6-4 13-3c3-10 15-12 20-2q14-2 17 5Z"
        fill="#fffbe0"
        opacity=".7"
      />
      <path
        className="inspection-sun"
        d="M7 10q5-1 7 3 2-4 7-3M25 18q3-1 5 2 2-3 5-2"
        stroke="#fef8d5"
        strokeWidth="1.6"
      />
      <path d="M0 65Q38 28 81 44T145 32V80H0Z" fill="#abcf76" />
      <path d="M0 54Q31 44 73 59Q109 39 145 48V80H0Z" fill="#79ac52" />
      <g strokeLinejoin="round">
        <path d="M29 55V44L36 38 43 44V55" fill="#ffefb9" />
        <path d="M26 45L36 36 46 45" stroke="#ba5436" strokeWidth="3" />
        <path d="M33 53V46H38V53" fill="#614831" />
        <path d="M48 54L55 32 62 54M59 56L64 40 70 56" fill="#245e4b" />
        <path d="M48 54L55 32 54 54M59 56L64 40 63 56" fill="#4a8f54" />
      </g>
      <path d="M0 59Q69 43 138 80H0Z" fill="#497f45" />
      <path d="M0 80Q49 50 145 61V80Z" fill="#2c6548" />
      <path d="M36 80Q66 62 104 61M59 80Q82 65 108 62M81 80Q94 69 114 64" stroke="#8eb155" strokeWidth="3" />
    </svg>
  )
}

function InspectionHint({
  w,
  period,
  calendar,
  forecast,
  layers,
}: {
  w: Week
  period: Interval
  calendar: Calendar
  forecast: Forecast
  layers: Layers
}) {
  const flowering = forecast.crop_id === 'strawberry'
  if (w.level === 'insufficient')
    return <p className="explain">Для этой недели мало данных. Риск остаётся неизвестным.</p>
  const guide = inspectionGuide[w.level]
  const positive = signal(w)
  // Calendar phases give context only. A partial week must not borrow a phase
  // or an observation period from dates outside the actual weather coverage.
  const overlaps = (row: Interval) => row.start <= period.end && row.end >= period.start
  const rows = calendar.layers.filter((row) => row.year_offset === 0)
  const phases = rows.filter((row) => row.kind === 'development' && overlaps(row))
  const typical = rows.filter((row) => row.kind === 'observation' && row.issue_id === forecast.disease_id)
  const outside = layers.observation && typical.length > 0 && !typical.some(overlaps)
  // An archive signal can precede planting or follow the final harvest.
  // Only condition the advice, keeping the historical evidence visible.
  const seasonal = ['potato', 'tomato', 'onion', 'cucumber'].includes(calendar.crop_id)
  const planting = rows.filter((r) => r.kind === 'planting' && r.phase_id !== 'seedlings')
  const harvest = rows.filter((r) => r.kind === 'harvest')
  const before = seasonal && planting.length > 0 && planting.every((r) => period.start < r.start)
  const after = seasonal && harvest.length > 0 && harvest.every((r) => period.end > r.end)
  // A conditional inspection must never read as an unconditional schedule.
  const { cadence } = guide
  let title = guide.title
  let action = guide.check
  if (before) title = 'Если растения уже на грядке'
  if (after) title = 'Если урожай ещё не собран'
  if (flowering && positive) {
    title = 'Если в эту неделю земляника цветёт'
    action = (
      <>
        Осмотрите <b>цветки</b>.
      </>
    )
  } else if (flowering) {
    action = (
      <>
        Оценка относится <b>только к периоду цветения</b> земляники. В этом сезоне условия могут измениться.
      </>
    )
  }
  if (title && cadence) {
    action = (
      <>
        Осматривайте {flowering ? 'цветки' : 'листья'} <b className="cadence">{cadence}</b>.
        {!flowering && ' Отмечайте новые пятна.'}
      </>
    )
  }
  return (
    <>
      <div className="inspection-hint">
        <div className="inspection-heading">
          <h3 key={title ?? cadence}>
            {title ?? (
              <>
                Осмотр <b>{cadence}</b>
              </>
            )}
          </h3>
          <span className="inspection-emblem" aria-hidden>
            <InspectionSky />
            <InspectionPlant crop={forecast.crop_id} />
          </span>
        </div>
        <p className="inspection-action" key={w.level}>
          <guide.Icon size={18} aria-hidden />
          <span>{action}</span>
        </p>
        {!flowering && positive && layers.development && phases.length > 0 && (
          <p className="inspection-phase">
            <Leaf size={15} aria-hidden />
            <span>По календарю — {phases.map((row) => row.title.toLowerCase()).join(', ')}.</span>
          </p>
        )}
      </div>
      {positive && (
        <p className="explain">
          {outside && 'В вашем районе такая погода бывает и вне обычных сроков наблюдения. '}
          Сигнал не подтверждает болезнь.
        </p>
      )}
    </>
  )
}

const seasons = [2022, 2023, 2024, 2025, 2026]

function SeasonSprig({ w }: { w: Week }) {
  // Follow the same seasonal order as the calendar. No risk marks below the data threshold.
  return (
    <svg
      className="season-sprig"
      viewBox="0 0 136 42"
      aria-hidden
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M2 32Q65 42 129 28" />
      {seasons.map((year, i) => {
        const absent = w.missing_years.includes(year)
        const hit = !absent && signal(w) && w.hit_years.includes(year)
        const state = absent ? 'missing' : hit ? 'hit' : 'clear'
        return (
          <g key={year} transform={`translate(${6 + i * 25} ${[33, 35, 36, 35, 32][i]})`}>
            <g key={state} className="season-leaf" data-state={state} style={{ animationDelay: i * 50 + 'ms' }}>
              <path className="blade" d="M3-4C-1-18 10-24 24-27C23-11 17-1 3-4Z" />
              {hit && <path fill="#fff" opacity=".32" stroke="none" d="M3-4C-1-18 10-24 24-27Q10-15 3-4Z" />}
              {absent ? (
                <path d="M6-15l6 7m-2-11 6 7m-1-10 4 5" />
              ) : (
                <path d="M0 0Q7-12 19-21M8-11l1-6m2 3 6-1" />
              )}
            </g>
          </g>
        )
      })}
    </svg>
  )
}

function WeekSummary({ w, overview, children }: { w: Week; overview: ReactNode; children: ReactNode }) {
  const missing = w.level === 'insufficient'
  const available = `${w.valid}\u00a0из\u00a0${seasons.length}`
  return (
    <>
      <div className="week-evidence" data-level={w.level}>
        <div className="frequency">
          <div className={'level ' + w.level}>
            {missing ? <CircleDashed aria-hidden /> : signal(w) && <TriangleAlert aria-hidden />}
            {levelText[w.level]}
          </div>
          {overview}
        </div>
        <h3 className={missing ? 'missing' : 'count'}>
          {missing ? (
            <span>Сезонов с данными — {available}. Для оценки нужны хотя бы три.</span>
          ) : w.hits ? (
            <>
              <span>Условия для болезни возникали</span>{' '}
              <strong key={w.hits + '/' + w.valid}>
                <small>в</small> {w.hits} <small>из</small> {w.valid}
              </strong>{' '}
              <span>прошлых сезонов</span>
            </>
          ) : (
            <span>Условий для болезни не было ни в одном из {w.valid} прошлых сезонов</span>
          )}
          <SeasonSprig w={w} />
        </h3>
        {!missing && w.valid < seasons.length && (
          <p className="missing">В расчёт вошли {available} сезонов.</p>
        )}
      </div>
      {children}
    </>
  )
}

function DemoSeasonHistory({ w }: { w: Week }) {
  const [explain, open] = useState(false)
  const list = (years: number[]) => new Intl.ListFormat('ru').format(years.map(String))
  const known = seasons.filter((y) => !w.missing_years.includes(y))
  const count =
    w.valid === 1 ? 'один сезон' : w.valid < 5 && w.valid > 1 ? w.valid + ' сезона' : w.valid + ' сезонов'
  return (
    <>
      <div className="frequency">
        <div className={'level ' + w.level}>
          {w.level === 'insufficient' ? <CircleDashed /> : w.level === 'none' ? <Minus /> : <TriangleAlert />}
          {levelText[w.level]}
        </div>
        <button
          className="flat read-signal"
          type="button"
          aria-haspopup="dialog"
          onClick={openDialogFrom(open)}
        >
          <CircleHelp size={16} />
          Как читать
        </button>
      </div>
      {explain && (
        <Dialog title="Как читать результат" onClose={() => open(false)}>
          <div className="signal-help">
            <h3>{range(w.start, w.end)}</h3>
            <p className="demo-text">Учебный пример. Использованы условные сигналы</p>
            <p className="signal-summary">
              {w.level === 'insufficient' ? 'Сезонов с данными — ' + w.valid + ' из 5' : seasonCount(w)}
            </p>
            <p>Для тех же дат в каждом из пяти прошлых сезонов учитываем один результат.</p>
            <ul>
              <li>
                <Check />
                Был сигнал
              </li>
              <li>
                <Minus />
                Сигнала не было
              </li>
              <li>
                <CircleDashed />
                Нет данных. Этот год пропускаем.
              </li>
            </ul>
            {known.length > 0 ? (
              <p>
                Учитываем {count} — {list(known)}.
              </p>
            ) : (
              <p>В эту неделю нет данных ни за один из пяти сезонов.</p>
            )}
            {w.level === 'insufficient' ? (
              <p>
                Для сравнения нужно как минимум три сезона с данными. Пропуск ничего не говорит о наличии
                болезни.
              </p>
            ) : (
              <p>
                Первое число показывает, в скольких сезонах был сигнал. Второе — сколько сезонов получилось
                проверить. По этим числам нельзя определить вероятность болезни на участке.
              </p>
            )}
            <button className="primary" onClick={() => open(false)}>
              Понятно
            </button>
          </div>
        </Dialog>
      )}
      {w.level === 'insufficient' ? (
        <p>Сезонов с данными — {w.valid} из 5. Нужно хотя бы три.</p>
      ) : (
        <h3 className="count">{seasonCount(w)}</h3>
      )}
      <div className="seasons">
        {seasons.map((y) => {
          const hit = w.hit_years.includes(y),
            missing = w.missing_years.includes(y)
          const Icon = hit ? Check : missing ? CircleDashed : Minus
          return (
            <span className={hit ? 'hit' : missing ? 'unknown' : ''} key={y}>
              <Icon size={17} />
              {y}
              <span className="sr">{hit ? ' был сигнал' : missing ? ' нет данных' : ' без сигнала'}</span>
            </span>
          )
        })}
      </div>
      {!!w.missing_years.length && (
        <p className="missing">
          Нет данных за {list(w.missing_years)} {w.missing_years.length === 1 ? 'год' : 'годы'}.
        </p>
      )}
      <p className="explain">
        {w.level === 'insufficient'
          ? 'Условия в пропущенных сезонах неизвестны.'
          : w.level === 'none'
            ? 'В проверенные годы сигнала не было. В этом сезоне условия могут измениться.'
            : 'В эти даты стоит внимательнее осмотреть растения. Сам сигнал не подтверждает болезнь.'}
      </p>
    </>
  )
}
type OpenWeek = (date: string, announcement: string) => void

export function WeekControls({
  forecast,
  week,
  weekday,
  open,
}: {
  forecast: Forecast
  week: Week
  weekday: number
  open: OpenWeek
}) {
  const index = forecast.weeks.indexOf(week)
  return (
    <div role="group" aria-label="Сменить неделю" className="week-controls">
      {[-1, 1].map((step) => {
        const other = forecast.weeks[index + step]
        const part = other && withinSeason(other, forecast.coverage)
        const Icon = step < 0 ? ChevronLeft : ChevronRight
        const title = step < 0 ? 'Предыдущая неделя' : 'Следующая неделя'
        return (
          <button
            type="button"
            className="icon"
            key={step}
            aria-label={title}
            aria-description={part && periodLabel(part)}
            title={part ? title + ' · ' + periodLabel(part) : title}
            aria-disabled={!part}
            onClick={() => {
              if (!part) return
              // Clamp only the displayed date. A round trip through a shortened
              // first or last week must return to the original weekday.
              const next = shift(other.start, weekday)
              const selected = next < part.start ? part.start : next > part.end ? part.end : next
              const level = signal(other) ? seasonCount(other) : levelText[other.level]
              open(selected, periodLabel(part) + '. ' + level)
            }}
          >
            <Icon size={19} />
          </button>
        )
      })}
    </div>
  )
}

type Props = {
  calendar: Calendar
  place?: string
  date: string
  crop: Crop
  activities: Period[]
  layers: Layers
  forecast?: Forecast
  week?: Week
  info?: Availability
  advice?: Advice
  loading: boolean
  error?: string
  mark: (week: string) => void
  controls?: ReactNode
  showSeason: () => void
  ask: () => void
}
export function Details({
  calendar,
  place,
  date,
  crop,
  activities,
  layers,
  forecast: f,
  week: w,
  info,
  advice,
  loading,
  error,
  ask,
  controls,
  showSeason,
  mark,
}: Props) {
  const panel = useRef<HTMLElement>(null)
  const journal = f?.mode === 'historical' && !!controls
  useLayoutEffect(() => {
    const card = panel.current
    const heading = card?.querySelector<HTMLElement>('.week-heading')
    const side = card?.closest('aside')
    if (!journal || !card || !side || !heading) return
    const size = () => {
      // Leave most of a short panel for its text, including at larger font sizes.
      const height = heading.offsetHeight
      card.toggleAttribute('data-pin-week', height * 3 <= side.clientHeight)
      card.style.setProperty('--week-clearance', height + 6 + 'px')
    }
    size()
    const observer = new ResizeObserver(size)
    observer.observe(heading, { box: 'border-box' })
    observer.observe(side)
    return () => {
      observer.disconnect()
      card.removeAttribute('data-pin-week')
      card.style.removeProperty('--week-clearance')
    }
  }, [journal])
  const offerRef = useExposure<HTMLButtonElement>(
    f && w && signal(w) && !advice && !error && !loading ? f.forecast_id + w.start : undefined,
    () => {
      if (f && w)
        impression('advice_available_view', {
          ...calendarFields(calendar),
          forecast_id: f.forecast_id,
          week_start: w.start,
          issue_id: f.disease_id,
          context: 'historical',
        })
    },
  )
  useLayoutEffect(() => {
    // Reset just the week panel. The month grid stays put even after a long description.
    const scroller = panel.current?.closest('aside, dialog.sheet')
    if (scroller) scroller.scrollTop = 0
  }, [date])
  const issue = info && calendar.issues.find((i) => i.issue_id === info.issue_id)
  const tasks = activities.filter((e) => covers(e, date))
  const support = f?.mode === 'historical' ? f.coverage : undefined
  const part = w && withinSeason(w, support)
  const outside = support && !covers(support, date)
  const partial = w && part && (w.start !== part.start || w.end !== part.end)
  // Keep the sprig and illustration mounted between weeks. Only the date,
  // changed values and individual leaves with a new state turn over.
  const summary = useRef<HTMLDivElement>(null)
  const lastWeek = useRef<{ id: string; start: string } | null>(null)
  const forecastId = f?.forecast_id
  const start = w?.start
  useLayoutEffect(() => {
    const previous = lastWeek.current
    const node = summary.current
    if (!node || !forecastId || !start) {
      lastWeek.current = null
      return
    }
    if (previous?.id === forecastId && previous.start !== start) {
      node.dataset.direction = previous.start < start ? 'next' : 'previous'
    }
    lastWeek.current = { id: forecastId, start }
  }, [forecastId, start, outside])
  const overview = f?.mode === 'historical' && f.weeks.length > 0 && (
    <button className="flat all-season" type="button" onClick={showSeason}>
      <ChartColumn size={17} />
      Весь сезон
    </button>
  )
  return (
    <section
      ref={panel}
      data-testid="details"
      className="card details"
      data-level={outside ? undefined : w?.level}
      data-journal={journal || undefined}
      aria-label="Выбранный день и неделя"
    >
      {f?.mode !== 'historical' && (
        <div className="daily">
          <span>{pretty(date)}</span>
          {tasks.length ? (
            tasks.map((t) => (
              <span key={t.kind}>
                {t.kind === 'prevention' ? <Eye /> : t.kind === 'harvest' ? <ShoppingBasket /> : <Sprout />}
                {t.title}
                {!layers[t.kind] && <small>Метка скрыта</small>}
              </span>
            ))
          ) : (
            <span>Работы не запланированы</span>
          )}
        </div>
      )}
      {f && (
        <div className="diagnosis">
          <div className="week-heading">
            {journal && (
              <svg className="journal-binding" viewBox="0 0 44 18" aria-hidden fill="none">
                {[0, 24].map((x) => (
                  <g key={x} transform={`translate(${x})`} strokeLinecap="round">
                    <circle cx="12" cy="12" r="5" fill="#2e392d" stroke="#f5e7b8" />
                    <path d="M3 4C5 0 13 0 12 12" stroke="#724221" strokeWidth="4" />
                    <path d="M3 4C5 0 13 0 12 11" stroke="#dda256" strokeWidth="2.7" />
                    <path d="M4 3Q10-1 11 8" stroke="#fff1ae" strokeWidth="1.25" />
                  </g>
                ))}
              </svg>
            )}
            <div className={place ? 'week-context' : undefined}>
              <h2
                className="period-title"
                tabIndex={-1}
                aria-description={controls ? 'Escape — вернуться к дате' : undefined}
              >
                {journal && part ? (
                  <span className="journal-date" key={part.start}>
                    {periodLabel(part)}
                  </span>
                ) : part && !outside ? (
                  periodLabel(part)
                ) : (
                  pretty(date)
                )}
              </h2>
              <h3 className="disease-name">{crop.disease_title}</h3>
              {place && (
                <span className="week-site ym-hide-content">
                  <MapPin size={15} />
                  {place}
                </span>
              )}
            </div>
            {controls}
          </div>
          {f.mode === 'demo' && <p className="demo-text">Учебный пример. Использованы условные сигналы</p>}
          {outside && support ? (
            <p className="explain">
              Вне периода расчёта. {part ? 'Для этого дня нет оценки.' : 'Для этой недели нет оценки.'}{' '}
              Выберите дату с {pretty(support.start)} по {pretty(support.end)}.
            </p>
          ) : w ? (
            <>
              {partial && <p className="explain">В период расчёта входит только часть недели.</p>}
              {f.mode === 'demo' ? (
                <DemoSeasonHistory key={w.start} w={w} />
              ) : (
                <div ref={summary} className="week-summary">
                  <WeekSummary w={w} overview={overview}>
                    {part && (
                      <InspectionHint w={w} period={part} calendar={calendar} forecast={f} layers={layers} />
                    )}
                  </WeekSummary>
                </div>
              )}
            </>
          ) : (
            <p>
              {f.mode === 'historical' ? 'Вне периода расчёта' : 'Для этого периода риск не рассчитывался'}
            </p>
          )}
          {(outside || !w) && overview}
        </div>
      )}
      {f && info && issue && !outside && (
        <Materials
          key={f.forecast_id + info.week_start + info.issue_id}
          calendar={calendar}
          forecast={f}
          availability={info}
          issue={issue}
          mark={mark}
        />
      )}
      {f?.mode === 'demo' && (
        <div className="week-actions">
          <DiseaseInfo calendar={calendar} week={w} f={f} />
          {w &&
            signal(w) &&
            (advice ? (
              <Observation advice={advice} week={w} />
            ) : error ? (
              <Failure message={error} retry={ask} />
            ) : (
              <button ref={offerRef} className="primary prevent" disabled={loading} onClick={ask}>
                {loading ? <Busy /> : <ShieldCheck size={19} />}Показать профилактику
                <ChevronRight size={17} />
              </button>
            ))}
        </div>
      )}
    </section>
  )
}
