import * as L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { bounds, rings, type Point } from './geo'

export type MapStatus = 'loading' | 'ready' | 'unavailable'

export function makeMap(
  el: HTMLElement,
  start: Point | undefined,
  pick: (p: Point) => void,
  status: (value: MapStatus) => void,
) {
  const { south, west, north, east } = bounds
  const area: L.LatLngBoundsLiteral = [
    [south, west],
    [north, east],
  ]
  const map = L.map(el, {
    minZoom: 5,
    maxZoom: 13,
    maxBounds: L.latLngBounds(area).pad(0.15),
    maxBoundsViscosity: 1,
    zoomAnimation: false,
    fadeAnimation: false,
    inertia: false,
    doubleClickZoom: false,
    attributionControl: false,
    zoomControl: false,
  })
  L.control.attribution({ prefix: false }).addTo(map)
  L.control.zoom({ zoomInTitle: 'Приблизить', zoomOutTitle: 'Отдалить' }).addTo(map)
  map.setView(start ?? [55.76, 37.62], start ? 10 : 7)
  const layer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution:
      '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>',
    referrerPolicy: 'origin',
    noWrap: true,
    keepBuffer: 1,
    updateWhenIdle: true,
  })
  // Leaflet хранит тайлы соседних экранов. Проверяем именно текущий масштаб и точку клика.
  const loaded = new Set<string>()
  const key = ({ x, y, z }: L.Coords) => [z, x, y].join('/')
  function hasTile(p: L.LatLng) {
    const zoom = map.getZoom()
    const tile = map.project(p, zoom).unscaleBy(layer.getTileSize()).floor()
    return loaded.has([zoom, tile.x, tile.y].join('/'))
  }
  function checkView() {
    if (hasTile(map.getCenter())) status('ready')
    else status(layer.isLoading() ? 'loading' : 'unavailable')
  }
  layer.on('tileload', (e: L.TileEvent) => loaded.add(key(e.coords)))
  layer.on('tileunload', (e: L.TileEvent) => loaded.delete(key(e.coords)))
  layer.on('load', checkView).addTo(map)
  map.on('moveend', checkView)

  const world: L.LatLngTuple[] = [
    [-85, -180],
    [-85, 180],
    [85, 180],
    [85, -180],
  ]
  const shade = { interactive: false, stroke: false, fillColor: '#34493e', fillOpacity: 0.34 }
  L.polygon(
    [
      world,
      [
        [south, west],
        [north, west],
        [north, east],
        [south, east],
      ],
    ],
    shade,
  ).addTo(map)
  L.polygon([world, ...rings.map((r) => r.map(([x, y]): L.LatLngTuple => [y, x]))], shade).addTo(map)
  L.rectangle(area, { interactive: false, color: '#236f4b', weight: 2, fill: false, dashArray: '6 6' }).addTo(
    map,
  )
  const marker = L.layerGroup().addTo(map)
  function select(p: L.LatLng) {
    if (hasTile(p)) {
      status('ready')
      pick(p)
    } else status(layer.isLoading() ? 'loading' : 'unavailable')
  }
  map.on('click', (e: L.LeafletMouseEvent) => select(e.latlng))
  // Leaflet фокусирует карту и при касании. :focus-visible при этом может
  // остаться включённым. Учитываем и Tab с соседней кнопки, и смену способа ввода.
  const dialog = el.closest('dialog') ?? el
  const input = new AbortController()
  const capture = { capture: true, passive: true, signal: input.signal }
  const pointer = () => el.removeAttribute('data-keyboard')
  dialog.addEventListener('keydown', () => el.setAttribute('data-keyboard', ''), capture)
  dialog.addEventListener('pointerdown', pointer, capture)
  dialog.addEventListener('wheel', pointer, capture)
  const arrows: Record<string, L.PointTuple> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  }
  map.on('keydown', (e: L.LeafletKeyboardEvent) => {
    const key = e.originalEvent
    if (key.target !== el || key.ctrlKey || key.altKey || key.metaKey) return
    if (key.key === 'Enter') {
      key.preventDefault()
      select(map.getCenter())
    } else if (Object.hasOwn(arrows, key.key)) {
      // Анимация Leaflet продолжается после быстрого Enter и сдвигает метку от центра.
      // Сохраняем шаг карты, Shift и ограничения области, но завершаем сдвиг сразу.
      L.DomEvent.stop(key)
      const step = (map.options.keyboardPanDelta ?? 80) * (key.shiftKey ? 3 : 1)
      const offset = L.point(arrows[key.key]).multiplyBy(step)
      map.panTo(map.unproject(map.project(map.getCenter()).add(offset)), { animate: false })
    }
  })
  const observer = new ResizeObserver(() => map.invalidateSize({ animate: false }))
  observer.observe(el)
  return {
    retry() {
      // Перезапрашиваем только подложку. Оставляем масштаб, центр и метку на месте.
      status('loading')
      layer.redraw()
    },
    show(cell: Point | undefined, pin?: Point, keepView = false) {
      marker.clearLayers()
      if (!cell) return
      const { lat, lng } = cell
      const box: L.LatLngBoundsLiteral = [
        [Math.max(south, lat - 0.05), Math.max(west, lng - 0.075)],
        [Math.min(north, lat + 0.05), Math.min(east, lng + 0.075)],
      ]
      L.rectangle(box, { color: '#125d3f', weight: 2, fillOpacity: 0.15, interactive: false }).addTo(marker)
      // Only a new tap/click gets a ripple. Never animate the actual pin,
      // recenter the map or add a second focus target to the keyboard crosshair.
      const position = pin ?? cell
      if (keepView && !el.hasAttribute('data-keyboard')) {
        const ripple = L.circleMarker(position, {
          className: 'plot-ripple',
          radius: 11,
          color: '#146548',
          weight: 2,
          fill: false,
          interactive: false,
        }).addTo(marker)
        const effect = ripple.getElement()?.getAnimations()[0]
        const clear = () => marker.removeLayer(ripple)
        if (effect) void effect.finished.then(clear, clear)
        else clear()
      }
      L.circleMarker(position, {
        className: 'plot-pin',
        color: '#fff',
        weight: 3,
        fillColor: '#12643d',
        fillOpacity: 1,
        radius: 9,
        interactive: false,
      }).addTo(marker)
      L.circleMarker(position, {
        className: 'plot-center',
        stroke: false,
        fillColor: '#fff',
        fillOpacity: 1,
        radius: 2.5,
        interactive: false,
      }).addTo(marker)
      if (!keepView) map.setView(position, Math.max(map.getZoom(), 9), { animate: false })
    },
    close() {
      input.abort()
      observer.disconnect()
      map.remove()
    },
  }
}
