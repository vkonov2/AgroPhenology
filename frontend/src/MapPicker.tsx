import { useEffect, useRef, useState } from 'react'
import { Check, LocateFixed, MapPin } from 'lucide-react'
import { center, locate, parsePoint, siteTitle, type Point, type Site } from './geo'
import type { makeMap } from './PointMap'
import './map.css'

const outside = 'Точка вне зоны. Выберите место в средней полосе России.'
const invalid = 'Введите широту и долготу, например 55.75, 37.62.'
const display = (p: Point) => p.lat.toFixed(2) + ', ' + p.lng.toFixed(2)

function AreaMap({ id, pick }: { id: string; pick: (p: Point) => void }) {
  const element = useRef<HTMLDivElement>(null)
  const instance = useRef<ReturnType<typeof makeMap> | undefined>(undefined)
  const [error, fail] = useState(false)
  const handler = useRef(pick)
  handler.current = pick
  const latest = useRef(id)
  latest.current = id
  useEffect(() => {
    let closed = false
    void import('./PointMap')
      .then(({ makeMap }) => {
        if (closed) return
        const p = center(latest.current)
        instance.current = makeMap(element.current!, p, (value) => handler.current(value), fail)
        instance.current.show(p)
      })
      .catch(() => {
        if (!closed) fail(true)
      })
    return () => {
      closed = true
      instance.current?.close()
      instance.current = undefined
    }
  }, [])
  useEffect(() => {
    instance.current?.show(center(id))
  }, [id])
  return (
    <>
      <div
        className="geo-window"
        ref={element}
        role="region"
        aria-label="Выбор района. Стрелки перемещают карту, Enter выбирает центр."
      />
      {error && (
        <span role="status">
          Карта не загрузилась. Введите координаты или выберите город в основной форме.
        </span>
      )}
    </>
  )
}

export function MapPicker({ initial, onPick }: { initial: Site; onPick: (value: Site) => void }) {
  const [site, setSite] = useState(initial)
  const [query, write] = useState(() => {
    const p = center(initial.cell_id)
    return p ? display(p) : ''
  })
  const [error, fail] = useState('')
  const [pending, wait] = useState(false)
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
  function update(p: Point | undefined, raw?: string) {
    generation.current++
    wait(false)
    const next = p ? locate(p) : undefined
    const coarse = next && center(next)
    setSite(next && initial.cell_id === next ? initial : { cell_id: next ?? '' })
    fail(!p ? (raw?.trim() ? invalid : '') : !next ? outside : '')
    write(raw ?? (coarse ? display(coarse) : ''))
  }
  function findMe() {
    if (!available || pending) return
    const ticket = ++generation.current
    wait(true)
    fail('')
    function reject(denied: boolean) {
      if (ticket !== generation.current) return
      wait(false)
      setSite({ cell_id: '' })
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
          if (ticket === generation.current) update({ lat: coords.latitude, lng: coords.longitude })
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
        <p className="geo-guide">Нажмите на карту или введите координаты.</p>
        {available && (
          <button type="button" className="geo-locate" onClick={findMe} disabled={pending}>
            <LocateFixed size={17} />
            {pending ? 'Определяем…' : 'Моё местоположение'}
          </button>
        )}
      </div>
      <AreaMap id={id} pick={(p) => update(p)} />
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
          onChange={(e) => update(parsePoint(e.target.value), e.target.value)}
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
            <span>Сохраним только район участка.</span>
          )}
        </div>
        <button
          ref={confirm}
          type="button"
          className="primary"
          disabled={!point || pending || !!error}
          onClick={() => onPick(site)}
        >
          <Check size={18} />
          Выбрать место
        </button>
      </div>
    </section>
  )
}
