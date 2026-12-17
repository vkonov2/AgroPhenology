import * as L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { bounds, rings, type Point } from './geo'

export function makeMap(
  el: HTMLElement,
  start: Point | undefined,
  pick: (p: Point) => void,
  unavailable: (bad: boolean) => void,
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
    if (!layer.isLoading()) unavailable(!hasTile(map.getCenter()))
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
      unavailable(false)
      pick(p)
    } else if (!layer.isLoading()) unavailable(true)
  }
  map.on('click', (e: L.LeafletMouseEvent) => select(e.latlng))
  map.on('keydown', (e: L.LeafletKeyboardEvent) => {
    if (e.originalEvent.key === 'Enter' && e.originalEvent.target === el) {
      e.originalEvent.preventDefault()
      select(map.getCenter())
    }
  })
  const observer = new ResizeObserver(() => map.invalidateSize({ animate: false }))
  observer.observe(el)
  return {
    show(cell: Point | undefined, pin?: Point, keepView = false) {
      marker.clearLayers()
      if (!cell) return
      const { lat, lng } = cell
      const box: L.LatLngBoundsLiteral = [
        [Math.max(south, lat - 0.05), Math.max(west, lng - 0.075)],
        [Math.min(north, lat + 0.05), Math.min(east, lng + 0.075)],
      ]
      L.rectangle(box, { color: '#125d3f', weight: 2, fillOpacity: 0.15, interactive: false }).addTo(marker)
      // Рамка обозначает район расчёта. Метка остаётся в выбранной точке.
      L.circleMarker(pin ?? cell, {
        color: '#fff',
        weight: 3,
        fillColor: '#12643d',
        fillOpacity: 1,
        radius: 9,
        interactive: false,
      }).addTo(marker)
      if (!keepView) map.setView(pin ?? cell, Math.max(map.getZoom(), 9), { animate: false })
    },
    close() {
      observer.disconnect()
      map.remove()
    },
  }
}
