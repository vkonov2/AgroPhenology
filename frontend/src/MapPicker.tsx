import { useEffect, useRef, useState } from 'react'
import { Check, LocateFixed, MapPin } from 'lucide-react'
import { center, locate, parsePoint, siteTitle, type Point, type Site } from './geo'
import type { makeMap } from './PointMap'
import { track, type Method } from './analytics'
import './map.css'

const outside = 'Точка вне зоны. Выберите место в средней полосе России.'
const invalid = 'Введите широту и долготу, например 55.75, 37.62.'
const display = (p: Point, digits = 2) => p.lat.toFixed(digits) + ', ' + p.lng.toFixed(digits)

// Точка живёт только в открытом диалоге. В форму передаём только site.
type Selection = { site: Site; pin?: Point; fromMap?: boolean }
function showSelection(map: ReturnType<typeof makeMap>, { site, pin, fromMap }: Selection) {
  map.show(center(site.cell_id), pin, fromMap)
}

function AreaMap({
  selection,
  pick,
  unavailable,
}: {
  selection: Selection
  pick: (p: Point) => void
  unavailable: (value: boolean) => void
}) {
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
        instance.current = makeMap(element.current!, p, (value) => handler.current(value), unavailable)
        showSelection(instance.current, latest.current)
      })
      .catch(() => {
        if (!closed) unavailable(true)
      })
    return () => {
      closed = true
      instance.current?.close()
      instance.current = undefined
    }
  }, [unavailable])
  useEffect(() => {
    if (instance.current) showSelection(instance.current, selection)
  }, [selection])
  return (
    <div
      className="geo-window"
      ref={element}
      role="region"
      aria-label="Выбор района. Стрелки перемещают карту, Enter выбирает центр."
    />
  )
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
  const [mapUnavailable, setMapUnavailable] = useState(false)
  const [pending, wait] = useState(false)
  const method = useRef<Method>('map')
  useEffect(() => {
    if (error) track('error_view', { flow_id, stage: 'map', error_code: 'invalid' })
  }, [error, flow_id])
  useEffect(() => {
    if (mapUnavailable) track('error_view', { flow_id, stage: 'map', error_code: 'unavailable' })
  }, [mapUnavailable, flow_id])
  const generation = useRef(0)
  const confirm = useRef<HTMLButtonElement>(null)
  useEffect(
    () => () => {
      generation.current++
    },
    [],
  )
  const id = site.cell_id
  const point = center(id)
  const available = window.isSecureContext && !!navigator.geolocation
  function update(p: Point | undefined, source: 'map' | 'input' | 'gps', raw?: string) {
    generation.current++
    wait(false)
    method.current = source === 'input' ? 'manual' : source === 'gps' ? 'geolocation' : 'map'
    const next = p ? locate(p) : undefined
    const coarse = next && center(next)
    const pin = next && source !== 'gps' ? p : undefined
    setSelection({
      site: next && initial.cell_id === next ? initial : { cell_id: next ?? '' },
      pin,
      fromMap: source === 'map',
    })
    fail(!p ? (raw?.trim() ? invalid : '') : !next ? outside : '')
    write(raw ?? (pin ? display(pin, 5) : coarse ? display(coarse) : ''))
  }
  function findMe() {
    if (!available || pending) return
    const ticket = ++generation.current
    wait(true)
    fail('')
    function reject(denied: boolean) {
      if (ticket !== generation.current) return
      wait(false)
      setSelection({ site: { cell_id: '' } })
      write('')
      fail(
        denied
          ? 'Нет разрешения на геолокацию. Укажите точку вручную.'
          : 'Не удалось определить место. Повторите попытку или укажите точку вручную.',
      )
    }
    try {
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => {
          if (ticket === generation.current) update({ lat: coords.latitude, lng: coords.longitude }, 'gps')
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
        <p role="status" className="geo-guide">
          {mapUnavailable ? 'Карта не загрузилась.' : 'Укажите точку или координаты.'}
        </p>
        {available && (
          <button type="button" className="geo-locate" onClick={findMe} disabled={pending}>
            <LocateFixed size={17} />
            {pending ? 'Определяем…' : 'Моё местоположение'}
          </button>
        )}
      </div>
      <AreaMap selection={selection} pick={(p) => update(p, 'map')} unavailable={setMapUnavailable} />
      <label className="geo-entry">
        Координаты
        <input
          className="ym-disable-keys"
          type="text"
          autoComplete="off"
          spellCheck={false}
          placeholder="55.75, 37.62"
          maxLength={64}
          value={query}
          onChange={(e) => update(parsePoint(e.target.value), 'input', e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              e.stopPropagation()
              if (!confirm.current?.disabled) confirm.current?.focus()
            }
          }}
        />
      </label>
      <div className="geo-summary">
        <div role="status" aria-live="polite">
          {pending ? (
            <span>Определяем место…</span>
          ) : error ? (
            <span className="geo-error">{error}</span>
          ) : point ? (
            <strong>
              <MapPin size={17} />
              {siteTitle(site)}
            </strong>
          ) : (
            <span>{mapUnavailable ? 'Введите координаты вручную.' : 'Сохраним только район участка.'}</span>
          )}
        </div>
        <button
          ref={confirm}
          type="button"
          className="primary"
          disabled={!point || pending || !!error}
          onClick={() => onPick(site, method.current)}
        >
          <Check size={18} />
          Выбрать место
        </button>
      </div>
    </section>
  )
}
