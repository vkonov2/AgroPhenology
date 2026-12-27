import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import type { Forecast, Week } from './api'
import {
  abbreviations,
  covers,
  firstSignal,
  monthOf,
  months,
  pretty,
  signal,
  periodLabel,
  withinSeason,
  type Interval,
} from './dates'

export const seasonWithoutSignals = (f: Forecast) =>
  f.weeks.every((w) => w.level === 'insufficient')
    ? 'Для сводки не хватает наблюдений'
    : 'В доступные недели сигналов не было'

// Unlike the calendar grid, a season summary counts the week spanning two
// months only once. Its Monday determines the group and the jump target.
function SeasonChart({
  weeks,
  coverage,
  date,
  jump,
}: {
  weeks: Week[]
  coverage?: Interval
  date: string
  jump: (date: string) => void
}) {
  if (!weeks.length) return null
  const byMonth = new Map<number, Week[]>()
  for (const week of weeks) {
    const key = monthOf(week.start)
    if (!byMonth.has(key)) byMonth.set(key, [])
    byMonth.get(key)!.push(week)
  }
  const included = weeks.filter((w) => withinSeason(w, coverage))
  const outside = weeks.length - included.length
  const hits = included.filter(signal).length
  const missing = included.filter((w) => w.level === 'insufficient').length
  const none = included.length - hits - missing
  const inPeriod = !coverage || covers(coverage, date)
  return (
    <div className="season-overview" role="group" aria-label="Обзор по понедельникам">
      <div className="season-chart">
        {[...byMonth].map(([month, group]) => {
          const visible = group.filter((w) => withinSeason(w, coverage))
          const target = firstSignal(visible) ?? visible.find((w) => w.level === 'insufficient') ?? visible[0]
          const go = (target && withinSeason(target, coverage)?.start) ?? group[0].start
          const current = inPeriod && group.some((w) => covers(w, date))
          const summary =
            '. Недель с сигналом — ' +
            visible.filter(signal).length +
            ', без оценки — ' +
            visible.filter((w) => w.level === 'insufficient').length +
            (visible.length < group.length ? ', вне расчёта — ' + (group.length - visible.length) : '') +
            '. Перейти к ' +
            pretty(go)
          return (
            <button
              type="button"
              key={month}
              aria-label={abbreviations[month - 1] + summary}
              aria-description={months[month - 1] + ' 2027'}
              title={months[month - 1] + summary}
              aria-current={current ? 'true' : undefined}
              onClick={() => jump(go)}
            >
              <span className="season-marks" aria-hidden>
                {group.map((w) => (
                  <i
                    key={w.start}
                    data-mark={withinSeason(w, coverage) ? w.level : 'outside'}
                    data-selected={(inPeriod && covers(w, date)) || undefined}
                  />
                ))}
              </span>
              {abbreviations[month - 1]}
            </button>
          )
        })}
      </div>
      <div className="season-key">
        <span>
          <b>
            <i data-mark="frequent" />
            {hits}
          </b>{' '}
          с сигналом
        </span>
        <span>
          <b>
            <i data-mark="none" />
            {none}
          </b>{' '}
          без сигнала
        </span>
        <span>
          <b>
            <i data-mark="insufficient" />
            {missing}
          </b>{' '}
          без оценки
        </span>
        {outside > 0 && (
          <span>
            <b>{outside}</b> вне расчёта
            <i data-mark="outside" />
          </span>
        )}
      </div>
    </div>
  )
}

export function SeasonOverview({
  forecast,
  date,
  showChart,
  compare,
  jump,
}: {
  forecast: Forecast
  date: string
  showChart: boolean
  compare: boolean
  jump: (date: string, details: boolean) => void
}) {
  const [frequentOnly, setFrequentOnly] = useState(false)
  const historical = forecast.mode === 'historical'
  const support = historical ? forecast.coverage : undefined
  const top = firstSignal(forecast.weeks)
  const firstDay = top && withinSeason(top, support)?.start
  const listedWeeks = forecast.weeks.flatMap((w) => {
    const part = withinSeason(w, support)
    return part && (signal(w) || w.level === 'insufficient') ? [{ w, part }] : []
  })
  const frequentCount = listedWeeks.filter(({ w }) => w.level === 'frequent').length
  const canFilter = historical && frequentCount > 0 && frequentCount < listedWeeks.length

  return (
    <>
      {showChart && (
        <SeasonChart
          weeks={forecast.weeks}
          coverage={support}
          date={date}
          jump={(date) => jump(date, false)}
        />
      )}
      {showChart && forecast.weeks.length > 0 && (
        <p className="season-note">
          Недели сгруппированы по понедельникам. Чем выше оранжевый столбик, тем чаще возникали условия для
          болезни в прошлые сезоны.{' '}
          {forecast.weeks.some((w) => w.level === 'insufficient' && withinSeason(w, support)) &&
            'Штриховка — недостаточно данных.'}
        </p>
      )}
      {historical && forecast.crop_id === 'strawberry' && (
        <p className="season-note">Учитывайте сигнал только во время цветения земляники.</p>
      )}
      {top && firstDay ? (
        <>
          {compare && (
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
                  aria-pressed={covers(part, date)}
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
    </>
  )
}
