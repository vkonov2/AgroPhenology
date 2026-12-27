import type { Week } from './api'

export const months = 'Январь Февраль Март Апрель Май Июнь Июль Август Сентябрь Октябрь Ноябрь Декабрь'.split(
  ' ',
)
export const abbreviations = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек']
const genitive = 'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(
  ' ',
)
const pad = (n: number) => String(n).padStart(2, '0')
export const monthOf = (iso: string) => Number(iso.slice(5, 7))
export const dayOf = (iso: string) => Number(iso.slice(8, 10))
export const weekdayOf = (iso: string) => (new Date(2027, monthOf(iso) - 1, dayOf(iso), 12).getDay() + 6) % 7
export const stamp = (month: number, day = 1) => `2027-${pad(month)}-${pad(day)}`
export const pretty = (iso: string) => dayOf(iso) + ' ' + genitive[monthOf(iso) - 1]
export function range(start: string, end: string) {
  if (start === end) return pretty(start)
  return monthOf(start) === monthOf(end)
    ? dayOf(start) + '–' + pretty(end)
    : pretty(start) + ' – ' + pretty(end)
}
// Civil dates only. A local noon avoids UTC day shifts, including when the browser is outside Moscow.
export function shift(iso: string, days: number) {
  const date = new Date(2027, monthOf(iso) - 1, dayOf(iso) + days, 12)
  return date.getFullYear() === 2027 ? stamp(date.getMonth() + 1, date.getDate()) : ''
}
export function rowsFor(month: number) {
  const start = weekdayOf(stamp(month))
  const count = new Date(2027, month, 0, 12).getDate()
  return Array.from({ length: Math.ceil((start + count) / 7) }, (_, r) =>
    Array.from({ length: 7 }, (_, i) => {
      const day = r * 7 + i - start + 1
      return day >= 1 && day <= count ? stamp(month, day) : ''
    }),
  )
}
export type Interval = Pick<Week, 'start' | 'end'>
// Grid lines are one-based. Only return the part inside this calendar month.
export function monthSlice(row: Interval, month: number) {
  const length = new Date(2027, month, 0, 12).getDate()
  const start = monthOf(row.start) < month ? 1 : dayOf(row.start)
  const end = monthOf(row.end) > month ? length : dayOf(row.end)
  return { length, start, end }
}
export const covers = (period: Interval, iso: string) => period.start <= iso && iso <= period.end

// Coverage limits which dates a weekly result describes. Keep the original
// Monday for event IDs, material lookup and the season chart.
export function withinSeason(week: Week, coverage?: Interval): Interval | undefined {
  if (!coverage) return week
  const start = week.start < coverage.start ? coverage.start : week.start
  const end = week.end > coverage.end ? coverage.end : week.end
  return start <= end ? { start, end } : undefined
}
export const periodLabel = (period: Interval) => range(period.start, period.end)
export const signal = (w: Week) => w.level !== 'insufficient' && w.level !== 'none'
export const levelText = {
  frequent: 'Частый сигнал',
  recurring: 'Повторяющийся сигнал',
  rare: 'Редкий сигнал',
  none: 'Сигналов не было',
  insufficient: 'Недостаточно данных',
}
export function firstSignal(weeks: Week[]) {
  return (
    weeks.find((w) => w.level === 'frequent') ??
    weeks.find((w) => w.level === 'recurring') ??
    weeks.find(signal)
  )
}
export function seasonCount(w: Week) {
  return `Сигнал в ${w.hits} из ${w.valid} сезонов`
}
export function riskAction(id: string) {
  return (
    'Рассчитать риск ' +
    (
      {
        potato: 'фитофтороза',
        tomato: 'фитофтороза',
        apple: 'парши',
        cucumber: 'пероноспороза',
        onion: 'пероноспороза',
        strawberry: 'серой гнили',
      } as Record<string, string>
    )[id]
  )
}
