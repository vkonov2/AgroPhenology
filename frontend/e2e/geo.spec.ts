import { expect, firefox, test, type BrowserContext, type Page } from '@playwright/test'
import geography from '../../docs/dacha-mvp/fixtures/central-russia.json' with { type: 'json' }
import { cities, parsePoint, siteForPoint, siteKey, siteTitle } from '../src/geo'
import { api, button, calculate, change, choose, mobileViewport, observe, place, submit } from './garden'

const map = (p: Page) => p.getByRole('dialog', { name: 'Место участка' })
const coordinates = (p: Page) => map(p).getByLabel('Координаты', { exact: true })
const apply = (p: Page) => map(p).getByRole('button', { name: 'Выбрать место', exact: true })
const exactPoint = /55\.782716|37\.648642/

test.beforeEach(({ context, baseURL }) => localMap(context, baseURL))

async function localMap(context: BrowserContext, baseURL: string | undefined) {
  const target = new URL(baseURL!)
  if (!['localhost', '127.0.0.1'].includes(target.hostname) || !target.port || target.port === '8080')
    throw new Error('Для тестов карты нужен изолированный локальный стенд')
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === target.origin) return route.continue()
    if (url.hostname === 'tile.openstreetmap.org')
      return route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"></svg>',
      })
    return route.abort()
  })
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'geolocation', {
      value: {
        getCurrentPosition(ok: PositionCallback, fail: PositionErrorCallback) {
          const state = document.documentElement.dataset
          state.gpsCalls = String(Number(state.gpsCalls ?? '0') + 1)
          if (state.gpsDenied) return fail({ code: 1, PERMISSION_DENIED: 1 } as GeolocationPositionError)
          if (state.gpsPending) {
            window.addEventListener('gps-timeout', () => fail({ code: 3 } as GeolocationPositionError), {
              once: true,
            })
            return
          }
          ok({ coords: { latitude: 55.782716, longitude: 37.648642, accuracy: 8 } } as GeolocationPosition)
        },
      },
    })
  })
}

test('Поиск места • точное название, варианты написания и регион', async ({ page }) => {
  await page.goto('/')
  await choose(page, 'crop', 'Перец')
  const field = place(page)
  for (const [query, expected] of [
    ['Бор', 'Бор'],
    ['Дзержинск', 'Дзержинск'],
    ['Руза', 'Руза'],
    ['щелково', 'Щёлково'],
    ['Короле\u0308в', 'Королёв'],
    ['г. Тула', 'Тула'],
    ['город Истра, Московская обл.', 'Истра'],
    ['Переславль Залесский, Ярославская область', 'Переславль-Залесский'],
  ]) {
    await field.fill(query)
    await field.press('Enter')
    await expect(field).toHaveValue(expected)
    await expect(submit(page)).toBeEnabled()
    await expect(field).toHaveAttribute('aria-expanded', 'false')
  }
})

test('Поиск места • неизвестный пункт не подставляет чужой район, можно выбрать соседний город', async ({
  page,
}) => {
  const log = observe(page)
  await page.goto('/')
  await choose(page, 'crop', 'Перец')
  const field = place(page)
  for (const query of ['Секретное товарищество', 'Тула, Московская область']) {
    await field.fill(query)
    await expect(page.getByRole('option')).toHaveCount(0)
    await expect(page.getByRole('status')).toContainText('ближайший город')
    await field.press('ArrowDown')
    await field.press('Enter')
    await expect(field).toHaveValue(query)
    await expect(submit(page)).toBeDisabled()
  }
  expect(log.events()).not.toContain('location_selected')
  await button(page, 'Очистить населённый пункт').click()
  await expect(field).toHaveValue('')
  await expect(page.getByRole('option').first()).toBeVisible()
  await field.fill('Бор')
  await expect(page.getByRole('option')).toHaveCount(2)
  await page.getByRole('option', { name: /Боровск/ }).click()
  await expect(field).toHaveValue('Боровск')
  await expect(submit(page)).toBeEnabled()
  await expect.poll(log.events).toContain('location_selected')
  expect(JSON.stringify(log.bodies('events'))).not.toContain('Секретное товарищество')
})

test('Длинный ориентир читается целиком, новый поиск заменяет прежний выбор', async ({ page }) => {
  await page.goto('/')
  await choose(page, 'crop', 'Лук на репку из севка')
  await button(page, 'На карте').click()
  await coordinates(page).fill('56.6, 38.55')
  await apply(page).click()
  const field = place(page)
  await expect(field).toHaveValue('Ориентир — Переславль-Залесский')
  await page.evaluate(() => document.fonts.ready)
  const labels = page.locator('.picked-label')
  await expect(labels).toHaveText(['Лук на репку из севка', 'Ориентир — Переславль-Залесский'])
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    for (const label of await labels.all()) {
      await expect(label).toBeVisible()
      const visible = await label.evaluate((node) => {
        const range = document.createRange()
        range.selectNodeContents(node)
        const text = range.getBoundingClientRect()
        const frame = node.closest('.input-wrap')!.getBoundingClientRect()
        const arrow = node.nextElementSibling!.getBoundingClientRect()
        return (
          text.left >= frame.left &&
          text.right <= arrow.left &&
          text.top >= frame.top &&
          text.bottom <= frame.bottom
        )
      })
      expect(visible).toBe(true)
    }
  }
  await field.click()
  await expect(field).toBeFocused()
  await expect(labels.last()).toBeHidden()
  await field.pressSequentially('Каз')
  await expect(field).toHaveValue('Каз')
  await page.getByRole('option', { name: /^Казань/ }).click()
  await expect(field).toHaveValue('Казань')
  await expect(labels.last()).toHaveText('Казань')
})

test('Карта • центры всех городов дают тот же район и название, что выбор из списка', () => {
  expect(cities).toHaveLength(geography.towns.length)
  for (const [i, [title, , lat, lng]] of geography.towns.entries()) {
    const site = siteForPoint({ lat: Number(lat), lng: Number(lng) })!
    expect(siteTitle(site)).toBe(title)
    expect(siteKey(site)).toBe(cities[i].value)
  }
})

test('Карта • Химки и Долгопрудный в одном районе не подменяют друг друга', async ({ page }) => {
  const log = observe(page)
  await page.goto('/')
  await choose(page, 'crop', 'Перец')
  const point = async (value: string, title: string) => {
    await coordinates(page).fill(value)
    await expect(map(page).locator('.geo-summary')).toContainText(title)
    await apply(page).click()
    await expect(place(page)).toHaveValue(title)
    await submit(page).click()
    await expect(page.locator('#current-place')).toContainText(title)
  }
  await button(page, 'На карте').click()
  await point('55.888657, 37.4303702', 'Химки')
  await page.reload()
  await expect(page.locator('#current-place')).toContainText('Химки')
  const calls = log.forPath('calendar').length
  expect(new URL(log.forPath('calendar')[0].url()).searchParams.get('cell_id')).toBe('ru_29_50')
  for (const [value, title] of [
    ['55.9385999, 37.5101021', 'Долгопрудный'],
    ['55.888657, 37.4303702', 'Химки'],
  ]) {
    await button(page, 'Изменить').click()
    await button(page, 'На карте').click()
    await expect(coordinates(page)).toHaveValue('55.90, 37.50')
    await point(value, title)
  }
  expect(log.forPath('calendar')).toHaveLength(calls)
  expect(log.events()).not.toContain('location_change')
  const raw = /55\.888657|37\.4303702|55\.9385999|37\.5101021/
  expect(
    await page.evaluate(() => JSON.stringify([sessionStorage, localStorage, history.state])),
  ).not.toMatch(raw)
  for (const req of log.requests) {
    expect(decodeURIComponent(req.url())).not.toMatch(raw)
    if (new URL(req.url()).pathname.startsWith(api)) expect(req.postData() ?? '').not.toMatch(raw)
  }
})

test('Карта • поиск, отмена смены места, новая ячейка и восстановление расчёта', async ({ page }) => {
  const log = observe(page)
  await page.goto('/')
  await choose(page, 'crop', 'Картофель')
  await choose(page, 'place', 'Москва')
  await submit(page).click()
  await expect(calculate(page)).toBeEnabled()
  expect(new URL(log.forPath('calendar')[0].url()).searchParams.get('cell_id')).toBe('ru_28_51')
  await button(page, 'Изменить').click()
  await button(page, 'На карте').click()
  await coordinates(page).fill('55.7943584, 49.1114975')
  await expect(apply(page)).toBeEnabled()
  await coordinates(page).press('Escape')
  await expect(map(page)).toHaveCount(0)
  await expect(place(page)).toHaveValue('Москва')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await change(page, 'place', 'Казань')
  await calculate(page).click()
  await expect(button(page, 'Пересчитать')).toBeVisible()
  expect(log.bodies('forecast')[0].cell_id).toBe('ru_28_127')
  await page.reload()
  await expect(page.locator('#current-place')).toContainText('Казань')
  await expect(button(page, 'Пересчитать')).toBeVisible()
  expect(log.forPath('forecast')).toHaveLength(1)
  expect(await page.evaluate(() => JSON.parse(sessionStorage.dacha).cell_id)).toBe('ru_28_127')
})

test('Координаты • десятичные градусы и явная подпись обеих осей', () => {
  for (const value of [
    '55.782716,37.648642',
    '(55.782716, 37.648642)',
    '55,782716; 37.648642',
    '55,782716 37,648642',
    '55.782716° N, 37.648642° E',
    'e37.648642 n55.782716',
    'с. ш. 55,782716; в. д. 37,648642',
    '37,648642° в.д. 55,782716° с.ш.',
  ]) {
    expect(parsePoint(value), value).toEqual({ lat: 55.782716, lng: 37.648642 })
  }
  expect(parsePoint('55,78 37')).toEqual({ lat: 55.78, lng: 37 })
  expect(parsePoint('55 37,64')).toEqual({ lat: 55, lng: 37.64 })
  // Обе оси проходят проверку границ. Только метки сторон света разрешают перестановку.
  expect(parsePoint('56.1, 55.2')).toEqual({ lat: 56.1, lng: 55.2 })
  expect(parsePoint('56.1 E, 55.2 N')).toEqual({ lat: 55.2, lng: 56.1 })
  for (const invalid of [
    '55N,37N',
    '55N,37',
    '-55N,37E',
    '55S,37E',
    '55N,37W',
    '55,75,37,62',
    '[55,37]',
    '55, 37, 45',
  ]) {
    expect(parsePoint(invalid), invalid).toBeUndefined()
  }
})

test('Координаты • неподписанная долгота первой и неверная ось не подтверждают предыдущее место', async ({
  page,
}) => {
  await page.goto('/')
  await button(page, 'На карте').click()
  const field = coordinates(page)
  await field.fill('49.1114975° E, 55.7943584° N')
  await expect(map(page)).toContainText('Казань')
  for (const invalid of ['49.1114975, 55.7943584', '55N 37N', '55.782716 N 37 W']) {
    await field.fill(invalid)
    await field.press('Enter')
    await expect(apply(page)).toBeDisabled()
    await expect(field).toHaveAttribute('aria-invalid', 'true')
  }
  await field.fill('(55,7943584; 49,1114975)')
  await apply(page).click()
  await expect(place(page)).toHaveValue('Казань')
})

test('Карта • границы до округления и российская часть полосы', async ({ page }) => {
  const log = observe(page)
  await page.goto('/')
  await choose(page, 'crop', 'Картофель')
  await button(page, 'На карте').click()
  const field = coordinates(page)
  // Точки за пределами на доли градуса округлились бы в допустимый центр.
  for (const invalid of ['52.9999, 45', '57.0001, 45', '56.9, 29.9999', '55, 60.0001', '55.19, 30.2']) {
    await field.fill('55.8, 37.65')
    await expect(apply(page)).toBeEnabled()
    await field.fill(invalid)
    await field.press('Enter')
    await expect(map(page)).toContainText(/вне зоны/i)
    await expect(apply(page)).toBeDisabled()
  }
  for (const edge of ['53, 60', '57, 60', '57, 30']) {
    await field.fill(edge)
    await expect(apply(page)).toBeEnabled()
  }
  for (const invalid of ['https://yandex.ru/maps/?ll=37.65,55.8', '55.8', 'Москва', '37.65,55.8,1']) {
    await field.fill(invalid)
    await expect(apply(page)).toBeDisabled()
    await field.press('Enter')
    await expect(map(page)).toContainText('Введите широту и долготу')
  }
  await field.press('Enter')
  await expect(field).toBeFocused()
  await field.fill('55,782716; 37,648642')
  await expect(apply(page)).toBeEnabled()
  await field.press('Enter')
  await expect(apply(page)).toBeFocused()
  expect(log.forPath('calendar')).toHaveLength(0)
  await page.keyboard.press('Enter')
  await expect(map(page)).toHaveCount(0)
  expect(log.forPath('calendar')).toHaveLength(0)
  await submit(page).click()
  await expect(calculate(page)).toBeEnabled()
  expect(new URL(log.forPath('calendar')[0].url()).searchParams.get('cell_id')).toBe('ru_28_51')
})

test('Карта • ввод по цифрам не считается ошибкой, проверка выполняется по Enter или выходу', async ({
  page,
}) => {
  const log = observe(page)
  await page.goto('/')
  await button(page, 'На карте').click()
  const field = coordinates(page)
  const errors = () => log.bodies('events').filter((e) => e.name === 'error_view' && e.stage === 'map')
  await field.pressSequentially('55,782716, 37,648642')
  await expect(field).toHaveAttribute('aria-invalid', 'false')
  await expect(apply(page)).toBeEnabled()
  await expect(map(page)).toContainText('Москва')
  expect(errors()).toHaveLength(0)
  await field.fill('55,782716, ')
  await expect(apply(page)).toBeDisabled()
  await expect(field).toHaveAttribute('aria-invalid', 'false')
  await field.press('Tab')
  await expect(field).toHaveAttribute('aria-invalid', 'true')
  await expect(field).toHaveAccessibleDescription(/Введите широту и долготу/)
  await expect.poll(errors).toHaveLength(1)
  await field.fill('55.782716, 37.648642')
  await expect(field).toHaveAttribute('aria-invalid', 'false')
  await field.press('Enter')
  await expect(apply(page)).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(button(page, 'На карте')).toBeFocused()
  await expect.poll(log.events).toContain('map_cancel')
  expect(log.events()).not.toContain('location_selected')
  expect(JSON.stringify(log.bodies('events'))).not.toMatch(exactPoint)
})

test('Карта • после сбоя при смене района остаётся ручной ввод, пустая карта не выбирает точку', async ({
  page,
}) => {
  await page.goto('/')
  await button(page, 'На карте').click()
  const tiles = map(page).locator('.leaflet-container')
  await expect(tiles.locator('.leaflet-tile-loaded').first()).toBeVisible()
  await expect(tiles.locator('.leaflet-tile:not(.leaflet-tile-loaded)')).toHaveCount(0)
  await expect(map(page)).not.toContainText('Карта не загрузилась')

  // Первый район уже отрисован. Точки нового района ещё нет в кэше.
  await page.route('https://tile.openstreetmap.org/**', (route) => route.abort())
  const field = coordinates(page)
  const kazan = '55.7943584, 49.1114975'
  await field.fill(kazan)
  await expect(map(page).getByText(/Карта не загрузилась/)).toBeVisible()
  await expect(apply(page)).toBeEnabled()
  await field.clear()
  await expect(apply(page)).toBeDisabled()
  await tiles.click()
  await expect(field).toHaveValue('')
  await expect(apply(page)).toBeDisabled()
  await tiles.press('Enter')
  await expect(field).toHaveValue('')
  await expect(apply(page)).toBeDisabled()
  await field.fill(kazan)
  await apply(page).click()
  await expect(place(page)).toHaveValue('Казань')
})

test('Карта • на HTTP доступен ручной ввод без запроса геолокации', async ({ page }) => {
  // На loopback браузер разрешает GPS даже по HTTP. Имитируем обычный незащищённый адрес.
  await page.addInitScript(() => Object.defineProperty(window, 'isSecureContext', { value: false }))
  await page.goto('/')
  await button(page, 'На карте').click()
  await expect(map(page)).not.toContainText(/HTTPS|Яндекс|Выбор точки|DaData|CC BY-SA|Natural Earth/)
  await expect(map(page).locator('iframe')).toHaveCount(0)
  await expect(map(page).getByRole('link', { name: 'OpenStreetMap' })).toBeVisible()
  await expect(button(page, 'Моё местоположение')).toHaveCount(0)
  await coordinates(page).fill('55.7943584, 49.1114975')
  await apply(page).click()
  await expect(place(page)).toHaveValue('Казань')
  expect(await page.locator('html').getAttribute('data-gps-calls')).toBeNull()
})

test('Карта • повтор загрузки сохраняет масштаб, метку и район, выбор требует подтверждения', async ({
  page,
}) => {
  const log = observe(page)
  const pattern = 'https://tile.openstreetmap.org/**'
  await page.goto('/')
  await button(page, 'На карте').click()
  const tiles = map(page).locator('.leaflet-container')
  await expect(tiles.locator('.leaflet-tile-loaded').first()).toBeVisible()
  await page.route(pattern, (r) => r.abort())
  const field = coordinates(page)
  await field.fill('55.7943584, 49.1114975')
  const retry = button(page, 'Повторить загрузку карты')
  await expect(retry).toBeVisible()
  const before = await tiles.locator('path[stroke="#125d3f"]').boundingBox()
  const marker = tiles.locator('path[fill="#12643d"]')
  const original = await marker.boundingBox()
  await page.unroute(pattern)
  await retry.press('Enter')
  await expect(retry).toHaveCount(0)
  await expect(tiles).toBeFocused()
  await expect(tiles.locator('.leaflet-tile-loaded').first()).toBeVisible()
  await expect(tiles).toHaveAttribute('aria-busy', 'false')
  await expect(field).toHaveValue('55.7943584, 49.1114975')
  expect(await tiles.locator('path[stroke="#125d3f"]').boundingBox()).toEqual(before)
  expect(await marker.boundingBox()).toEqual(original)
  expect(log.events()).not.toContain('location_selected')
  await apply(page).click()
  await expect(place(page)).toHaveValue('Казань')
  await expect.poll(log.events).toContain('location_selected')
  expect(log.events().filter((e) => e === 'map_open')).toHaveLength(1)
  expect(log.bodies('events').filter((e) => e.name === 'location_selected')).toMatchObject([
    { method: 'manual' },
  ])
})

test('Карта • координаты Истры совпадают с городом, повторный выбор открывает центр района', async ({
  page,
}) => {
  const log = observe(page)
  await page.goto('/')
  await choose(page, 'crop', 'Картофель')
  await button(page, 'На карте').click()
  await coordinates(page).fill('55.9062267, 36.8601454')
  await apply(page).click()
  await expect(place(page)).toHaveValue('Истра')
  await button(page, 'На карте').click()
  await expect(coordinates(page)).toHaveValue('55.90, 36.90')
  await expect(map(page).getByText('Метка в центре района.')).toBeVisible()
  await page.keyboard.press('Escape')
  await submit(page).click()
  await expect(calculate(page)).toBeEnabled()
  expect(new URL(log.forPath('calendar')[0].url()).searchParams.get('cell_id')).toBe('mo_01')
})

test('Карта • GPS только по кнопке, наружу и в хранилище уходит только ячейка', async ({ page, baseURL }) => {
  const log = observe(page)
  await page.goto('/')
  await choose(page, 'crop', 'Картофель')
  expect(log.requests.filter((r) => new URL(r.url()).origin !== new URL(baseURL!).origin)).toHaveLength(0)
  await button(page, 'На карте').click()
  await expect(map(page)).toBeVisible()
  expect(await page.locator('html').getAttribute('data-gps-calls')).toBeNull()
  await button(page, 'Моё местоположение').click()
  await expect(page.locator('html')).toHaveAttribute('data-gps-calls', '1')
  await expect(apply(page)).toBeEnabled()
  await expect(coordinates(page)).toHaveValue('55.80, 37.65')
  await expect(map(page).locator('iframe')).toHaveCount(0)
  await apply(page).click()
  await submit(page).click()
  await calculate(page).click()
  await expect(button(page, 'Пересчитать')).toBeVisible()
  expect(log.bodies('forecast')[0].cell_id).toBe('ru_28_51')
  const storage = await page.evaluate(() => JSON.stringify([sessionStorage, localStorage, history.state]))
  expect(storage).not.toMatch(exactPoint)
  for (const request of log.requests) {
    const url = new URL(request.url())
    if (url.origin !== new URL(baseURL!).origin) expect(url.hostname).toBe('tile.openstreetmap.org')
    expect(decodeURIComponent(url.href)).not.toMatch(exactPoint)
    if (url.pathname.startsWith(api)) expect(request.postData() ?? '').not.toMatch(exactPoint)
  }
})

test('Карта • при отказе геолокации ручная точка остаётся, и в журнале сохраняется способ выбора', async ({
  page,
}) => {
  const log = observe(page)
  await page.route('https://tile.openstreetmap.org/**', (route) => route.abort())
  await page.goto('/')
  await page.evaluate(() => (document.documentElement.dataset.gpsDenied = 'yes'))
  await button(page, 'На карте').click()
  await coordinates(page).fill('55.888657, 37.4303702')
  await expect(map(page)).toContainText('Химки')
  await button(page, 'Моё местоположение').click()
  await expect(map(page)).toContainText(/геолокаци/)
  await expect(map(page)).toContainText('Карта не загрузилась')
  await expect(coordinates(page)).toHaveValue('55.888657, 37.4303702')
  await expect(coordinates(page)).toHaveAttribute('aria-invalid', 'false')
  await expect(map(page)).toContainText('Химки')
  await expect(apply(page)).toBeEnabled()
  expect(log.events()).not.toContain('location_selected')
  await apply(page).click()
  await expect(place(page)).toHaveValue('Химки')
  await expect.poll(log.events).toContain('location_selected')
  expect(log.bodies('events').filter((e) => e.name === 'location_selected')).toMatchObject([
    { method: 'manual' },
  ])
})

test('Карта • задержавшийся ответ геолокации не отменяет новый выбор', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => (document.documentElement.dataset.gpsPending = 'yes'))
  await button(page, 'На карте').click()
  await button(page, 'Моё местоположение').click()
  await expect(apply(page)).toBeDisabled()
  await coordinates(page).fill('55.7943584, 49.1114975')
  await page.evaluate(() => window.dispatchEvent(new Event('gps-timeout')))
  await expect(map(page)).not.toContainText('Не удалось определить место')
  await apply(page).click()
  await expect(place(page)).toHaveValue('Казань')
})

async function expectPinAt(page: Page, x: number, y: number) {
  const pin = map(page).locator('.leaflet-container path[fill="#12643d"]')
  await expect(apply(page)).toBeEnabled()
  await expect
    .poll(async () => {
      const m = (await pin.boundingBox())!
      return Math.hypot(m.x + m.width / 2 - x, m.y + m.height / 2 - y)
    })
    .toBeLessThanOrEqual(2)
}

async function expectPointerSelection(page: Page, x: number, y: number) {
  await expectPinAt(page, x, y)
  await expect(map(page).getByText(/Стрелки — двигать/)).toBeHidden()
  const tiles = map(page).locator('.leaflet-container')
  expect(await tiles.evaluate((el) => getComputedStyle(el, '::after').content)).toBe('none')
}

async function checkMapPin(page: Page, touch: boolean) {
  const log = observe(page)
  await page.goto('/')
  await choose(page, 'crop', 'Картофель')
  await button(page, 'На карте').click()
  const tiles = map(page).locator('.leaflet-container')
  const reference = tiles.locator('.leaflet-tile-loaded').first()
  async function pick(dx: number, dy: number) {
    await expect(reference).toBeVisible()
    await expect(tiles.locator('.leaflet-tile:not(.leaflet-tile-loaded)')).toHaveCount(0)
    const src = await reference.getAttribute('src')
    const before = (await reference.boundingBox())!
    const box = (await tiles.boundingBox())!
    const x = Math.round(box.x + box.width / 2 + dx)
    const y = Math.round(box.y + box.height / 2 + dy)
    if (touch) await page.touchscreen.tap(x, y)
    else await page.mouse.click(x, y)
    await expectPointerSelection(page, x, y)
    // Фрагмент подложки остаётся на том же месте и в том же масштабе.
    await expect(reference).toHaveAttribute('src', src!)
    const after = (await reference.boundingBox())!
    expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeLessThanOrEqual(2)
  }
  await pick(-66, -23)
  await tiles.getByTitle('Приблизить').click()
  await tiles.getByTitle('Приблизить').click()
  await tiles.press('ArrowLeft')
  await expect(tiles.locator('.leaflet-map-pane')).not.toHaveClass(/leaflet-pan-anim/)
  // Два нажатия в одном районе Москвы двигают только метку.
  await pick(78, -18)
  const area = tiles.locator('path[stroke="#125d3f"]')
  const bounds = await area.boundingBox()
  await pick(104, -33)
  expect(await area.boundingBox()).toEqual(bounds)
  await apply(page).click()
  await submit(page).click()
  await expect(calculate(page)).toBeEnabled()
  const query = new URL(log.forPath('calendar')[0].url()).searchParams
  expect(Object.fromEntries(query)).toEqual({
    crop_id: 'potato',
    cell_id: 'ru_28_51',
    year: '2027',
    flow_id: expect.stringMatching(/^[a-f0-9-]{36}$/),
  })
  const saved = await page.evaluate(() => JSON.parse(sessionStorage.dacha))
  expect(saved.cell_id).toBe('ru_28_51')
  expect(JSON.stringify(saved)).not.toMatch(/"(lat|lng|point|latitude|longitude)":/)
}

test('Карта • метка остаётся под курсором', async ({ page }) => checkMapPin(page, false))

test('Карта • волна расходится от касания и не сдвигает метку между кадрами', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  await button(page, 'На карте').click()
  const tiles = map(page).locator('.leaflet-container')
  await expect(tiles.locator('.leaflet-tile-loaded').first()).toBeVisible()
  await expect(tiles.locator('.leaflet-tile:not(.leaflet-tile-loaded)')).toHaveCount(0)
  await page.addStyleTag({ content: '.plot-ripple { animation-play-state: paused !important }' })
  const box = (await tiles.boundingBox())!
  const x = Math.round(box.x + box.width / 2 + 28)
  const y = Math.round(box.y + box.height / 2 + 21)
  const ripple = tiles.locator('.plot-ripple')
  await page.mouse.click(x, y)
  await expect(ripple).toHaveCount(1)
  const sizes: number[] = []
  for (const ms of [0, 170, 490]) {
    await ripple.evaluate((e, t) => {
      e.getAnimations()[0].currentTime = t
    }, ms)
    await expectPinAt(page, x, y)
    for (const layer of [ripple, tiles.locator('.plot-center')]) {
      const b = (await layer.boundingBox())!
      expect(Math.hypot(b.x + b.width / 2 - x, b.y + b.height / 2 - y)).toBeLessThanOrEqual(2)
    }
    sizes.push((await ripple.boundingBox())!.width)
  }
  expect(sizes[2]).toBeGreaterThan(sizes[0] * 2)
  await page.mouse.click(x + 24, y - 16)
  await expectPinAt(page, x + 24, y - 16)
  await expect(ripple).toHaveCount(1)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(ripple).toHaveCount(0)
  await page.mouse.click(x, y)
  await expectPinAt(page, x, y)
  await expect(ripple).toHaveCount(0)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await tiles.press('Enter')
  await expectPinAt(page, box.x + box.width / 2, box.y + box.height / 2)
  await expect(ripple).toHaveCount(0)
})

test('Карта • навигация стрелками показывает центр, Enter ставит метку без подтверждения выбора', async ({
  page,
}) => {
  const log = observe(page)
  await page.addInitScript(() => Object.defineProperty(window, 'isSecureContext', { value: false }))
  await page.goto('/')
  await button(page, 'На карте').press('Enter')
  const tiles = map(page).locator('.leaflet-container')
  await expect(tiles.locator('.leaflet-tile-loaded').first()).toBeVisible()
  await map(page).getByRole('button', { name: 'Закрыть' }).press('Tab')
  await expect(tiles).toBeFocused()
  await expect(map(page).getByText(/Стрелки — двигать/)).toBeVisible()
  expect(await tiles.evaluate((el) => getComputedStyle(el, '::after').content)).not.toBe('none')
  await expect(apply(page)).toBeDisabled()
  // Быстрый Enter должен выбрать новый центр, а не промежуточную точку анимации.
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await expect(tiles.locator('.leaflet-map-pane')).not.toHaveClass(/leaflet-pan-anim/)
  expect(Number((await coordinates(page).inputValue()).split(',')[1])).toBeGreaterThan(38)
  const pos = (await tiles.boundingBox())!
  await expectPinAt(page, pos.x + pos.width / 2, pos.y + pos.height / 2)
  // Leaflet оставляет фокус на карте при переходе с клавиатуры на мышь.
  const x = Math.round(pos.x + pos.width / 2 + 65)
  const y = Math.round(pos.y + pos.height / 2 - 25)
  await page.mouse.click(x, y)
  await expectPointerSelection(page, x, y)
  await tiles.press('ArrowLeft')
  await expect(map(page).getByText(/Стрелки — двигать/)).toBeVisible()
  expect(log.events()).not.toContain('location_selected')
  await page.keyboard.press('Escape')
  await expect(button(page, 'На карте')).toBeFocused()
})

if (process.env.PW_ENGINE === 'firefox') {
  test('Карта • подсказки при минимальном шрифте 20 px не сдвигают точку касания', async ({ baseURL }) => {
    const browser = await firefox.launch({
      firefoxUserPrefs: { 'font.minimum-size.x-western': 20, 'font.minimum-size.x-cyrillic': 20 },
    })
    try {
      for (const [width, height] of [
        [370, 810],
        [650, 810],
        [320, 658],
        [768, 900],
        [320, 680],
        [600, 900],
      ]) {
        const page = await browser.newPage({
          baseURL,
          locale: 'ru-RU',
          reducedMotion: 'reduce',
          serviceWorkers: 'block',
        })
        await localMap(page.context(), baseURL)
        await page.setViewportSize({ width, height })
        const partial = width === 768
        if (partial) await page.route('https://tile.openstreetmap.org/7/77/40.png', (r) => r.abort())
        await page.goto('/')
        await button(page, 'На карте').click()
        const tiles = map(page).locator('.leaflet-container')
        await expect(tiles.locator('.leaflet-tile-loaded').first()).toBeVisible()
        await expect(tiles).toHaveAttribute('aria-busy', 'false')
        await page.evaluate(() => document.fonts.ready)
        if (partial) await expect(map(page)).toContainText('Карта не загрузилась')
        const pending = width === 600 || height === 680
        if (pending) {
          await page.evaluate(() => (document.documentElement.dataset.gpsPending = 'yes'))
          await button(page, 'Моё местоположение').click()
          await expect(map(page)).toContainText('Определяем место')
        } else if (width === 320) {
          await coordinates(page).fill('12.5123, 37.624')
          await coordinates(page).press('Enter')
          await expect(map(page)).toContainText('вне зоны')
        }
        const box = (await tiles.boundingBox())!
        const x = Math.round(box.x + box.width / 2 + 28)
        const y = Math.round(box.y + box.height / 2 + (partial ? -72 : 18))
        await page.mouse.click(x, y)
        await expectPointerSelection(page, x, y)
        expect(await tiles.boundingBox()).toEqual(box)
        if (pending) {
          await page.evaluate(() => window.dispatchEvent(new Event('gps-timeout')))
          await expect(map(page)).not.toContainText('Не удалось определить место')
          await expectPinAt(page, x, y)
        }
        await page.close()
      }
    } finally {
      await browser.close()
    }
  })
}

test.describe('Карта на телефоне', () => {
  test.use({ viewport: { width: 360, height: 720 }, isMobile: mobileViewport, hasTouch: true })
  test('Метка остаётся в точке касания', async ({ page }) => checkMapPin(page, true))

  test('После отказа геолокации новое касание ставит метку без смещения карты', async ({ page }) => {
    await page.goto('/')
    await page.evaluate(() => (document.documentElement.dataset.gpsDenied = 'yes'))
    await button(page, 'На карте').tap()
    await coordinates(page).fill('56.6, 38.55')
    const tiles = map(page).locator('.leaflet-container')
    await expect(tiles.locator('.leaflet-tile-loaded').first()).toBeVisible()
    await expect(tiles.locator('.leaflet-tile:not(.leaflet-tile-loaded)')).toHaveCount(0)
    await button(page, 'Моё местоположение').tap()
    await expect(map(page)).toContainText('Нет доступа к геолокации')
    await expect(map(page)).toContainText('Переславль-Залесский')
    const box = (await tiles.boundingBox())!
    const x = Math.round(box.x + box.width / 2 - 36)
    const y = Math.round(box.y + box.height / 2 + 17)
    await page.touchscreen.tap(x, y)
    await expectPointerSelection(page, x, y)
    expect(await tiles.boundingBox()).toEqual(box)
    await expect(map(page)).not.toContainText('Нет доступа к геолокации')
  })

  test('Короткое окно • поиск над полем оставляет доступ к карте, отмена сохраняет запрос', async ({
    page,
  }) => {
    await page.goto('/')
    await choose(page, 'crop', 'Перец')
    const field = place(page)
    await field.tap()
    await page.setViewportSize({ width: 360, height: 380 })
    await field.fill('Неизвестный посёлок')
    await expect(page.getByRole('status')).toContainText('ближайший город')
    const trigger = button(page, 'На карте')
    await expect(trigger).toBeInViewport({ ratio: 1 })
    await trigger.tap()
    await expect(map(page)).toBeVisible()
    await map(page).getByRole('button', { name: 'Закрыть' }).tap()
    await expect(field).toHaveValue('Неизвестный посёлок')
    await expect(submit(page)).toBeDisabled()
    await page.setViewportSize({ width: 320, height: 568 })
    await field.fill('Переславль Залесский')
    await field.press('Enter')
    await expect(field).toHaveValue('Переславль-Залесский')
    await page.evaluate(() => document.fonts.ready)
    expect(await field.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  })

  test('В альбомной ориентации выбор и подтверждение помещаются рядом с картой', async ({ page }) => {
    await page.setViewportSize({ width: 667, height: 375 })
    await page.goto('/')
    await button(page, 'Вечерняя тема').tap()
    await button(page, 'На карте').tap()
    const tiles = map(page).locator('.leaflet-container')
    await expect(tiles.locator('.leaflet-tile-loaded').first()).toBeVisible()
    await expect(tiles).toBeInViewport({ ratio: 1 })
    const box = (await tiles.boundingBox())!
    const x = Math.round(box.x + box.width / 2 + 25)
    const y = Math.round(box.y + box.height / 2 - 25)
    await page.touchscreen.tap(x, y)
    await expectPointerSelection(page, x, y)
    await expect(coordinates(page)).toBeInViewport({ ratio: 1 })
    await expect(apply(page)).toBeInViewport({ ratio: 1 })
    await apply(page).tap()
    await expect(map(page)).toHaveCount(0)
    await expect(place(page)).not.toHaveValue('')
  })

  test('Пропажа ошибки частичной загрузки не сдвигает точку касания', async ({ page }) => {
    await page.route('https://tile.openstreetmap.org/7/77/40.png', (route) => route.abort())
    await page.goto('/')
    await button(page, 'На карте').tap()
    const warning = map(page).getByText(/Карта не загрузилась/)
    await expect(warning).toBeVisible()
    const tiles = map(page).locator('.leaflet-container')
    const box = (await tiles.boundingBox())!
    // Верхний фрагмент 7/77/39 доступен, а под центром 7/77/40 не загрузился.
    const x = Math.round(box.x + box.width / 2 + 34)
    const y = Math.round(box.y + box.height / 2 - 72)
    await page.touchscreen.tap(x, y)
    await expect(warning).toBeHidden()
    await expectPointerSelection(page, x, y)
    expect(await tiles.boundingBox()).toEqual(box)
  })

  test('Отказ от геолокации оставляет выбор точки касанием', async ({ page }) => {
    await page.goto('/')
    await page.evaluate(() => (document.documentElement.dataset.gpsDenied = 'yes'))
    await button(page, 'На карте').tap()
    await button(page, 'Моё местоположение').tap()
    await expect(page.locator('html')).toHaveAttribute('data-gps-calls', '1')
    await expect(apply(page)).toBeDisabled()
    await expect(map(page)).not.toContainText(/Яндекс|Выбор точки/)
    const tiles = map(page).locator('.leaflet-container')
    await expect(tiles.locator('.leaflet-tile-loaded').first()).toBeVisible()
    await expect(tiles.locator('.leaflet-tile:not(.leaflet-tile-loaded)')).toHaveCount(0)
    await tiles.tap()
    await expect(apply(page)).toBeEnabled()
    expect(await map(page).evaluate((d) => d.scrollWidth - d.clientWidth)).toBeLessThanOrEqual(1)
    await apply(page).tap()
    await expect(map(page)).toHaveCount(0)
    await expect(place(page)).not.toHaveValue('')
  })
})
