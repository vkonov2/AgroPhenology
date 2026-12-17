import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  CircleHelp,
  Eye,
  Leaf,
  Minus,
  ShieldCheck,
  ShoppingBasket,
  Sprout,
  TriangleAlert,
} from 'lucide-react'
import {
  api,
  reason,
  track,
  type Week,
  type Forecast,
  type Disease,
  type Advice,
  type Crop,
  type Choice,
  type Period,
} from './api'
import { covers, levelText, pretty, range, seasonCount, shift, signal } from './dates'
import { archives } from './archives'
import { Busy, Dialog, Failure, openDialogFrom } from './shared'
import type { Layers } from './session'

function Sources({ links }: { links: string[] }) {
  return links.length ? (
    <div className="sources">
      Источники{' '}
      {links
        .filter((s) => s.startsWith('https://'))
        .map((href) => (
          <a key={href} href={href} target="_blank" rel="noopener noreferrer">
            {new URL(href).hostname}
            <ArrowUpRight size={14} />
          </a>
        ))}
    </div>
  ) : null
}
export function ArchiveSource({ f }: { f: Forecast }) {
  const [open, explain] = useState(false)
  const archive = archives.get(f.crop_id)
  if (!archive) return null
  const { model, weather, rule } = archive
  const point = f.weather_cell
  const degrees = new Intl.NumberFormat('ru', { maximumFractionDigits: 4 })
  return (
    <div className="archive-source">
      <span>
        Погода ·{' '}
        <a target="_blank" rel="noopener noreferrer" href={weather.href}>
          {weather.source}
          <ArrowUpRight size={14} />
        </a>
      </span>
      <button type="button" className="flat" aria-haspopup="dialog" onClick={openDialogFrom(explain)}>
        <CircleHelp size={16} />О модели {model}
      </button>
      {open && (
        <Dialog title="Как получена оценка" onClose={() => explain(false)}>
          <div className="signal-help">
            <h3>
              {model} · {weather.source}
            </h3>
            {rule ? (
              <>
                <p>{rule.method}</p>
                <p>
                  Это погодное правило. Оно не предсказывает дату обнаружения болезни. Точность для средней
                  полосы России пока не проверена.
                </p>
                <p>
                  Для каждого дня берём архив погоды с задержкой в два дня. Например, для 10 июля учитываем
                  данные по 8 июля включительно.
                </p>
              </>
            ) : (
              <p>
                Модель обучали на данных о полевых осмотрах в Латвии. Цель — предупредить о первой регистрации
                болезни за 3–10 дней. Модель учитывает дату и погоду прошлых дней. Точность для средней полосы
                России пока не проверена.
              </p>
            )}
            <p>
              Галочка означает, что в этом году хотя бы в один из дней выбранной недели модель дала сигнал.
            </p>
            {f.coverage && (
              <p>
                Период оценки — с {pretty(f.coverage.start)} по {pretty(f.coverage.end)}.
                {!rule && ' За его пределами нет примеров для обучения модели в этом календаре.'}
                {f.crop_id === 'apple' &&
                  ' В сентябре примеров мало. Сигналы могут повторяться много недель подряд.'}
              </p>
            )}
            {f.crop_id === 'potato' && (
              <p>
                В расчёте по Полякову за начало бутонизации условно принято 1 июля. На участке эта дата может
                отличаться.
              </p>
            )}
            <p>Шаг погодной сетки — {weather.grid}. Соседние участки могут получать одинаковый результат.</p>
            {point && (
              <p className="ym-hide-content">
                Точка погодной сетки — {degrees.format(point.lat)}° с. ш., {degrees.format(point.lng)}° в. д.
              </p>
            )}
            <p className="archive-versions">
              Версия модели · {f.model_version}
              <br />
              Версия данных · {f.data_version}
            </p>
            <button type="button" className="primary" onClick={() => explain(false)}>
              Понятно
            </button>
          </div>
        </Dialog>
      )}
    </div>
  )
}
function DiseaseInfo({ f }: { f: Forecast }) {
  const [d, put] = useState<Disease>()
  const [open, show] = useState(false)
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  async function lookup(retry = false) {
    if (busy) return
    if (open && !retry) {
      show(false)
      return
    }
    show(true)
    if (!retry) track('disease_open', f.crop_id, f.forecast_id)
    if (d) return
    wait(true)
    fail('')
    try {
      put(await api.disease(f.disease_id))
    } catch (e) {
      fail(reason(e))
      track('error_view', f.crop_id, f.forecast_id)
    } finally {
      wait(false)
    }
  }
  return (
    <div className="disease">
      <button
        className="disclosure"
        onClick={() => lookup()}
        aria-expanded={open}
        aria-busy={busy}
        aria-disabled={busy}
      >
        <BookOpen size={19} />О болезни{busy ? <Busy /> : <ChevronDown size={18} />}
      </button>
      {open && error && <Failure message={error} retry={() => lookup(true)} />}
      {open &&
        d &&
        (d.status === 'pending' ? (
          <p>Описание на проверке.</p>
        ) : (
          <div className="reveal">
            <h4>{d.title}</h4>
            <p>{d.summary}</p>
            {d.media.map((item) => (
              <figure key={item.src}>
                <img src={item.src} alt={item.alt} width="360" height="200" />
                <figcaption>
                  {item.credit} · {item.license}
                </figcaption>
              </figure>
            ))}
            <strong>На что обратить внимание</strong>
            <ul>
              {d.symptoms.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
            <Sources links={d.sources} />
          </div>
        ))}
    </div>
  )
}
function Observation({ advice, week }: { advice: Advice; week: Week }) {
  if (advice.status === 'pending') return <p>Проверенные сведения пока не добавлены</p>
  return (
    <div data-observation={week.start} tabIndex={-1} className="observation reveal">
      <h4>
        <Eye size={20} />
        Осмотр растений
      </h4>
      <p>
        <strong>{range(week.start, week.end)}.</strong> В эти даты условия повторялись в прошлые сезоны.
        Обратите внимание на изменения листьев и плодов.
      </p>
      {advice.actions.map((a) => (
        <p key={a}>{a}</p>
      ))}
      {!!advice.events.length && (
        <div className="added">
          <Check size={16} />
          Осмотр добавлен на {pretty(advice.events[0].start)}
        </div>
      )}
      <h4>Действующие вещества</h4>
      <p>{advice.active_substances.join(', ') || 'Проверенные сведения пока не добавлены'}</p>
      <Sources links={advice.sources} />
    </div>
  )
}
// One answer belongs to the visit. Closing the sheet, changing crop or
// crossing the desktop breakpoint must not create a second pending write.
export function useVisitInterest() {
  const [choice, confirm] = useState<Choice>()
  const [pending, setPending] = useState<Choice>()
  const [error, fail] = useState('')
  const [attempt, set] = useState<Choice>()
  const current = useRef<symbol | null>(null)
  const revision = useRef(0)
  function onRecalculation() {
    const before = revision.current
    const pending = !!current.current
    return (response: Response) => {
      // A receipt written locally after the calculation started wins over
      // the older response, even if the write has already finished.
      if (pending || before !== revision.current) return
      const value = response.headers.get('X-Visit-Choice')
      if (value === 'none') confirm(undefined)
      else if (value === 'interested' || value === 'later') confirm(value)
    }
  }
  const reset = useCallback((value?: Choice) => {
    revision.current++
    current.current = null
    setPending(undefined)
    fail('')
    set(undefined)
    confirm(value)
  }, [])
  async function respond(f: Forecast, value: Choice, retry = false) {
    if (current.current) return
    const token = (current.current = Symbol())
    revision.current++
    set(value)
    setPending(value)
    fail('')
    if (!retry) track('interest_click', f.crop_id, f.forecast_id)
    try {
      const receipt = await api.interest(f.forecast_id, value)
      if (current.current !== token) return
      if (!receipt.saved) throw new Error()
      confirm(receipt.choice)
    } catch (e) {
      if (current.current !== token) return
      fail(reason(e))
      track('error_view', f.crop_id, f.forecast_id)
    } finally {
      if (current.current === token) {
        current.current = null
        setPending(undefined)
      }
    }
  }
  return { choice, pending, error, attempt, respond, reset, onRecalculation }
}
export type VisitInterest = ReturnType<typeof useVisitInterest>
export function Interest({ f, state }: { f: Forecast; state: VisitInterest }) {
  const [editing, edit] = useState(false)
  const { choice, pending, error, attempt } = state
  const busy = !!pending
  function respond(value: Choice, retry = false) {
    edit(false)
    void state.respond(f, value, retry)
  }
  return (
    <section className="interest card" aria-live="polite">
      {choice && !editing && !busy && !error ? (
        <>
          <h3>
            <Check />
            Ответ сохранён
          </h3>
          <p>{choice === 'interested' ? 'Хочу попробовать в сезоне' : 'Пока нет'}</p>
          <button className="flat" onClick={() => edit(true)}>
            Изменить ответ
          </button>
        </>
      ) : (
        <>
          <h3>Хотите попробовать сервис в сезоне 2027 года?</h3>
          <div className="interest-buttons">
            <button disabled={busy} onClick={() => respond('interested')} className="secondary">
              {busy && attempt === 'interested' ? <Busy /> : <Leaf size={17} />}Хочу попробовать в сезоне
            </button>
            <button disabled={busy} className="flat" onClick={() => respond('later')}>
              {busy && attempt === 'later' && <Busy />}Пока нет
            </button>
          </div>
          {error && attempt && <Failure message={error} retry={() => respond(attempt, true)} />}
        </>
      )}
    </section>
  )
}
function SeasonHistory({ w, f }: { w: Week; f: Forecast }) {
  const [explain, open] = useState(false)
  const demo = f.mode === 'demo'
  const rule = demo ? undefined : archives.get(f.crop_id)?.rule
  const seasons = [2022, 2023, 2024, 2025, 2026]
  const list = (years: number[]) => new Intl.ListFormat('ru').format(years.map(String))
  const known = seasons.filter((y) => !w.missing_years.includes(y))
  const count =
    w.valid === 1 ? 'один сезон' : w.valid < 5 && w.valid > 1 ? w.valid + ' сезона' : w.valid + ' сезонов'
  return (
    <>
      <div className="frequency">
        <div className={'level ' + w.level}>
          {w.level === 'insufficient' ? <CircleDashed /> : w.level === 'none' ? <Minus /> : <TriangleAlert />}
          {levelText[w.level]}
        </div>
        <button
          className="flat read-signal"
          type="button"
          aria-haspopup="dialog"
          onClick={openDialogFrom(open)}
        >
          <CircleHelp size={16} />
          Как читать
        </button>
      </div>
      {explain && (
        <Dialog title="Как читать результат" onClose={() => open(false)}>
          <div className="signal-help">
            <h3>{range(w.start, w.end)}</h3>
            {demo && <p className="demo-text">Учебный пример. Использованы условные сигналы</p>}
            <p className="signal-summary">
              {w.level === 'insufficient' ? 'Сезонов с данными — ' + w.valid + ' из 5' : seasonCount(w)}
            </p>
            <p>Для тех же дат в каждом из пяти прошлых сезонов учитываем один результат.</p>
            {!demo && (
              <>
                {rule ? (
                  <p>
                    {rule.summary} Достаточно одного дня, когда погода подходила по правилу модели. Данные
                    берём с задержкой в два дня. Например, для {pretty(w.start)} учитываем погоду по{' '}
                    {pretty(shift(w.start, -2))} включительно.
                  </p>
                ) : (
                  <p>
                    Сигнал означает, что хотя бы в один из этих дней модель достигла порога предупреждения о
                    первой регистрации болезни через 3–10 дней.
                  </p>
                )}
                <p>Если сигнала нет, а данные неполные, пропускаем год.</p>
              </>
            )}
            <ul>
              <li>
                <Check />
                Был сигнал
              </li>
              <li>
                <Minus />
                Сигнала не было
              </li>
              <li>
                <CircleDashed />
                Нет данных. Этот год пропускаем.
              </li>
            </ul>
            {known.length > 0 ? (
              <p>
                Учитываем {count} — {list(known)}.
              </p>
            ) : (
              <p>В эту неделю нет данных ни за один из пяти сезонов.</p>
            )}
            {w.level === 'insufficient' ? (
              <p>
                Для сравнения нужно как минимум три сезона с данными. Пропуск ничего не говорит о наличии
                болезни.
              </p>
            ) : (
              <p>
                Первое число показывает, в скольких сезонах был сигнал. Второе — сколько сезонов получилось
                проверить. По этим числам нельзя определить вероятность болезни на участке.
              </p>
            )}
            <button className="primary" onClick={() => open(false)}>
              Понятно
            </button>
          </div>
        </Dialog>
      )}
      {w.level === 'insufficient' ? (
        <p>Сезонов с данными — {w.valid} из 5. Нужно хотя бы три.</p>
      ) : (
        <h3 className="count">{seasonCount(w)}</h3>
      )}
      <div className="seasons">
        {seasons.map((y) => {
          const hit = w.hit_years.includes(y),
            missing = w.missing_years.includes(y)
          const Icon = hit ? Check : missing ? CircleDashed : Minus
          return (
            <span className={hit ? 'hit' : missing ? 'unknown' : ''} key={y}>
              <Icon size={17} />
              {y}
              <span className="sr">{hit ? ' был сигнал' : missing ? ' нет данных' : ' без сигнала'}</span>
            </span>
          )
        })}
      </div>
      {!!w.missing_years.length && (
        <p className="missing">
          Нет данных за {list(w.missing_years)} {w.missing_years.length === 1 ? 'год' : 'годы'}.
        </p>
      )}
      <p className="explain">
        {w.level === 'insufficient'
          ? 'Условия в пропущенных сезонах неизвестны.'
          : w.level === 'none'
            ? 'В проверенные годы сигнала не было. В этом сезоне условия могут измениться.'
            : demo
              ? 'В эти даты стоит внимательнее осмотреть растения. Сам сигнал не подтверждает болезнь.'
              : f.crop_id === 'strawberry'
                ? 'Если в эту неделю земляника цветёт, осмотрите цветки. Сигнал не подтверждает болезнь.'
                : 'На эту неделю можно наметить осмотр. Сигнал не подтверждает болезнь на участке.'}
      </p>
    </>
  )
}
type Props = {
  date: string
  crop: Crop
  activities: Period[]
  layers: Layers
  forecast?: Forecast
  week?: Week
  advice?: Advice
  loading: boolean
  error?: string
  ask: () => void
}
export function Details({
  date,
  crop,
  activities,
  layers,
  forecast: f,
  week: w,
  advice,
  loading,
  error,
  ask,
}: Props) {
  const panel = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    // Reset just the week panel. The month grid stays put even after a long description.
    const scroller = panel.current?.closest('aside')
    if (scroller) scroller.scrollTop = 0
  }, [date])
  const tasks = activities.filter((e) => covers(e, date))
  const support = f?.mode === 'historical' ? f.coverage : undefined
  const rule = f?.mode === 'historical' ? archives.get(f.crop_id)?.rule : undefined
  const outside = support && w && (w.end < support.start || w.start > support.end)
  const partial = support && w && (w.start < support.start || w.end > support.end)
  return (
    <section
      ref={panel}
      data-testid="details"
      className="card details"
      data-level={w?.level}
      aria-label="Выбранный день и неделя"
    >
      {f?.mode !== 'historical' && (
        <div className="daily">
          <span>{pretty(date)}</span>
          {tasks.length ? (
            tasks.map((t) => (
              <span key={t.kind}>
                {t.kind === 'prevention' ? <Eye /> : t.kind === 'harvest' ? <ShoppingBasket /> : <Sprout />}
                {t.title}
                {!layers[t.kind] && <small>Метка скрыта</small>}
              </span>
            ))
          ) : (
            <span>Работы не запланированы</span>
          )}
        </div>
      )}
      {f && (
        <div className="diagnosis">
          <h2 className="period-title">{w ? range(w.start, w.end) : pretty(date)}</h2>
          <h3 className="disease-name">{crop.disease_title}</h3>
          {f.mode === 'demo' ? (
            <p className="demo-text">Учебный пример. Использованы условные сигналы</p>
          ) : (
            <>
              <p className="archive-heading">Повторяемость условий за 2022–2026 годы</p>
              {rule && <p className="explain">{rule.summary}</p>}
            </>
          )}
          {outside && support && !rule ? (
            <p>
              Для этой недели недостаточно наблюдений при обучении. Период оценки — с {pretty(support.start)}{' '}
              по {pretty(support.end)}.
            </p>
          ) : w ? (
            <>
              {partial && support && (
                <p>
                  Часть недели вне периода оценки. Модель работает с {pretty(support.start)} по{' '}
                  {pretty(support.end)}.
                </p>
              )}
              <SeasonHistory key={w.start} w={w} f={f} />
            </>
          ) : (
            <p>Для этого периода риск не рассчитывался</p>
          )}
        </div>
      )}
      {f?.mode === 'historical' && (
        <>
          <p className="archive-note">
            {f.crop_id === 'apple' && 'У парши сигнал может сохраняться почти всё лето. '}
            {f.crop_id === 'cucumber' &&
              'Для огурца подходящая погода может повторяться почти каждую неделю. '}
            Учитываем архив погоды. Фактические случаи на участке и погода 2027 года в расчёт не входят.
          </p>
          <ArchiveSource f={f} />
        </>
      )}
      {f?.mode === 'demo' && (
        <div className="week-actions">
          <DiseaseInfo f={f} />
          {w &&
            signal(w) &&
            (advice ? (
              <Observation advice={advice} week={w} />
            ) : error ? (
              <Failure message={error} retry={ask} />
            ) : (
              <button className="primary prevent" disabled={loading} onClick={ask}>
                {loading ? <Busy /> : <ShieldCheck size={19} />}Показать профилактику
                <ChevronRight size={17} />
              </button>
            ))}
        </div>
      )}
    </section>
  )
}
