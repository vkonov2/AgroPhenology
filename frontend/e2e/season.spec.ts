import { readFileSync } from 'node:fs'
import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  advice,
  band,
  button,
  calculate,
  choose,
  date,
  details,
  mobileViewport,
  month,
  observe,
  submit,
} from './garden'

// DACHA_MATRIX=1 BASE_URL=http://127.0.0.1:8086 npx playwright test e2e/season.spec.ts
// Эталон — исходные маски и сроки работ из комплекта Валерия. Ответы сервера не подменяются.
type Crop = { crop_id: string; title: string; disease_title: string }
type Place = { cell_id: string; title: string }
type Period = { kind: 'planting' | 'harvest'; title: string; start: string; end: string }
type Calendar = { crop_id: string; events: Period[] }
type Row = { crop_id: string; cell_id: string; first_monday: string; masks: string[] }

function fixture<T>(name: string): T {
  const path = new URL('../../docs/dacha-mvp/fixtures/' + name + '.json', import.meta.url)
  return JSON.parse(readFileSync(path, 'utf8'))
}

const monthNumber = (iso: string) => Number(iso.slice(5, 7))
const md = (iso: string) => iso.slice(5)
const label = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' })

function weeksFor(row: Row, years: number[]) {
  const [year, m, d] = row.first_monday.split('-').map(Number)
  return row.masks.map((mask, index) => {
    // Считаем календарные даты локально, включая переход на следующий месяц.
    const monday = new Date(year, m - 1, d + index * 7, 12)
    const start = [year, monday.getMonth() + 1, monday.getDate()]
      .map((n) => String(n).padStart(2, '0'))
      .join('-')
    const missing = years.filter((_, i) => mask[i] === '?')
    const known = years.length - missing.length
    const hits = years.filter((_, i) => mask[i] === '1').length
    const rank = known < 3 ? -1 : !hits ? 0 : hits / known >= 0.8 ? 3 : hits / known >= 0.4 ? 2 : 1
    const level = [
      'Недостаточно данных',
      'Сигналов не было',
      'Редкий сигнал',
      'Повторяющийся сигнал',
      'Частый сигнал',
    ][rank + 1]
    const seasons = years.map(
      (y, i) => y + (mask[i] === '?' ? ' нет данных' : mask[i] === '1' ? ' был сигнал' : ' без сигнала'),
    )
    return { start, name: label.format(monday), missing, known, hits, rank, level, seasons }
  })
}

async function checkWidth(page: Page) {
  const gaps = await page.evaluate(async () => {
    await document.fonts.ready
    return [...document.querySelectorAll<HTMLElement>('html,dialog[open],dialog[open] .modal-inner')]
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => [el.nodeName, el.scrollWidth, el.clientWidth])
  })
  expect(gaps, 'Горизонтальная прокрутка страницы или карточки').toEqual([])
}

async function checkGrid(page: Page, iso: string) {
  await checkWidth(page)
  const m = monthNumber(iso)
  await expect(month(page)).toHaveValue(String(m))
  await expect(page.locator('[data-date]')).toHaveCount(new Date(2027, m, 0).getDate())
  // Измеряем сетку целиком в начале месяца. При прокрутке закреплённая
  // строка месяца намеренно скрывает уже пройденные строки.
  const issues = await page.locator('.grid-card').evaluate((grid) => {
    grid.scrollIntoView({ block: 'start', behavior: 'instant' })
    const controls = Array.from(document.querySelectorAll<HTMLElement>('button,select,.layer'))
      .map((el) => ({
        el,
        box: el.getBoundingClientRect(),
      }))
      .filter(({ box }) => box.width > 0 && box.height > 0)
    const days = controls.filter(({ el }) => el.dataset.date)
    const errors: string[] = []
    if (new Set(days.map(({ box }) => Math.round(box.left))).size !== 7) errors.push('Не семь столбцов')
    for (const { el, box } of days) {
      if (
        box.left < -1 ||
        box.right > innerWidth + 1 ||
        el.scrollWidth > el.clientWidth + 1 ||
        el.scrollHeight > el.clientHeight + 1
      )
        errors.push('Обрезана дата ' + el.dataset.date)
      for (const other of controls) {
        const r = other.box
        if (
          el !== other.el &&
          box.left < r.right - 1 &&
          box.right > r.left + 1 &&
          box.top < r.bottom - 1 &&
          box.bottom > r.top + 1
        )
          errors.push(
            el.dataset.date + ' пересекает ' + (other.el.getAttribute('aria-label') || other.el.innerText),
          )
      }
    }
    return errors
  })
  expect(issues, iso).toEqual([])
}

async function checkWeek(page: Page, week: ReturnType<typeof weeksFor>[number], crop: Crop) {
  const card = details(page)
  await expect(card).toContainText(crop.disease_title)
  await expect(card).toContainText('Учебный пример')
  await expect(card).toContainText(week.level)
  await expect(date(page, md(week.start))).toHaveAttribute('aria-pressed', 'true')
  await expect(band(page, md(week.start))).toHaveAttribute('aria-pressed', 'true')
  if (week.rank < 0) await expect(card).toContainText(week.known + ' из 5')
  else await expect(card.locator('.count')).toContainText(week.hits + ' из ' + week.known)
  await expect(card.locator('.seasons > span')).toHaveText(week.seasons)
  for (const year of week.missing) await expect(card.locator('.missing')).toContainText(String(year))
  if (week.rank > 0) await expect(advice(page)).toBeEnabled()
  else await expect(advice(page)).toHaveCount(0)
  await checkWidth(page)
}

type Example = { crop: Crop; place: Place; events: Period[]; weeks: ReturnType<typeof weeksFor> }

async function checkSeason(
  page: Page,
  { crop, place, events, weeks }: Example,
  evening: boolean,
  mobile: boolean,
) {
  const activate = (control: Locator) => (mobile ? control.tap() : control.click())
  const log = observe(page)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const first = weeks.reduce((best, w) => (w.rank > best.rank ? w : best))
  const monday = date(page, md(first.start))
  const closeWeek = async () => {
    if (!mobile) return
    await activate(button(page, 'Закрыть'))
    await expect(page.getByRole('dialog')).toHaveCount(0)
  }
  await page.goto('/')
  const toggle = button(page, 'Вечерняя тема')
  if (evening) await activate(toggle)
  await expect(toggle).toHaveAttribute('aria-pressed', String(evening))
  await choose(page, 'crop', crop.title)
  await choose(page, 'place', place.title)
  await activate(submit(page))
  // В исходном комплекте «Лук» остаётся поисковым синонимом.
  // После выбора заголовок должен точно совпадать с названием из каталога 0.5.
  const title = crop.crop_id === 'onion' ? 'Лук на репку из севка' : crop.title
  await expect(page.getByRole('heading', { name: title, exact: true, level: 1 })).toBeVisible()
  await expect(page.locator('.pair')).toContainText(place.title)
  for (const period of events) {
    if (period.kind === 'harvest')
      await activate(page.locator('.season-summary').getByRole('button', { name: new RegExp(period.title) }))
    await expect(date(page, md(period.start))).toHaveAccessibleName(new RegExp(period.title))
    await checkGrid(page, period.start)
  }
  expect(log.forPath('forecast')).toHaveLength(0)
  await activate(calculate(page))
  if (mobile) {
    await expect(page.locator('.open-week')).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await activate(page.locator('.open-week'))
  }
  await checkWeek(page, first, crop)
  const ribbon = page.locator('.season-marks')
  await expect(ribbon).toHaveCount(7)
  await expect(ribbon.locator('i')).toHaveCount(30)
  await expect(ribbon.locator('i[data-selected]')).toHaveCount(1)
  await expect(ribbon.locator('i[data-mark="insufficient"]')).toHaveCount(
    weeks.filter((w) => w.rank < 0).length,
  )
  await expect(ribbon.locator('i[data-mark="none"]')).toHaveCount(
    30 - weeks.filter((w) => w.rank !== 0).length,
  )
  expect(log.forPath('recommendations')).toHaveLength(0)
  await activate(advice(page))
  await expect(details(page)).toContainText('Осмотр добавлен на ' + first.name)
  await closeWeek()
  await expect(monday).toHaveAccessibleName(/Осмотр растений/)
  await checkGrid(page, first.start)

  // Кроме выбранной автоматически недели проверяем каждую из остальных
  // масок этой пары, включая редкий сигнал, пропуски и проверенный ноль.
  for (const week of weeks) {
    if (week === first) continue
    const target = String(monthNumber(week.start))
    if ((await month(page).inputValue()) !== target) await month(page).selectOption(target)
    await activate(band(page, md(week.start)))
    await checkWeek(page, week, crop)
    await closeWeek()
  }
  await month(page).selectOption(String(monthNumber(first.start)))
  await activate(monday)
  await expect(details(page)).toContainText('Осмотр добавлен на ' + first.name)
  await closeWeek()
  await expect(toggle).toHaveAttribute('aria-pressed', String(evening))
  expect(log.bodies('forecast')).toEqual([
    expect.objectContaining({ year: 2027, crop_id: crop.crop_id, cell_id: place.cell_id }),
  ])
  expect(log.forPath('recommendations')).toHaveLength(1)
  // F5 при незавершённой доставке по контракту повторяет исходящие события.
  // Проверяем чистое восстановление после подтверждения журнала сервером.
  await expect
    .poll(() =>
      page.evaluate(() => JSON.parse(sessionStorage.getItem('dacha-journal-v2') ?? '{}').queue?.length),
    )
    .toBe(0)
  const before = log.requests.length
  await page.reload()
  await expect(monday.locator('.inspection')).toHaveCount(1)
  await expect(toggle).toHaveAttribute('aria-pressed', String(evening))
  await expect(monday).toHaveAttribute('aria-pressed', 'true')
  await expect(monday).toHaveAccessibleName(/Осмотр растений/)
  await checkGrid(page, first.start)
  expect(log.forPath('recommendations')).toHaveLength(2)
  expect(
    log.requests
      .slice(before)
      .filter((r) => r.method() === 'POST')
      .map((r) => r.url()),
  ).toEqual([])
  expect(errors).toEqual([])
}

if (process.env.DACHA_MATRIX === '1') {
  const crops = fixture<Crop[]>('crops')
  const places = fixture<Place[]>('locations')
  const calendars = fixture<Calendar[]>('calendars')
  const { rows, years } = fixture<{ rows: Row[]; years: number[] }>('signals')
  if (crops.length !== 6 || places.length !== 3 || rows.length !== 18)
    throw new Error('Неполный набор демонстрационных данных')
  const examples = crops.flatMap((crop) =>
    places.map((place) => {
      const events = calendars.find((c) => c.crop_id === crop.crop_id)?.events
      const row = rows.find((r) => r.crop_id === crop.crop_id && r.cell_id === place.cell_id)
      if (!events || !row) throw new Error('Нет календаря или маски для ' + crop.title + ' / ' + place.title)
      return { crop, place, events, weeks: weeksFor(row, years) }
    }),
  )
  for (const [width, height] of [
    [360, 800],
    [390, 844],
    [768, 1024],
    [1440, 1000],
  ]) {
    test.describe('Сезон 2027 · ' + width + ' px', () => {
      const mobile = width < 960
      test.use({
        viewport: { width, height },
        isMobile: mobile && mobileViewport,
        hasTouch: mobile,
        reducedMotion: 'reduce',
      })
      for (const evening of [false, true])
        for (const example of examples) {
          const theme = evening ? 'вечер' : 'день'
          test([theme, example.crop.title, example.place.title].join(' · '), async ({ page, baseURL }) => {
            const url = new URL(baseURL!)
            if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !url.port || url.port === '8080')
              throw new Error('Укажите BASE_URL изолированного локального стенда')
            await checkSeason(page, example, evening, mobile)
          })
        }
    })
  }
}
