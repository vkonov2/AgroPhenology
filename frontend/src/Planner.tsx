import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { GuideArt } from './GuideArt'
import { SeasonLandscape } from './SeasonLandscape'
import {
  ArrowRight,
  ArrowUp,
  ChevronRight,
  MapPin,
  Pencil,
  RefreshCw,
  ShoppingBasket,
  Sprout,
  List,
  CalendarDays,
} from 'lucide-react'
import {
  api,
  activateCalendar,
  matchesForecast,
  ApiError,
  newRequestId,
  reason,
  calendarFields,
  errorCode,
  visitEnded,
  noteInteraction,
  type Pair,
  type Calendar,
  type Forecast,
} from './api'
import {
  covers,
  firstSignal,
  periodLabel,
  withinSeason,
  monthOf,
  pretty,
  range,
  riskAction,
  signal,
  seasonCount,
  weekdayOf,
  levelText,
} from './dates'
import { persist, readForecast, type Catalog, type Saved, type View } from './session'
import { Dialog, DemoBadge, PairForm, Failure, Busy, LiveMessage, canAnimate, openDialogFrom } from './shared'
import { Details, Interest, WeekControls, type VisitInterest } from './Details'
import { Grid, focusDay, SeasonOverview } from './Grid'
import { MonthSheet, SeasonDates, ReferencePlan } from './Reference'
import type { CalendarLayer } from './catalog'
import { SeasonArt } from './SeasonArt'
import { RecentCalendars } from './RecentCalendars'
import { Botanical } from './Botanical'
import { siteTitle } from './geo'
import { track, impression, visitKey } from './analytics'
import { useExposure } from './visibility'

type Props = {
  view: View
  catalog: Catalog
  interest: VisitInterest
  resume: (view: View, prev: Saved) => void
  change: (pair: Pair, calendar: Calendar, prev: Saved, renewed?: boolean) => void
}
const media = window.matchMedia('(max-width:959px)')
const seasonWithoutSignals = (f: Forecast) =>
  f.weeks.every((w) => w.level === 'insufficient')
    ? 'Для сводки не хватает наблюдений'
    : 'В доступные недели сигналов не было'
function useSmallScreen() {
  const [small, set] = useState(media.matches)
  useEffect(() => {
    const changed = () => set(media.matches)
    media.addEventListener('change', changed)
    return () => media.removeEventListener('change', changed)
  }, [])
  return small
}
export function Planner({ view, catalog, interest, change, resume }: Props) {
  const [s, set] = useState(view.saved)
  // Two towns can share a weather cell. The town index only controls the local label.
  const pair = { ...view.pair, town: s.town }
  const [calendar, setCalendar] = useState(view.calendar)
  const [pointedWork, pointAtWork] = useState<CalendarLayer>()
  const [focusedWork, focusWork] = useState<CalendarLayer>()
  const fields = calendarFields(calendar)
  const historical = calendar.mode === 'historical'
  const crop = catalog.crops.find((c) => c.crop_id === pair.crop_id)!
  const available = crop.forecast_available
  useLayoutEffect(() => {
    if (!view.restored || calendar !== view.calendar)
      impression('calendar_view', { ...calendarFields(calendar), forecast_available: available })
  }, [calendar, view, available])
  const place = siteTitle(pair) || catalog.places.find((p) => p.cell_id === pair.cell_id)?.title
  const small = useSmallScreen()
  const [forecast, result] = useState(view.forecast)
  useLayoutEffect(() => {
    activateCalendar(forecast?.forecast_id)
  }, [forecast?.forecast_id])
  const [advice, records] = useState(view.advice)
  const [busy, wait] = useState(false)
  const [reading, setReading] = useState(false)
  const [restoreFailed, setRestoreFailed] = useState(!!view.restoreFailed)
  const loadButton = useRef<HTMLButtonElement>(null)
  const returnToOffer = useRef(false)
  const retryResult = !forecast && !!s.forecast_id && historical
  const lastRead = useRef('')
  const offerSeen = () => impression('forecast_available_view', fields)
  const absentSeen = () => impression('forecast_unavailable_view', fields)
  const offerRef = useExposure<HTMLButtonElement>(
    available && !forecast && !busy && !reading ? calendar.calendar_id + small : undefined,
    offerSeen,
  )
  const absentRef = useExposure<HTMLParagraphElement>(
    !available ? calendar.calendar_id + small : undefined,
    absentSeen,
  )
  const [savedLocally, markSaved] = useState(true)
  const [pending, setPending] = useState(new Set<string>())
  const [failures, setFailures] = useState<Record<string, string>>(
    Object.fromEntries((view.missing ?? []).map((w) => [w, 'Не удалось восстановить осмотр.'])),
  )
  const [edit, editing] = useState(false)
  const [error, fail] = useState('')
  const [expired, expire] = useState(!!view.expired)
  const [renewal, setRenewal] = useState<'ready' | 'waiting' | 'failed'>('ready')
  const resuming = useRef(false)
  const [sheet, open] = useState(false)
  const [frequentOnly, setFrequentOnly] = useState(false)
  const seasonTitle = useRef<HTMLHeadingElement>(null)
  const [dayPlan, setDayPlan] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  const [preferredWeekday, setPreferredWeekday] = useState<number>()
  useLayoutEffect(() => {
    if (small || preferredWeekday === undefined) return
    // On short desktop screens the pinned crop header can hide the first
    // row of the next month. Keep focus on the arrow, not on the grid.
    const row = wrap.current?.querySelector('.day[aria-pressed="true"]')?.closest('.week')
    row?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  }, [preferredWeekday, small, s.date])
  const desktopDay = dayPlan && !small && (historical || !available)
  useEffect(() => {
    // A later return to the narrow layout must not reopen a previous week.
    if (!small) open(false)
    if (small) setDayPlan(false)
  }, [small])
  const returnToDate = useRef('')
  useEffect(() => {
    // The native modal owns focus until React has removed it, including on animated close.
    if (!sheet && returnToDate.current) {
      focusDay(returnToDate.current)
      returnToDate.current = ''
    }
  }, [sheet])
  const [notice, say] = useState('')
  const requestKey = useRef('')
  const current = useRef<AbortController | null>(null)
  // The calendar is usable even while a weather request is in flight.
  // A late response must not undo new navigation or pull focus away.
  const movedOn = useRef(false)
  const visibleDay = useRef(s.date)
  useLayoutEffect(() => {
    visibleDay.current = s.date
  }, [s.date])
  function browsing() {
    if (current.current) movedOn.current = true
    noteInteraction()
  }
  useEffect(() => {
    if (!busy && !reading) return
    // Wheel events can start in a page margin, outside the calendar.
    // Observe them only during a pending request, without reporting a visit.
    const scroll = () => {
      if (current.current) movedOn.current = true
    }
    window.addEventListener('wheel', scroll, { passive: true, capture: true })
    return () => window.removeEventListener('wheel', scroll, true)
  }, [busy, reading])
  const activeId = useRef(forecast?.forecast_id)
  const inFlight = useRef(new Set<string>())
  const context = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!desktopDay) return
    const side = wrap.current?.querySelector('aside')
    if (side) side.scrollTop = 0
  }, [desktopDay, s.date])
  useEffect(() => {
    const bar = context.current
    const header = document.querySelector('header')
    if (!bar || !header) return
    const target = small ? (bar.querySelector('.badge') ?? bar) : header
    const observer = new IntersectionObserver(
      ([entry]) => {
        bar.classList.toggle('pinned', small ? entry.boundingClientRect.top < 0 : !entry.isIntersecting)
      },
      { threshold: small ? [0, 0.99, 1] : 0 },
    )
    observer.observe(target)
    return () => observer.disconnect()
  }, [small])
  const justOpened = useRef('')
  const justCalculated = useRef('')
  useLayoutEffect(() => {
    if (!returnToOffer.current || reading) return
    returnToOffer.current = false
    // A missing snapshot removes the retry button. Only transfer focus
    // if the visitor stayed on that button until the response arrived.
    if (document.activeElement === document.body && !document.querySelector('dialog[open]'))
      offerRef.current?.focus()
  }, [reading, offerRef])
  useLayoutEffect(() => {
    if (!error || !historical || movedOn.current || document.querySelector('dialog[open]')) return
    const notice = wrap.current?.querySelector<HTMLElement>('.jump-list .failure, .get-risk .failure')
    const retry = wrap.current?.querySelector<HTMLButtonElement>('[data-forecast-retry]')
    if (document.activeElement === document.body) retry?.focus({ preventScroll: true })
    notice?.scrollIntoView({ block: 'center', behavior: 'instant' })
    retry?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  }, [error, historical])
  const week = forecast?.weeks.find((w) => covers(w, s.date))
  const support = historical ? forecast?.coverage : undefined
  const currentPart = week && withinSeason(week, support)
  const inPeriod = currentPart && covers(currentPart, s.date)
  const currentLabel = inPeriod ? periodLabel(currentPart) : pretty(s.date)
  const top = forecast && firstSignal(forecast.weeks)
  const firstDay = top && withinSeason(top, support)?.start
  const listedWeeks =
    forecast?.weeks.flatMap((w) => {
      const part = withinSeason(w, support)
      return part && (signal(w) || w.level === 'insufficient') ? [{ w, part }] : []
    }) ?? []
  const frequentCount = listedWeeks.filter(({ w }) => w.level === 'frequent').length
  const canFilter = historical && frequentCount > 0 && frequentCount < listedWeeks.length
  const events = [
    ...(!historical && available ? calendar.events : []),
    ...(historical && forecast
      ? s.opened.map((monday) => {
          // A shortened first week still keeps its original Monday as the saved key.
          const date = support && monday < support.start ? support.start : monday
          return { kind: 'prevention' as const, start: date, end: date, title: 'Осмотр растений' }
        })
      : []),
    ...Object.values(advice).flatMap((a) => a.events ?? []),
  ]
  useLayoutEffect(() => {
    markSaved(persist({ ...s, choice: interest.choice }))
  }, [s, interest.choice])
  // A request may finish between frames. Only act on the newly rendered
  // result, never on the previous calendar or on a restored snapshot.
  useLayoutEffect(() => {
    if (forecast && forecast.forecast_id === lastRead.current) {
      lastRead.current = ''
      if (
        !movedOn.current &&
        !document.querySelector('dialog[open]') &&
        document.activeElement === document.body
      )
        focusDay(s.date)
      return
    }
    if (!forecast || forecast.forecast_id !== justCalculated.current) return
    justCalculated.current = ''
    impression('forecast_view', {
      ...fields,
      forecast_id: forecast.forecast_id,
      request_id: requestKey.current,
    })
    if (movedOn.current || document.querySelector('dialog[open]')) return
    if (!top) {
      const message = wrap.current?.querySelector<HTMLElement>('.empty-season')
      message?.focus({ preventScroll: true })
      message?.scrollIntoView({ block: 'center', behavior: 'instant' })
      return
    }
    if (small) {
      // Keep the month visible. If there is room, reveal the optional question
      // as well. A restored snapshot or a late response under a dialog must
      // not scroll the page or open the week sheet.
      const grid = wrap.current?.querySelector('.grid-card')?.getBoundingClientRect()
      const question = wrap.current?.querySelector('.interest')?.getBoundingClientRect()
      if (grid && question) {
        const height = window.visualViewport?.height ?? innerHeight
        const offset = Math.min(grid.top - 6, Math.max(0, question.bottom + 10 - height))
        window.scrollBy({ top: offset, behavior: 'instant' })
      }
      focusDay(s.date)
      return
    }
    if (historical && document.activeElement === document.body) {
      focusDay(s.date)
      return
    }
    const card = wrap.current?.querySelector('.details')?.getBoundingClientRect()
    if (card && (card.top < 90 || card.bottom > innerHeight - 8)) {
      wrap.current?.scrollIntoView({
        block: 'start',
        behavior: canAnimate() ? 'smooth' : 'instant',
      })
    }
  }, [crop.crop_id, forecast, small, top, historical, s.date])
  useLayoutEffect(() => {
    const opened = justOpened.current
    justOpened.current = ''
    if (opened) {
      const content = document.querySelector<HTMLElement>('[data-observation="' + opened + '"]')
      content?.focus({ preventScroll: true })
      content?.scrollIntoView({
        block: 'nearest',
        behavior: canAnimate() ? 'smooth' : 'instant',
      })
    }
  }, [advice])
  async function renewVisit() {
    if (resuming.current) return
    resuming.current = true
    setRenewal('waiting')
    try {
      const catalog = await api.boot()
      const next = await api.calendar(pair, catalog.config.mode)
      setCalendar(next)
      set((prev) => ({ ...prev, requested: undefined, calendar_id: next.calendar_id }))
      interest.reset(catalog.choice, catalog.version)
      interest.onCalendar(next)
      setRenewal('ready')
    } catch {
      setRenewal('failed')
    } finally {
      resuming.current = false
    }
  }
  useEffect(() => {
    document.title = crop.title + ' · Календарь 2027 — Цифровая дача'
    function onExpired() {
      current.current?.abort()
      interest.reset()
      reset()
      expire(true)
      open(false)
      fail('')
      say('')
      void renewVisit()
    }
    window.addEventListener(visitEnded, onExpired)
    return () => {
      window.removeEventListener(visitEnded, onExpired)
      current.current?.abort()
      activeId.current = undefined
    }
  }, [crop])
  function select(date: string, details: boolean, weekday?: number) {
    setPreferredWeekday(weekday)
    say('')
    set((prev) => ({ ...prev, month: monthOf(date), date }))
    if (details && !small) setDayPlan(true)
    else if (monthOf(date) !== s.month) setDayPlan(false)
    if (!details) return
    const opened = forecast?.weeks.find((w) => covers(w, date))
    if (forecast && opened && (!support || covers(support, date)))
      track('week_open', { ...fields, forecast_id: forecast.forecast_id, week_start: opened.start })
    if (small) open(true)
  }
  function jump(date: string, details: boolean) {
    select(date, details)
    requestAnimationFrame(() => {
      if (!small || !details) {
        const rect = wrap.current?.getBoundingClientRect()
        if (rect && (rect.top < 0 || rect.top > innerHeight * 0.35))
          wrap.current?.scrollIntoView({ block: 'start' })
        focusDay(date)
      }
    })
  }
  function focusDetails() {
    // Only explicit keyboard activation leaves the grid. Arrow keys and
    // pointer clicks should let the visitor keep comparing dates.
    requestAnimationFrame(() => {
      const title = wrap.current?.querySelector<HTMLElement>('aside .period-title, aside .plan-title h3')
      if (!title || document.querySelector('dialog[open]')) return
      title.focus({ preventScroll: true })
      title.scrollIntoView({ block: 'nearest', behavior: 'instant' })
    })
  }
  function showSeason() {
    open(false)
    say('')
    requestAnimationFrame(() => {
      // The sheet returns focus to the calendar on unmount. Move it on to
      // the overview without opening a week or recording a second visit.
      const title = seasonTitle.current
      title?.focus({ preventScroll: true })
      title?.closest('section')?.scrollIntoView({ block: 'start', behavior: 'instant' })
    })
  }
  function backToDay() {
    wrap.current?.querySelector('.grid-card')?.scrollIntoView({ block: 'start', behavior: 'instant' })
    focusDay(s.date)
  }
  function reset(f?: Forecast) {
    setRestoreFailed(false)
    setDayPlan(false)
    setFrequentOnly(false)
    activeId.current = f?.forecast_id
    result(f)
    records({})
    setFailures({})
    inFlight.current.clear()
    setPending(new Set())
    set((prev) => ({
      ...prev,
      forecast_id: f?.forecast_id,
      opened: [],
      layers: { ...prev.layers, risk: true, prevention: true },
    }))
  }
  async function retryRead() {
    if (current.current || !s.forecast_id || renewal !== 'ready') return
    movedOn.current = false
    const ctrl = (current.current = new AbortController())
    setReading(true)
    fail('')
    say('')
    try {
      const recovered = await readForecast(
        { forecast_id: s.forecast_id, opened: s.opened },
        pair,
        calendar,
        crop,
        ctrl.signal,
      )
      if (ctrl.signal.aborted) return
      if (!recovered) {
        returnToOffer.current = document.activeElement === loadButton.current
        setRestoreFailed(true)
        set((p) => ({ ...p, forecast_id: undefined, opened: [] }))
        return
      }
      const { f, opened } = recovered
      lastRead.current = f.forecast_id
      activeId.current = f.forecast_id
      set((p) => ({ ...p, opened }))
      result(f)
      say('Сохранённый расчёт открыт.')
    } catch (e) {
      if (!ctrl.signal.aborted) {
        say('Не удалось открыть сохранённый расчёт. Проверьте соединение и повторите попытку.')
        track('error_view', { ...fields, stage: 'forecast', error_code: errorCode(e) })
      }
    } finally {
      current.current = null
      setReading(false)
    }
  }
  async function calculate() {
    if (!available || current.current || renewal !== 'ready') return
    movedOn.current = false
    const ctrl = (current.current = new AbortController())
    // Retry an uncertain POST under its original key. A failed preflight
    // has no key yet and must first check the visit again.
    const retry = !!error && !!requestKey.current
    if (!retry) requestKey.current = ''
    wait(true)
    fail('')
    say('')
    try {
      let active = calendar
      // При пересчёте другая вкладка уже могла начать новый визит.
      if ((forecast || retryResult) && !retry) {
        const old = visitKey()
        const fresh = await api.receipt(ctrl.signal)
        if (ctrl.signal.aborted) return
        if (visitKey() !== old) {
          reset()
          active = await api.calendar(pair, catalog.config.mode, ctrl.signal)
          if (ctrl.signal.aborted) return
          interest.reset(fresh.choice, fresh.version)
          interest.onCalendar(active)
          setCalendar(active)
          set((prev) => ({ ...prev, calendar_id: active.calendar_id }))
        }
      }
      if (!retry) {
        requestKey.current = newRequestId()
        const scope = calendarFields(active)
        impression('forecast_available_view', scope)
        track('forecast_click', { ...scope, request_id: requestKey.current })
      }
      const f = await api.calculate(
        pair,
        requestKey.current,
        ctrl.signal,
        interest.onRecalculation(),
        active.calendar_id,
      )
      if (ctrl.signal.aborted) return
      if (!matchesForecast(f, pair, active, crop)) throw new ApiError(503, 'SOURCE_UNAVAILABLE')
      justCalculated.current = f.forecast_id
      reset(f)
      expire(false)
      const first = firstSignal(f.weeks)
      const keep = view.compare || movedOn.current
      const selected =
        first && !keep ? (withinSeason(first, f.coverage)?.start ?? s.date) : visibleDay.current
      if (first && !keep) select(selected, false)
      const shown = f.weeks.find((w) => covers(w, selected))
      const part = shown && withinSeason(shown, f.coverage)
      const summary =
        shown && part && covers(part, selected)
          ? periodLabel(part) + '. ' + (signal(shown) ? seasonCount(shown) : levelText[shown.level])
          : 'Для этого периода риск не рассчитывался'
      say('Расчёт готов. ' + (first ? summary : seasonWithoutSignals(f)))
    } catch (e) {
      if (ctrl.signal.aborted) return
      if (!(e instanceof ApiError && e.code === 'VISIT_EXPIRED')) {
        fail(reason(e))
        track('error_view', { ...fields, stage: 'forecast', error_code: errorCode(e) })
      }
    } finally {
      current.current = null
      wait(false)
    }
  }
  async function ask(f: Forecast, start: string) {
    const id = f.forecast_id
    if (inFlight.current.has(start) || advice[start]) return
    const material = {
      ...fields,
      forecast_id: id,
      issue_id: f.disease_id,
      week_start: start,
      context: 'historical' as const,
    }
    impression('advice_available_view', material)
    track('advice_click', material)
    inFlight.current.add(start)
    setPending(new Set(inFlight.current))
    setFailures((p) => ({ ...p, [start]: '' }))
    try {
      const item = await api.advice(id, start)
      if (activeId.current !== id) return
      if (!item.actions.length && !item.checks?.length && !item.products?.length && item.status !== 'demo')
        throw new ApiError(503, 'SOURCE_UNAVAILABLE')
      justOpened.current = start
      records((p) => ({ ...p, [start]: item }))
      set((prev) => ({
        ...prev,
        opened: Array.from(new Set([...prev.opened, start])),
        layers: { ...prev.layers, prevention: true },
      }))
      if (!s.opened.includes(start)) track('advice_open', { ...material, advice_id: item.advice_id })
      say('Профилактика открыта на неделю с ' + pretty(start))
    } catch (e) {
      if (activeId.current !== id) return
      setFailures((p) => ({ ...p, [start]: reason(e) }))
      track('error_view', { ...fields, forecast_id: id, stage: 'material', error_code: errorCode(e) })
    } finally {
      if (activeId.current === id) {
        inFlight.current.delete(start)
        setPending(new Set(inFlight.current))
      }
    }
  }
  const question = renewal === 'ready' && (!available || forecast) && (
    <Interest
      context={
        forecast
          ? { ...fields, forecast_id: forecast.forecast_id, answer_context: 'result' }
          : { ...fields, answer_context: 'calendar_only' }
      }
      state={interest}
    />
  )
  function offerMessage() {
    if (!historical) return 'Посмотрим, в какие недели условия повторялись в прошлые годы'
    if (busy) return 'Составляем календарь. Первый расчёт может занять до минуты.'
    if (reading) return 'Открываем сохранённый расчёт…'
    if (retryResult) return 'Не удалось открыть сохранённый расчёт. Календарём можно пользоваться.'
    if (restoreFailed) return 'Прежний расчёт недоступен. Можно рассчитать риск заново.'
    return 'По прошлым сезонам подскажем, когда стоит осмотреть растения.'
  }
  const offer = !available ? (
    <section className="card reference-offer">
      <p ref={absentRef}>Для этой культуры пока доступен только справочный календарь.</p>
      {s.requested ? (
        <p role="status">Спасибо! Мы учтём ваш интерес.</p>
      ) : (
        <button
          className="secondary"
          disabled={renewal !== 'ready'}
          onClick={() => {
            absentSeen()
            track('forecast_request_interest', fields)
            set((prev) => ({ ...prev, requested: true }))
          }}
        >
          Мне нужен расчёт для этой культуры
        </button>
      )}
    </section>
  ) : (
    !forecast && (
      <section className="card get-risk">
        <div className="garden-strip" aria-hidden />
        <div className="cta">
          <span className="eyebrow">{historical ? 'План осмотров на 2027 год' : 'Риск заболевания'}</span>
          <h2>{crop.disease_title}</h2>
          <p role="status">{offerMessage()}</p>
          {retryResult && (
            <button
              ref={loadButton}
              className="primary read-result"
              disabled={busy || renewal !== 'ready'}
              aria-disabled={reading || undefined}
              onClick={retryRead}
            >
              {reading ? <Busy /> : <RefreshCw size={17} />} Загрузить ещё раз
            </button>
          )}
          <button
            ref={offerRef}
            aria-busy={busy || undefined}
            className={retryResult ? 'flat new-result' : 'primary'}
            disabled={busy || reading || renewal !== 'ready'}
            onClick={calculate}
            data-forecast-retry={error ? true : undefined}
            aria-describedby={error ? 'forecast-error' : undefined}
          >
            {busy ? (
              <>
                <GuideArt step={2} />
                Считаем…
              </>
            ) : error ? (
              <>
                <RefreshCw size={17} /> Повторить
              </>
            ) : (
              <>
                {retryResult ? 'Новый расчёт' : riskAction(crop.crop_id)}
                <ArrowRight size={19} />
              </>
            )}
          </button>
          {error && (
            <div className="failure" id="forecast-error" role="alert">
              {error}
            </div>
          )}
        </div>
      </section>
    )
  )
  const weekControls = historical && forecast && week && inPeriod && (
    <WeekControls
      forecast={forecast}
      week={week}
      weekday={preferredWeekday ?? weekdayOf(s.date)}
      open={(date, announcement) => {
        select(date, true, preferredWeekday ?? weekdayOf(s.date))
        say(announcement)
      }}
    />
  )
  function showWork(date: string, kinds: (keyof Saved['layers'])[] = []) {
    if (kinds.length) {
      set((previous) => {
        const layers = { ...previous.layers }
        for (const kind of kinds) layers[kind] = true
        return { ...previous, layers }
      })
    }
    open(false)
    setDayPlan(false)
    jump(date, false)
  }
  const planProps = {
    calendar,
    date: s.date,
    layers: s.layers,
    showWork: historical ? showWork : undefined,
    previewWork: small ? undefined : { pointAtWork, focusWork },
  }
  const weekInfo =
    forecast?.mode === 'historical' && inPeriod && week
      ? forecast.availability?.find((a) => a.issue_id === forecast.disease_id && a.week_start === week.start)
      : undefined
  // The separate month plan under the mobile grid still needs its own materials.
  const sharedIssue = weekInfo?.can_open_issue ? weekInfo.issue_id : undefined
  const referenceOnly = historical && !available
  const details = (
    <>
      {((!historical && available) || forecast) && (
        <Details
          key={forecast?.forecast_id}
          calendar={calendar}
          place={small && historical ? place : undefined}
          date={s.date}
          crop={crop}
          activities={events}
          layers={s.layers}
          forecast={forecast}
          week={week}
          info={weekInfo}
          advice={week && advice[week.start]}
          error={week && failures[week.start]}
          loading={!!week && pending.has(week.start)}
          controls={!small && weekControls}
          showSeason={showSeason}
          mark={(start) =>
            set((prev) => ({
              ...prev,
              opened: Array.from(new Set([...prev.opened, start])),
              layers: { ...prev.layers, prevention: true },
            }))
          }
          ask={() => {
            if (forecast && week) void ask(forecast, week.start)
          }}
        />
      )}
      {desktopDay && forecast && dayCard()}
      {!small && !referenceOnly && question}
      {(historical || !available) && !desktopDay && (
        <ReferencePlan {...planProps} sharedIssue={sharedIssue} dayOnly={small} dateInTitle={small && !inPeriod} />
      )}
    </>
  )
  function dayCard() {
    return (
      <ReferencePlan
        {...planProps}
        sharedIssue={sharedIssue}
        dayOnly
        showMonth={() => {
          setDayPlan(false)
          focusDay(s.date)
        }}
      />
    )
  }
  const weekAction = small && forecast && (
    <button className="open-week secondary" aria-haspopup="dialog" onClick={() => select(s.date, true)}>
      {!historical && <CalendarDays />}
      <span>
        {crop.disease_title}
        <small>
          {historical && inPeriod && week && signal(week) && crop.crop_id !== 'strawberry' && 'Осмотр · '}
          {currentLabel}
        </small>
      </span>
      <ChevronRight size={18} />
    </button>
  )
  return (
    <main
      className="wrap planner"
      data-restored={view.restored || undefined}
      onClickCapture={browsing}
      onChangeCapture={browsing}
      onTouchEndCapture={browsing}
      onFocusCapture={() => {
        if (current.current) movedOn.current = true
      }}
      onKeyDownCapture={(event) => {
        if (event.key.startsWith('Arrow') || ['Home', 'End', 'PageUp', 'PageDown'].includes(event.key))
          browsing()
      }}
    >
      <div ref={context} className="context">
        <div className="pair">
          <Botanical cropId={pair.crop_id} />
          <h1
            tabIndex={-1}
            aria-describedby="current-place"
            data-long={crop.title.length > 11 ? 'yes' : undefined}
          >
            {crop.title}
          </h1>
          <span id="current-place" className="ym-hide-content">
            <MapPin size={19} />
            {place}
          </span>
          <button
            className="flat"
            disabled={renewal === 'waiting'}
            aria-haspopup="dialog"
            onClick={openDialogFrom(editing)}
          >
            <Pencil size={16} />
            Изменить
          </button>
        </div>
        {historical && (
          <div className="calendar-view" aria-hidden>
            <SeasonLandscape month={s.month} />
          </div>
        )}
        {historical && savedLocally && renewal === 'ready' && (
          <RecentCalendars
            key={calendar.calendar_id}
            catalog={catalog}
            pair={pair}
            resume={(view) => resume(view, s)}
          />
        )}
        {calendar.mode === 'demo' && <DemoBadge />}
      </div>
      {calendar.mode === 'demo' && pair.cell_id.startsWith('ru_') && (
        <p className="regional-demo">
          Показан пример для Подмосковья. Сроки и риски для выбранного участка пока не рассчитаны.
        </p>
      )}
      {edit && (
        <Dialog title="Культура и место" onClose={() => editing(false)}>
          <PairForm
            {...catalog}
            initial={pair}
            onReady={(next, cal, renewed) => change(next, cal, s, renewed)}
            onRelabel={(town) => {
              set((prev) => ({ ...prev, town }))
              editing(false)
            }}
            cancel={() => editing(false)}
          />
        </Dialog>
      )}
      {historical || !available ? (
        <SeasonDates calendar={calendar} jump={(d) => jump(d, false)} />
      ) : (
        <div className="season-summary">
          {calendar.events.map((e) => (
            <button key={e.kind} className={e.kind} onClick={() => jump(e.start, false)}>
              <span className="symbol">{e.kind === 'planting' ? <Sprout /> : <ShoppingBasket />}</span>
              <span>
                {e.title}
                <strong>{range(e.start, e.end)}</strong>
              </span>
              <SeasonArt planting={e.kind === 'planting'} crop={crop.crop_id} />
              <ChevronRight />
            </button>
          ))}
        </div>
      )}
      {historical && (
        <MonthSheet crop={crop} calendar={calendar} month={s.month} layers={s.layers} forecast={forecast} />
      )}
      <LiveMessage message={small && sheet ? '' : notice} />
      {!savedLocally && (
        <div className="expiry" role="status">
          Браузер не сохраняет выбор. При обновлении страницы его придётся сделать заново.
        </div>
      )}
      {expired && (
        <div className="expiry" role="status">
          {renewal === 'waiting' ? (
            'Время визита истекло. Восстанавливаем доступ к календарю…'
          ) : renewal === 'failed' ? (
            <Failure message="Не удалось восстановить доступ к календарю." retry={renewVisit} />
          ) : (
            'Время визита истекло. Культура и место сохранены.' +
            (available ? ' Рассчитайте риск ещё раз.' : '')
          )}
        </div>
      )}
      <div className="columns" ref={wrap}>
        {small && !referenceOnly && offer}
        <div className="calendar-column" data-results={historical && forecast ? 'risk' : undefined}>
          <Grid
            historical={historical}
            siteLabel={historical ? [crop.title, place].filter(Boolean).join(' · ') : undefined}
            reference={calendar.layers}
            workPreview={pointedWork ?? focusedWork}
            available={available}
            weekAction={historical && weekAction}
            markDemo={small && calendar.mode === 'demo'}
            weeks={forecast?.weeks}
            coverage={support}
            signalDate={firstDay}
            floweringOnly={historical && crop.crop_id === 'strawberry'}
            date={s.date}
            layers={s.layers}
            events={events}
            select={select}
            keyboardDetails={historical && !small ? focusDetails : undefined}
            setLayer={(k) => set((p) => ({ ...p, layers: { ...p.layers, [k]: !p.layers[k] } }))}
          />
          {small && !referenceOnly && (
            <>
              {!historical && weekAction}
              {question}
            </>
          )}
          {((small && (historical || !available)) || (!historical && available)) && (
            <ReferencePlan {...planProps} />
          )}
          {small && referenceOnly && (
            <>
              {offer}
              {question}
            </>
          )}
          {forecast && (
            <section
              className="jump-list card"
              onFocusCapture={(event) => {
                const control = event.target
                const section = event.currentTarget
                if (!small || !control.matches(':focus-visible') || control.closest('.section-heading'))
                  return
                // Firefox may consider a partly clipped control visible. Allow
                // for a wrapping heading before scrolling on keyboard focus.
                const header = section.querySelector<HTMLElement>('.section-heading')
                if (header) section.style.setProperty('--summary-clearance', header.offsetHeight + 6 + 'px')
                requestAnimationFrame(() => {
                  if (document.activeElement === control)
                    control.scrollIntoView({ block: 'nearest', behavior: 'instant' })
                })
              }}
            >
              <div className="section-heading">
                <div>
                  <h3 ref={seasonTitle} tabIndex={-1}>
                    <List size={19} />
                    Недели сезона
                  </h3>
                  {small && forecast.mode === 'demo' && <DemoBadge />}
                </div>
                <button
                  disabled={busy}
                  className="flat"
                  onClick={calculate}
                  data-forecast-retry={error ? true : undefined}
                  aria-describedby={error ? 'forecast-error' : undefined}
                >
                  {busy ? <Busy /> : <RefreshCw size={16} />}
                  {error ? 'Повторить' : 'Пересчитать'}
                </button>
              </div>
              {error && (
                <div className="failure" id="forecast-error" role="alert">
                  {historical ? error + ' На экране остался предыдущий расчёт.' : error}
                </div>
              )}
              {(historical || s.layers.risk) && (
                <SeasonOverview
                  weeks={forecast.weeks}
                  coverage={support}
                  date={s.date}
                  jump={(date) => jump(date, false)}
                />
              )}
              {(historical || s.layers.risk) && forecast.weeks.length > 0 && (
                <p className="season-note">
                  Недели сгруппированы по понедельникам. Чем выше оранжевый столбик, тем чаще возникали
                  условия для болезни в прошлые сезоны.{' '}
                  {forecast.weeks.some((w) => w.level === 'insufficient' && withinSeason(w, support)) &&
                    'Штриховка — недостаточно данных.'}
                </p>
              )}
              {historical && crop.crop_id === 'strawberry' && (
                <p className="season-note">Учитывайте сигнал только во время цветения земляники.</p>
              )}
              {top && firstDay ? (
                <>
                  {view.compare && (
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
                        onChange={(e) => setFrequentOnly(e.target.checked)}
                      />
                      Только частые сигналы
                      <b>{frequentCount}</b>
                    </label>
                  )}
                  <div className="links">
                    {listedWeeks
                      .filter(({ w }) => !canFilter || !frequentOnly || w.level === 'frequent')
                      .map(({ w, part }) => (
                        <button
                          key={w.start}
                          data-level={w.level}
                          aria-pressed={!!inPeriod && week === w}
                          onClick={() => jump(part.start, true)}
                        >
                          {periodLabel(part)}
                          <b>
                            {w.level === 'insufficient'
                              ? 'Без оценки'
                              : w.hits + ' из ' + w.valid + (historical ? ' сезонов' : '')}
                          </b>
                        </button>
                      ))}
                  </div>
                </>
              ) : (
                <p className="empty-season" tabIndex={-1}>
                  {seasonWithoutSignals(forecast)}
                </p>
              )}
              {Object.keys(failures)
                .filter((k) => k !== week?.start && failures[k])
                .map((start) => (
                  <Failure
                    key={start}
                    message={pretty(start) + '. ' + failures[start]}
                    retry={() => ask(forecast, start)}
                  />
                ))}
            </section>
          )}
          {small && historical && (
            <nav className="calendar-return" aria-label="Навигация по календарю">
              <button className="flat" onClick={backToDay}>
                <ArrowUp size={16} />К календарю
              </button>
              <button
                className="flat"
                disabled={renewal === 'waiting'}
                aria-haspopup="dialog"
                onClick={openDialogFrom(editing)}
              >
                <Pencil size={16} />
                Культура и место
              </button>
            </nav>
          )}
        </div>
        <aside
          onKeyDown={(e) => {
            if (
              e.key === 'Escape' &&
              historical &&
              !small &&
              !e.defaultPrevented &&
              !document.querySelector('dialog[open]')
            ) {
              e.preventDefault()
              focusDay(s.date)
            }
          }}
        >
          {desktopDay && !forecast && dayCard()}
          {!small && !referenceOnly && offer}
          {!small
            ? details
            : sheet && (
                <Dialog
                  title={forecast && week ? currentLabel : historical ? pretty(s.date) : 'Работы на день'}
                  actions={weekControls}
                  sheet
                  announcement={notice}
                  markDemo={calendar.mode === 'demo'}
                  onClose={() => {
                    returnToDate.current = s.date
                    say('')
                    open(false)
                  }}
                >
                  {details}
                </Dialog>
              )}
          {!small && referenceOnly && (
            <>
              {offer}
              {question}
            </>
          )}
        </aside>
      </div>
    </main>
  )
}
