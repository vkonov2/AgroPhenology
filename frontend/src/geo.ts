import data from '../../docs/dacha-mvp/fixtures/central-russia.json' with { type: 'json' }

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
const groups = new Map<string, typeof towns>()
for (const town of towns) {
  const group = groups.get(town.cell_id)
  if (group) group.push(town)
  else groups.set(town.cell_id, [town])
}

const nearest = (point: Point, candidates: typeof towns) =>
  candidates.reduce((a, b) => (distance(point, a) <= distance(point, b) ? a : b))

// Первый город ячейки сохраняет прежний ключ. Индекс соседнего нужен только для местной подписи.
function townSite(town: (typeof towns)[number]): Site {
  const { cell_id } = town
  return groups.get(cell_id)?.[0] === town ? { cell_id } : { cell_id, town: town.index }
}

export function siteForPoint(point: Point): Site | undefined {
  const cell_id = locate(point)
  if (!cell_id) return
  // В одной ячейке могут находиться, например, и Химки, и Долгопрудный.
  // Определяем подпись до удаления координат, не меняя расчётный район.
  const group = groups.get(cell_id)
  return group ? townSite(nearest(point, group)) : { cell_id }
}

export const siteKey = (site: Site) =>
  site.town === undefined ? site.cell_id : site.cell_id + ':' + site.town
export const siteOf = (key: string): Site => {
  const [cell_id, n] = key.split(':')
  return n !== undefined && towns[Number(n)]?.cell_id === cell_id ? { cell_id, town: Number(n) } : { cell_id }
}
export function siteTitle(site: Site) {
  if (site.town !== undefined && towns[site.town]?.cell_id === site.cell_id) return towns[site.town].title
  const town = groups.get(site.cell_id)?.[0]
  if (town) return town.title
  const p = center(site.cell_id)
  if (!p) return ''
  return 'Ориентир — ' + nearest(p, towns).title
}
export const cities = towns.map((t) => ({ value: siteKey(townSite(t)), label: t.title, region: t.region }))

const degree = '([+-]?\\d{1,3}(?:[.,]\\d{1,14})?)\\s*°?'
const separator = '(?:\\s*[,;]\\s*|\\s+)'
const prefix = new RegExp('^([NE])\\s*' + degree + separator + '([NE])\\s*' + degree + '$')
const suffix = new RegExp('^' + degree + '\\s*([NE])' + separator + degree + '\\s*([NE])$')
// Если дроби записаны через запятую, у разделителя пары нужен пробел или точка с запятой.
const pair = new RegExp('^' + degree + '(?:\\s*;\\s*|,\\s+|\\s+)' + degree + '$')
const dotted = '([+-]?\\d{1,3}(?:[.]\\d{1,14})?)\\s*°?'
const compact = new RegExp('^' + dotted + '\\s*,' + dotted + '$')
const numeric = (text: string) => Number(text.replace(',', '.'))

export function parsePoint(text: string): Point | undefined {
  let value = text.trim().toUpperCase()
  if (value.startsWith('(') && value.endsWith(')')) value = value.slice(1, -1).trim()
  value = value.replace(/С\.?\s*Ш\.?/g, 'N').replace(/В\.?\s*Д\.?/g, 'E')
  // Сводим N55 E37 к 55N 37E. Переставляем оси только при двух явных подписях.
  const marked = suffix.exec(value.replace(prefix, '$2$1 $4$3'))
  if (marked) {
    const [, first, axis, second, other] = marked
    if (axis === other || first.startsWith('-') || second.startsWith('-')) return
    return axis === 'N'
      ? { lat: numeric(first), lng: numeric(second) }
      : { lat: numeric(second), lng: numeric(first) }
  }
  const result = pair.exec(value) ?? compact.exec(value)
  if (result) return { lat: numeric(result[1]), lng: numeric(result[2]) }
}
