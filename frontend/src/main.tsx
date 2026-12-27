import { useLayoutEffect, useState, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { CircleHelp, MapPin, Pause, Play } from 'lucide-react'
import { Garden } from './Garden'
import { usePlantArrival } from './Botanical'
import { Twilight } from './Twilight'
import '@fontsource-variable/onest'
import '@fontsource-variable/literata'
import '@fontsource-variable/literata/wght-italic.css'
import './styles.css'
import './catalog.css'
import './garden-motion.css'
import './field-edge.css'
import './calendar-motion.css'
import { track, newRequestId } from './analytics'
import { reason, calendarFields, errorCode, type Pair, type Calendar } from './api'
import { bootstrap, fresh, type Saved, type View } from './session'
import { useVisitInterest } from './Details'
import { Busy, CatalogWait, DemoBadge, Failure, Help, PairForm, openDialogFrom } from './shared'
import { Planner } from './Planner'
import { focusDay } from './Grid'

// Keep the familiar sprout silhouette from sprout.svg. At dusk only the
// celestial body and the palette change, so the header keeps its size.
function BrandMark() {
  return (
    <svg
      className="brand-mark"
      width="43"
      height="43"
      viewBox="0 0 52 52"
      fill="none"
      aria-hidden
      focusable="false"
    >
      <g className="brand-sky">
        <circle className="brand-sun" cx="20" cy="11" r="8" fill="#efa431" />
        <path
          className="brand-moon"
          fill="#ffe5a7"
          d="M22 2A9 9 0 1 0 29 15A8 8 0 0 1 22 2M29 3l1 3 3 1-3 1-1 3-1-3-3-1 3-1Z"
        />
      </g>
      <g strokeWidth="3.5" strokeLinecap="round">
        <g className="brand-right">
          <path fill="var(--right-leaf)" d="M26 32C25 15 35 8 49 8c1 15-6 25-23 24Z" />
          <path stroke="currentColor" d="M25 46q-1-15 13-28" />
        </g>
        <g className="brand-left">
          <path fill="var(--left-leaf)" d="M24 38C9 39 2 33 2 19c13-1 23 6 22 19Z" />
          <path stroke="currentColor" d="M25 44q-3-9-13-15" />
        </g>
      </g>
      <path d="M6 49q18-15 40 0Z" fill="currentColor" />
    </svg>
  )
}

function App() {
  const [data, set] = useState<Awaited<ReturnType<typeof bootstrap>>>()
  const [error, fail] = useState('')
  const [help, showHelp] = useState(false)
  const [motion, setMotion] = useState<'intro' | 'paused' | 'playing'>(() =>
    history.state?.paused === true ? 'paused' : 'intro',
  )
  const paused = motion === 'paused'
  useLayoutEffect(() => {
    if (motion !== 'playing') return
    // Removing the pause class recreates finite CSS effects on earlier choices.
    // Leave already-open flowers and the selected crop on their final frames.
    for (const action of document.querySelector('.hero')?.getAnimations({ subtree: true }) ?? []) {
      if (action instanceof CSSAnimation && Number.isFinite(action.effect?.getComputedTiming().endTime))
        action.finish()
    }
  }, [motion])
  const [evening, changeTime] = useState(() => history.state?.evening === true)
  const interest = useVisitInterest()
  async function boot() {
    fail('')
    try {
      const restored = await bootstrap()
      interest.reset(restored.catalog.choice, restored.catalog.version)
      if (restored.view) interest.onCalendar(restored.view.calendar)
      set(restored)
    } catch (e) {
      fail(reason(e))
      track('error_view', { flow_id: newRequestId(), stage: 'form', error_code: errorCode(e) })
    }
  }
  // Start the serial catalogue request before the first garden paint.
  useLayoutEffect(() => {
    void boot()
  }, [])
  useLayoutEffect(() => {
    if (error && document.activeElement === document.body)
      document.querySelector<HTMLButtonElement>('.boot-error button')?.focus({ preventScroll: true })
  }, [error])
  // Appearance belongs to this history entry. Keep the comparison flag when
  // changing theme and carry the same display settings to a new calendar.
  useLayoutEffect(() => {
    const entry = history.state
    if ((entry?.evening === true) === evening && (entry?.paused === true) === paused) return
    try {
      history.replaceState({ ...entry, evening, paused }, '')
    } catch {
      // A browser may throttle history writes. The controls still work in memory.
    }
  }, [data, evening, paused])
  const view = data?.view
  const historical = data?.catalog.config.mode === 'historical'
  const planning = !!view || (!data && location.pathname === '/calendar')
  const rememberPlant = usePlantArrival(view?.pair.crop_id, paused)
  const navigating = useRef(false)
  useLayoutEffect(() => {
    if (!view) return
    if (!navigating.current) return
    navigating.current = false
    if (view.restored && !view.expired) {
      // Only a deliberate selection from Recent calendars jumps to the day.
      // F5 and browser history keep the browser's own position.
      document.querySelector('.grid-card')?.scrollIntoView({ block: 'start', behavior: 'instant' })
      focusDay(view.saved.date)
    } else document.querySelector<HTMLElement>('.planner h1')?.focus({ preventScroll: true })
  }, [view])
  function ready(pair: Pair, calendar: Calendar, prev?: Saved, renewed = false) {
    openCalendar(fresh(pair, calendar, prev), prev, renewed)
  }
  function openCalendar(next: View, prev?: Saved, renewed = false) {
    navigating.current = true
    const { pair, calendar } = next
    if (pair.crop_id !== prev?.crop_id) rememberPlant()
    interest.onCalendar(calendar, renewed)
    if (!prev || historical)
      history.pushState(
        { calendarEntry: newRequestId(), evening, paused, compare: next.compare },
        '',
        '/calendar',
      )
    else history.replaceState({ ...history.state, compare: next.compare }, '', '/calendar')
    if (prev && prev.crop_id !== pair.crop_id) track('crop_change', calendarFields(calendar))
    if (prev && prev.cell_id !== pair.cell_id) track('location_change', calendarFields(calendar))
    set({ catalog: data!.catalog, view: next })
    window.scrollTo(0, 0)
  }
  return (
    <div
      className={
        (planning ? 'app planning' : 'app home') +
        (paused ? ' paused' : '') +
        (evening ? ' evening' : '') +
        (!planning && motion !== 'intro' ? ' settled' : '')
      }
    >
      <header>
        <div className="wrap top">
          <a href="/" className="brand">
            <BrandMark />
            Цифровая дача
          </a>
          <div className="header-actions">
            <Twilight evening={evening} change={changeTime} paused={paused} garden={!planning} />
            <button
              className="how"
              disabled={!data}
              aria-label="Как это работает"
              aria-haspopup="dialog"
              onClick={openDialogFrom(showHelp)}
            >
              <CircleHelp size={20} />
              <span>Как это работает</span>
            </button>
          </div>
        </div>
      </header>
      {!data && (planning || error) ? (
        <main className="loading">
          {error ? (
            <div className="boot-error">
              <h1>Не удалось открыть календарь</h1>
              <Failure message={error} retry={boot} />
              {location.pathname === '/calendar' && <a href="/">Выбрать другой участок</a>}
            </div>
          ) : (
            <div role="status">
              <Busy /> Загружаем календарь…
            </div>
          )}
        </main>
      ) : view ? (
        <Planner
          key={view.calendar.calendar_id}
          view={view}
          catalog={data.catalog}
          interest={interest}
          change={ready}
          resume={openCalendar}
        />
      ) : (
        <main className="hero">
          {data?.catalog.config.mode === 'demo' && <DemoBadge />}
          <h1>
            Когда сажать и за чем
            <br className="desktop-break" /> следить{' '}
            <em>
              в 2027 году
              <svg viewBox="0 0 341 20" preserveAspectRatio="none" aria-hidden>
                <path d="M4 14 Q137 -7 337 10 Q202 6 5 19Z" />
              </svg>
              <span className="year-sprout" aria-hidden />
            </em>
          </h1>
          <p className="sub">
            <MapPin size={20} />
            Календарь для средней полосы России
          </p>
          {data ? (
            <PairForm
              {...data.catalog}
              onReady={(pair, cal, renewed) => ready(pair, cal, undefined, renewed)}
            />
          ) : (
            <CatalogWait />
          )}
        </main>
      )}
      {!planning && (
        <>
          <Garden evening={evening} paused={paused} />
          <button
            className="icon motion"
            aria-label={paused ? 'Включить анимацию' : 'Приостановить анимацию'}
            onClick={() => setMotion(paused ? 'playing' : 'paused')}
          >
            {paused ? <Play size={17} /> : <Pause size={17} />}
          </button>
        </>
      )}
      {help && <Help historical={historical} close={() => showHelp(false)} />}
    </div>
  )
}
// Re-read only saved snapshots on history navigation.
window.addEventListener('popstate', () => location.reload())
createRoot(document.getElementById('root')!).render(<App />)
