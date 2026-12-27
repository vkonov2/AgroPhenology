import { useEffect, useId, useRef, useState } from 'react'
import { Check, LoaderCircle, LocateFixed, RotateCw } from 'lucide-react'
import { GuideArt } from './GuideArt'
import { center, parsePoint, siteForPoint, siteTitle, type Point, type Site } from './geo'
import type { makeMap, MapStatus } from './PointMap'
import { track, type Method } from './analytics'
import './map.css'

const outside = 'Точка вне зоны. Выберите место в средней полосе России.'
const invalid = 'Введите широту и долготу, например 55.75, 37.62.'
const display = (p: Point, digits = 2) => p.lat.toFixed(digits) + ', ' + p.lng.toFixed(digits)

// Точка живёт только в открытом диалоге. В форму передаём только site.
type MapMethod = Exclude<Method, 'list'>
type Selection = { site: Site; pin?: Point; method?: MapMethod }
function showSelection(map: ReturnType<typeof makeMap>, { site, pin, method }: Selection) {
  map.show(center(site.cell_id), pin, method === 'map')
}

function useAreaMap(selection: Selection, pick: (p: Point) => void) {
  const [status, setStatus] = useState<MapStatus>('loading')
  const [attempt, retryImport] = useState(0)
  const element = useRef<HTMLDivElement>(null)
  const instance = useRef<ReturnType<typeof makeMap> | undefined>(undefined)
  const handler = useRef(pick)
  handler.current = pick
  const latest = useRef(selection)
  latest.current = selection
  useEffect(() => {
    let closed = false
    void import('./PointMap')
      .then(({ makeMap }) => {
        if (closed) return
        const p = center(latest.current.site.cell_id)
        instance.current = makeMap(element.current!, p, (value) => handler.current(value), setStatus)
        showSelection(instance.current, latest.current)
      })
      .catch(() => {
        if (!closed) setStatus('unavailable')
      })
    return () => {
      closed = true
      instance.current?.close()
      instance.current = undefined
    }
  }, [attempt])
  useEffect(() => {
    if (instance.current) showSelection(instance.current, selection)
  }, [selection])
  function retry() {
    if (instance.current) {
      element.current?.focus({ preventScroll: true })
      instance.current.retry()
    } else {
      setStatus('loading')
      retryImport((n) => n + 1)
    }
  }
  return { element, status, retry }
}

export function MapPicker({
  initial,
  onPick,
  flow_id,
}: {
  initial: Site
  onPick: (value: Site, method: Method) => void
  flow_id: string
}) {
  const [selection, setSelection] = useState<Selection>({ site: initial })
  const { site } = selection
  const [query, write] = useState(() => {
    const p = center(initial.cell_id)
    return p ? display(p) : ''
  })
  const [error, fail] = useState('')
  const map = useAreaMap(selection, (p) => update(p, 'map'))
  const mapUnavailable = map.status === 'unavailable'
  const description = useId()
  const [pending, wait] = useState(false)
  const [gpsProblem, setGpsProblem] = useState('')
  useEffect(() => {
    if (error) track('error_view', { flow_id, stage: 'map', error_code: 'invalid' })
  }, [error, flow_id])
  useEffect(() => {
    if (mapUnavailable) track('error_view', { flow_id, stage: 'map', error_code: 'unavailable' })
  }, [mapUnavailable, flow_id])
  useEffect(() => {
    if (gpsProblem) track('error_view', { flow_id, stage: 'map', error_code: 'unavailable' })
  }, [gpsProblem, flow_id])
  const generation = useRef(0)
  const confirm = useRef<HTMLButtonElement>(null)
  useEffect(
    () => () => {
      generation.current++
    },
    [],
  )
  const point = center(site.cell_id)
  const keptPoint = !!point && !!gpsProblem
  const guide = !point
    ? 'Укажите точку или координаты.'
    : selection.pin
      ? 'Сохраним только район участка.'
      : 'Метка в центре района.'
  const available = window.isSecureContext && !!navigator.geolocation
  function update(p: Point | undefined, method: MapMethod, raw?: string) {
    generation.current++
    wait(false)
    setGpsProblem('')
    const next = p && siteForPoint(p)
    const coarse = next && center(next.cell_id)
    const pin = next && method !== 'geolocation' ? p : undefined
    setSelection({
      site: next ?? { cell_id: '' },
      pin,
      method,
    })
    fail(method !== 'manual' && !next ? outside : '')
    write(raw ?? (pin ? display(pin, 5) : coarse ? display(coarse) : ''))
  }
  function validateInput() {
    // Набор первой цифры — ещё не ошибка. Проверяем при выходе из поля или по Enter.
    if (selection.method === 'manual' && query.trim() && !point) {
      fail(parsePoint(query) ? outside : invalid)
    }
  }
  function findMe() {
    if (!available || pending) return
    const ticket = ++generation.current
    wait(true)
    fail('')
    setGpsProblem('')
    function reject(denied: boolean) {
      if (ticket !== generation.current) return
      wait(false)
      // Отказ в доступе не отменяет уже выбранное место и не меняет его источник.
      setGpsProblem(denied ? 'Нет доступа к геолокации.' : 'Не удалось определить место.')
    }
    try {
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => {
          if (ticket === generation.current)
            update({ lat: coords.latitude, lng: coords.longitude }, 'geolocation')
        },
        (e) => reject(e.code === 1),
        { timeout: 10000, maximumAge: 60000, enableHighAccuracy: false },
      )
    } catch {
      reject(false)
    }
  }
  return (
    <section className="geo ym-hide-content">
      <div className="geo-nav">
        <div className="geo-guide">
          <span role="status">
            {mapUnavailable ? (
              <>
                Карта не загрузилась.
                {keptPoint && (
                  <span className="geo-error">
                    <br />
                    Нет геолокации.
                  </span>
                )}
              </>
            ) : map.status === 'loading' && !keptPoint ? (
              'Загружаем карту…'
            ) : (
              <>
                <span className={keptPoint ? 'geo-touch geo-error' : 'geo-touch'}>
                  {keptPoint ? gpsProblem : guide}
                </span>
                <span className="geo-keys">Стрелки — двигать, Enter — выбрать.</span>
              </>
            )}
          </span>
          {mapUnavailable && (
            <button
              type="button"
              className="geo-retry"
              onClick={map.retry}
              aria-label="Повторить загрузку карты"
            >
              <RotateCw size={16} />
              Повторить
            </button>
          )}
        </div>
        {available && (
          <button
            type="button"
            className="geo-locate"
            onClick={findMe}
            disabled={pending}
            aria-busy={pending}
          >
            {pending ? <LoaderCircle size={17} className="spin" /> : <LocateFixed size={17} />}
            Моё местоположение
          </button>
        )}
      </div>
      <div
        className="geo-window"
        ref={map.element}
        role="region"
        aria-label="Выбор района. Стрелки перемещают карту, Enter выбирает центр."
        aria-busy={map.status === 'loading'}
      />
      <label className="geo-entry">
        Координаты
        <input
          className="ym-disable-keys"
          type="text"
          enterKeyHint="done"
          autoComplete="off"
          spellCheck={false}
          placeholder="55.75, 37.62"
          maxLength={64}
          value={query}
          aria-describedby={description}
          aria-invalid={!!error && selection.method === 'manual'}
          onBlur={validateInput}
          onChange={(e) => update(parsePoint(e.target.value), 'manual', e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              e.stopPropagation()
              validateInput()
              if (!confirm.current?.disabled) confirm.current?.focus()
            }
          }}
        />
      </label>
      <div className="geo-summary">
        <div id={description} role="status" aria-live="polite" data-measure={outside}>
          {pending ? (
            <span>Определяем место…</span>
          ) : error ? (
            <span className="geo-error">{error}</span>
          ) : point ? (
            <strong data-picked={selection.method === 'map' || undefined}>
              <GuideArt key={site.cell_id} step={0} />
              {siteTitle(site)}
            </strong>
          ) : gpsProblem ? (
            <span className="geo-error">{gpsProblem} Укажите точку вручную.</span>
          ) : query.trim() ? (
            <span>Введите широту и долготу через запятую.</span>
          ) : (
            <span>{mapUnavailable ? 'Введите координаты вручную.' : 'Сохраним только район участка.'}</span>
          )}
        </div>
        <button
          ref={confirm}
          type="button"
          className="primary"
          disabled={!point || pending || !!error}
          onClick={() => onPick(site, selection.method ?? 'map')}
        >
          <Check size={18} />
          Выбрать место
        </button>
      </div>
    </section>
  )
}
