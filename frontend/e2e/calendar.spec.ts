import { expect, test } from '@playwright/test'
import {
  advice,
  band,
  button,
  calculate,
  change,
  choose,
  crop,
  date,
  details,
  layer,
  month,
  observe,
  option,
  place,
  potatoResult,
  start,
  submit,
} from './garden'

test('Внешний HTTP • календарь и расчёт работают без crypto.randomUUID', async ({ page }) => {
  const log = observe(page)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  // Loopback is treated as secure. Reproduce a plain HTTP origin on an isolated test server.
  await page.addInitScript(() => Object.defineProperty(crypto, 'randomUUID', { value: undefined }))
  await potatoResult(page, { waitForView: true })
  await button(page, 'Пересчитать').click()
  await expect.poll(() => log.events().filter((name) => name === 'forecast_view').length).toBe(2)
  expect(log.events()).toContain('calendar_view')
  const requests = log.bodies('forecast').map((row) => row.request_id)
  const ids = [...requests, ...log.bodies('events').map((row) => row.event_id)]
  expect(requests).toHaveLength(2)
  expect(new Set(ids).size).toBe(ids.length)
  for (const id of ids)
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  expect(errors).toEqual([])
})

test('A02 • поиск в локальном справочнике, подтверждение выбора и приватность', async ({ page, baseURL }) => {
  const log = observe(page)
  const unexpected: string[] = []
  await page.route('**/*', (route) => {
    const origin = new URL(route.request().url()).origin
    if (origin === new URL(baseURL!).origin) return route.continue()
    unexpected.push(origin)
    return route.abort()
  })
  let cropsFinished = false
  let locationsAfterCrops = false
  page.on('requestfinished', (r) => {
    if (r.url().endsWith('/crops')) cropsFinished = true
  })
  page.on('request', (r) => {
    if (r.url().endsWith('/locations')) locationsAfterCrops = cropsFinished
  })
  await page.addInitScript(() => {
    const record = () => {
      document.documentElement.dataset.gpsRequested = 'true'
    }
    Object.defineProperty(navigator, 'geolocation', {
      value: { getCurrentPosition: record, watchPosition: record },
    })
  })
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(
    /Когда сажать и за чем следить в 2027 году/i,
  )
  await expect(page.locator('body')).toContainText('Точный адрес не нужен')
  await expect(submit(page)).toBeDisabled()
  await expect(crop(page)).toHaveValue('')
  await expect(place(page)).toHaveValue('')
  await crop(page).click()
  await expect(page.getByRole('option')).toHaveCount(14)
  await crop(page).fill('КЛубНика')
  await expect(option(page, 'Земляника садовая')).toBeVisible()
  await crop(page).press('Escape')
  await expect(page.getByRole('option')).toHaveCount(0)
  await choose(page, 'crop', 'Картофель')
  await place(page).click()
  await expect(page.getByRole('option')).toHaveCount(341)
  await expect(option(page, 'Казань')).toHaveCount(1)
  await place(page).fill('несуществующий')
  const noMatch = page.getByRole('status')
  await expect(noMatch).toContainText('нет в списке')
  await expect(noMatch).toContainText('ближайший город')
  await expect(noMatch).toContainText('на карте')
  await expect(button(page, 'На карте')).toBeVisible()
  await expect(submit(page)).toBeDisabled()
  await place(page).press('Enter')
  expect(log.forPath('calendar')).toHaveLength(0)
  await place(page).fill('иСТ')
  await expect(page.getByRole('option')).toHaveCount(1)
  await expect(submit(page)).toBeDisabled()
  await option(page, 'Истра').click()
  await submit(page).click()
  await expect(calculate(page)).toBeEnabled()
  await calculate(page).click()
  await button(page, 'О болезни').click()
  await expect(details(page)).toContainText(/Иллюстрация/i)
  await advice(page).click()
  await expect(details(page)).toContainText('Запланируйте осмотр растений.')
  expect(locationsAfterCrops).toBe(true)
  expect(log.forPath('locations')).toHaveLength(1)
  expect(new URL(log.forPath('locations')[0].url()).search).toBe('')
  expect(unexpected).toEqual([])
  await expect(page.locator('html')).not.toHaveAttribute('data-gps-requested', 'true')
  const { storage, cookie } = await page.evaluate(() => ({
    storage: sessionStorage.dacha,
    cookie: document.cookie,
  }))
  expect(cookie).not.toContain('visit=')
  expect(storage).toBeTruthy()
  expect(storage).not.toMatch(/Истра|ист|несуществующий|Картофель|visit|hit_years|actions|weeks":\[\{/i)
  const visitCookie = (await page.context().cookies()).find((c) => c.name === 'visit')
  expect(visitCookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' })
})

test('Календарь • меняется только месяц, год расположен за пределами выбора', async ({ page }) => {
  await start(page)
  const selector = month(page)
  const year = page.locator('.calendar-year')
  await expect(selector.locator('option')).toHaveCount(12)
  await expect(page.locator('.month-control select')).toHaveCount(1)
  await page.evaluate(() => document.fonts.ready)
  for (const width of [320, 375, 1440]) {
    await page.setViewportSize({ width, height: 740 })
    for (const title of ['Май', 'Сентябрь']) {
      await selector.selectOption({ label: title })
      await expect(page.locator('.pick-month h2')).toHaveText(title)
      await expect(year).toHaveText('2027')
      const box = (await selector.boundingBox())!
      const arrow = (await page.locator('.pick-month svg').boundingBox())!
      const label = (await year.boundingBox())!
      expect(arrow.x + arrow.width).toBeLessThanOrEqual(box.x + box.width)
      expect(box.x + box.width).toBeLessThan(label.x)
      expect(label.x + label.width).toBeLessThan((await button(page, 'Назад').boundingBox())!.x)
    }
    await year.click()
    await expect(selector).not.toBeFocused()
    await expect(selector).toHaveValue('9')
    await button(page, 'Вперёд').click()
    await expect(selector).toHaveValue('10')
    await expect(year).toHaveText('2027')
  }
})

test('A03 • календарь на 12 месяцев, включительные интервалы, переключатели без расчётов', async ({
  page,
}) => {
  const log = observe(page)
  await start(page)
  await expect(layer(page, 'Риск')).toBeDisabled()
  await expect(layer(page, 'Профилактика')).toBeDisabled()
  await expect(date(page, '05-09')).not.toHaveAccessibleName(/посадка/i)
  await expect(date(page, '05-10')).toHaveAccessibleName(/посадка/i)
  await expect(date(page, '05-23')).toHaveAccessibleName(/посадка/i)
  await expect(date(page, '05-24')).not.toHaveAccessibleName(/посадка/i)
  await button(page, /16 августа/).click()
  await expect(month(page)).toHaveValue('8')
  await expect(date(page, '08-16')).toHaveAccessibleName(/сбор/i)
  await button(page, /Вперёд/).click()
  await expect(date(page, '09-12')).toHaveAccessibleName(/сбор/i)
  await expect(date(page, '09-13')).not.toHaveAccessibleName(/сбор/i)
  await expect(month(page).locator('option')).toHaveCount(12)
  await month(page).selectOption('1')
  await expect(button(page, /Назад/)).toBeDisabled()
  await month(page).selectOption('12')
  await expect(button(page, /Вперёд/)).toBeDisabled()
  expect(log.forPath('forecast')).toHaveLength(0)
  await calculate(page).click()
  await expect(band(page, '07-12')).toBeVisible()
  await layer(page, 'Риск').uncheck()
  await expect(band(page, '07-12')).not.toBeVisible()
  await layer(page, 'Риск').check()
  await expect(band(page, '07-12')).toBeVisible()
  await date(page, '07-19').click()
  await expect(details(page)).toContainText(/3 из 3/)
  await expect(details(page)).toContainText(/2024.*2026/)
  await month(page).selectOption('12')
  await date(page, '12-31').click()
  await expect(details(page)).toContainText('Для этого периода риск не рассчитывался')
  expect(log.forPath('forecast')).toHaveLength(1)
  expect(log.forPath('recommendations')).toHaveLength(0)
})

test('A05 • один интервал на стыке июля и августа, недостаточные данные и отсутствие сигнала', async ({
  page,
}) => {
  const log = observe(page)
  await potatoResult(page)
  for (const md of ['07-26', '08-01']) {
    if (md === '08-01') await button(page, /Вперёд/).click()
    await expect(band(page, '07-26')).toBeVisible()
    await date(page, md).click()
    await expect(details(page)).toContainText(/26 июля\s*[–—-]\s*1 августа/)
    await expect(details(page)).toContainText(/Недостаточно данных/i)
    await expect(advice(page).and(page.locator(':enabled'))).toHaveCount(0)
  }
  await date(page, '08-09').click()
  await expect(details(page)).toContainText(/Сигналов не было/i)
  await expect(advice(page).and(page.locator(':enabled'))).toHaveCount(0)
  expect(log.forPath('recommendations')).toHaveLength(0)
})

test('A08 • отметки разных недель, отмена редактирования, F5 и истёкший визит', async ({ page }) => {
  const log = observe(page)
  await page.goto('/calendar')
  await expect(page).toHaveURL(/\/$/)
  await potatoResult(page)
  for (const md of ['07-12', '07-19']) {
    await date(page, md).click()
    await advice(page).dblclick()
    await expect(date(page, md)).toHaveAccessibleName(/Осмотр растений/i)
  }
  await layer(page, 'Сбор').uncheck()
  await button(page, 'Изменить').click()
  await choose(page, 'place', 'Дмитров')
  await button(page, 'Отмена').click()
  await expect(page.locator('body')).toContainText(/Истра/)
  const beforeReload = log.events()
  await page.reload()
  await expect(details(page)).toContainText('3 из 3')
  await expect(layer(page, 'Сбор')).not.toBeChecked()
  for (const md of ['07-12', '07-19']) {
    await expect(date(page, md)).toHaveAccessibleName(/Осмотр растений/i)
    const label = await date(page, md).getAttribute('aria-label')
    expect(label?.match(/Осмотр растений/gi)).toHaveLength(1)
  }
  expect(log.forPath('forecast')).toHaveLength(1)
  expect(log.events()).toEqual(beforeReload)
  await page.context().clearCookies()
  await page.reload()
  await expect(page.locator('body')).toContainText(/Картофель/i)
  await expect(page.locator('body')).toContainText(/Истра/i)
  await expect(calculate(page)).toBeEnabled()
  await expect(page.locator('[data-week]')).toHaveCount(0)
  await expect(layer(page, 'Профилактика')).toBeDisabled()
  expect(log.forPath('forecast')).toHaveLength(1)
})

test('Все культуры • открытие каждой карточки и совпадение сбора с осмотром', async ({ page }) => {
  const cases = [
    ['Картофель', 'Фитофтороз картофеля', '07-12'],
    ['Яблоня', 'Парша яблони', '05-17'],
    ['Лук', 'Пероноспороз лука', '06-28'],
    ['Земляника садовая', 'Серая гниль земляники', '06-07'],
    ['Томат', 'Фитофтороз томата', '08-02'],
    ['Огурец', 'Пероноспороз огурца', '07-26'],
  ]
  await start(page)
  for (const [culture, disease, anchor] of cases) {
    if (culture !== 'Картофель') await change(page, 'crop', culture)
    await calculate(page).click()
    await expect(details(page)).toContainText(disease)
    await expect(band(page, anchor)).toBeVisible()
    await button(page, 'О болезни').click()
    await expect(details(page)).toContainText(/Иллюстрация/i)
    const illustration = details(page).locator('img')
    await expect(illustration).toBeVisible()
    await expect(illustration).toHaveAttribute('alt', /.+/)
    await expect
      .poll(() => illustration.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0))
      .toBe(true)
  }
  await advice(page).click()
  const coincident = date(page, '07-26')
  await expect(coincident).toHaveAccessibleName(/Сбор/i)
  await expect(coincident).toHaveAccessibleName(/Осмотр растений/i)
  await expect(band(page, '07-26')).toBeVisible()
})

test('A08 • истечение визита при открытой карточке удаляет старые данные', async ({ page }) => {
  await potatoResult(page, { waitForView: true })
  await page.context().clearCookies()
  await advice(page).click()
  await expect(page.locator('.expiry')).toBeVisible()
  await expect(page.locator('[data-week]')).toHaveCount(0)
  await expect(calculate(page)).toBeEnabled()
  await expect(page.getByRole('heading', { name: 'Картофель' })).toBeVisible()
  await expect.poll(async () => (await page.context().cookies()).some((c) => c.name === 'visit')).toBe(true)
  await calculate(page).click()
  await expect(details(page)).toContainText('4 из 5')
})

test('Сезон • 30 недель без дубля на границе месяцев и без повторного расчёта', async ({ page }) => {
  const log = observe(page)
  await start(page)
  const chart = page.getByRole('group', { name: 'Обзор по понедельникам' })
  await expect(chart).toHaveCount(0)
  await calculate(page).click()
  await expect(chart.getByRole('button')).toHaveCount(7)
  await expect(chart.locator('.season-key span')).toHaveText([
    '4 с сигналом',
    '25 без сигнала',
    '1 без оценки',
  ])
  const marks = chart.locator('.season-marks i')
  await expect(marks).toHaveCount(30)
  const july = chart.getByRole('button', { name: /^Июл\./ })
  await expect(july).toHaveAccessibleDescription('Июль 2027')
  await expect(july).toHaveAccessibleName(/с сигналом — 3, без оценки — 1/)
  await expect(july).toHaveAttribute('aria-current', 'true')
  await expect(july.locator('i[data-selected]')).toHaveAttribute('data-mark', 'frequent')
  await chart.getByRole('button', { name: /^Авг\./ }).press('Enter')
  await expect(date(page, '08-02')).toBeFocused()
  await expect(details(page)).toContainText('1 из 5')
  await date(page, '08-01').press('Enter')
  await expect(july.locator('i[data-selected]')).toHaveAttribute('data-mark', 'insufficient')
  await expect(advice(page)).toHaveCount(0)
  await chart.getByRole('button', { name: /^Апр\./ }).click()
  await expect(date(page, '04-05')).toBeFocused()
  await expect(details(page)).toContainText('Сигналов не было')
  await page
    .locator('.links')
    .getByRole('button', { name: /Без оценки/ })
    .click()
  await expect(date(page, '07-26')).toBeFocused()
  await expect(details(page)).toContainText('Недостаточно данных')
  await layer(page, 'Риск').uncheck()
  await expect(chart).toHaveCount(0)
  await layer(page, 'Риск').check()
  await expect(chart).toBeVisible()
  await expect(july.locator('i[data-selected]')).toHaveAttribute('data-mark', 'insufficient')
  expect(log.forPath('forecast')).toHaveLength(1)
  expect(log.forPath('recommendations')).toHaveLength(0)
})

test('Восстановление • готовый результат не запрашивает пейзаж с главной', async ({ page }) => {
  await potatoResult(page, { waitForView: true })
  const assets = observe(page)
  await page.reload()
  await expect(details(page)).toContainText('4 из 5')
  await expect(page.locator('.landscape')).toHaveCount(0)
  expect(assets.requests.filter((r) => r.url().endsWith('/garden.webp'))).toHaveLength(0)
  expect(assets.requests.filter((r) => r.method() === 'POST')).toHaveLength(0)
})
