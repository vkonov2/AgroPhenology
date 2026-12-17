import data from '../../docs/dacha-mvp/fixtures/central-russia.json'

export type Point = { lat: number; lng: number }
export type Site = { cell_id: string; town?: number }
const anchors = new Map([
  ['ru_29_46', 'mo_01'],
  ['ru_21_58', 'mo_02'],
  ['ru_33_50', 'mo_03'],
])
const codes = new Map([...anchors].map(([cell, id]) => [id, cell]))
export const bounds = { south: 53, north: 57, west: 30, east: 60 }
export const rings = data.rings
export function inside({ lat, lng }: Point) {
  if (!(lat >= bounds.south && lat <= bounds.north && lng >= bounds.west && lng <= bounds.east)) return false
  let within = false
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [x, y] = ring[i],
        [x0, y0] = ring[j]
      if (y > lat !== y0 > lat && lng < ((x0 - x) * (lat - y)) / (y0 - y) + x) within = !within
    }
  }
  return within
}
const pointAt = (i: number, j: number) => ({ lat: (530 + i) / 10, lng: (3000 + 15 * j) / 100 })
export function center(id: string): Point | undefined {
  if (typeof id !== 'string' || anchors.has(id)) return
  const match = /^ru_(0|[1-9]\d?)_(0|[1-9]\d{0,2})$/.exec(codes.get(id) ?? id)
  if (!match) return
  const p = pointAt(Number(match[1]), Number(match[2]))
  return inside(p) ? p : undefined
}
const distance = (a: Point, b: Point) =>
  (a.lat - b.lat) ** 2 + ((a.lng - b.lng) * Math.cos((a.lat * Math.PI) / 180)) ** 2

// Проверяем исходную точку до округления. У границы центр может попасть в соседнюю страну.
export function locate(point: Point): string | undefined {
  if (!inside(point)) return
  const row = Math.round(point.lat * 10) - 530
  const column = Math.round((point.lng * 100 - 3000) / 15)
  let id = 'ru_' + row + '_' + column
  if (!inside(pointAt(row, column))) {
    let min = Infinity
    for (let i = row - 1; i <= row + 1; i++)
      for (let j = column - 1; j <= column + 1; j++) {
        const p = pointAt(i, j)
        if (inside(p) && distance(point, p) < min) {
          min = distance(point, p)
          id = 'ru_' + i + '_' + j
        }
      }
    if (!Number.isFinite(min)) return
  }
  return anchors.get(id) ?? id
}

const towns = (data.towns as [string, string, number, number][]).map(([title, region, lat, lng], index) => {
  const cell_id = locate({ lat, lng })
  if (!cell_id) throw new Error('Проверьте координаты города в справочнике')
  return { title, region, lat, lng, cell_id, index }
})
const first = new Map<string, (typeof towns)[number]>()
for (const town of towns) if (!first.has(town.cell_id)) first.set(town.cell_id, town)

// Несколько городов могут делить ячейку. Номер второго города используется только для подписи.
export const siteKey = (site: Site) =>
  site.town === undefined ? site.cell_id : site.cell_id + ':' + site.town
export const siteOf = (key: string): Site => {
  const [cell_id, n] = key.split(':')
  return n !== undefined && towns[Number(n)]?.cell_id === cell_id ? { cell_id, town: Number(n) } : { cell_id }
}
export function siteTitle(site: Site) {
  if (site.town !== undefined && towns[site.town]?.cell_id === site.cell_id) return towns[site.town].title
  const town = first.get(site.cell_id)
  if (town) return town.title
  const p = center(site.cell_id)
  if (!p) return ''
  const nearest = towns.reduce((a, b) => (distance(p, a) < distance(p, b) ? a : b))
  return 'Вблизи г. ' + nearest.title
}
export const cities = towns.map((t) => {
  const key = first.get(t.cell_id) === t ? t.cell_id : siteKey({ cell_id: t.cell_id, town: t.index })
  return { value: key, label: t.title, region: t.region }
})

const decimal = '[+-]?\\d{1,3}(?:[.]\\d{1,14})?'
const pair = new RegExp('^(' + decimal + ')(?:\\s*[,;]\\s*|\\s+)(' + decimal + ')$')
export function parsePoint(text: string): Point | undefined {
  let value = text.trim()
  let reverse = false
  if (/^https?:/i.test(value)) {
    let url: URL
    try {
      url = new URL(value)
    } catch {
      return
    }
    if (
      !/^(?:www\.|m\.)?yandex\.(?:ru|com|by|kz)$/.test(url.hostname) ||
      !/^\/(maps|map-widget)(\/|$)/.test(url.pathname)
    )
      return
    const selected = url.searchParams.get('whatshere[point]') ?? url.searchParams.get('pt')
    // ll — центр экрана. Для коротких ссылок и карточек объектов он может отличаться от метки.
    if (
      !selected &&
      (url.pathname !== '/maps/' || url.searchParams.has('mode') || url.searchParams.has('text'))
    )
      return
    value = (selected ?? url.searchParams.get('ll') ?? '').split(',').slice(0, 2).join(',')
    reverse = true
  } else if (/^\d+,\d+[;\s]+\d+,\d+$/.test(value)) value = value.replaceAll(',', '.')
  const result = pair.exec(value)
  if (!result) return
  const [a, b] = [Number(result[1]), Number(result[2])]
  return reverse ? { lat: b, lng: a } : { lat: a, lng: b }
}
