import { expect, test, type Page } from '@playwright/test'
import { api, button, calculate, change, choose, mobileViewport, observe, place, submit } from './garden'

const map = (p: Page) => p.getByRole('dialog', { name: 'Место участка' })
const coordinates = (p: Page) => map(p).getByLabel(/Координаты или ссылка Яндекс Карт/i)
const apply = (p: Page) => map(p).getByRole('button', { name: 'Выбрать место', exact: true })
const exactPoint = /55\.782716|37\.648642/

test.beforeEach(async ({ context, baseURL }) => {
  const target = new URL(baseURL!)
  if (!['localhost', '127.0.0.1'].includes(target.hostname) || !target.port || target.port === '8080')
    throw new Error('Для тестов карты нужен изолированный локальный стенд')
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === target.origin) return route.continue()
    if (url.hostname === 'yandex.ru' && url.pathname.startsWith('/map-widget/'))
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Карты</title>' })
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
          ok({ coords: { latitude: 55.782716, longitude: 37.648642, accuracy: 8 } } as GeolocationPosition)
        },
      },
    })
  })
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
    await expect(map(page)).toContainText(/вне зоны/i)
    await expect(apply(page)).toBeDisabled()
  }
  for (const edge of ['53, 60', '57, 60', '57, 30']) {
    await field.fill(edge)
    await expect(apply(page)).toBeEnabled()
  }
  for (const invalid of [
    'https://yandex.ru.invalid/maps/?ll=37.65,55.8',
    'https://yandex.ru/maps/-/short',
    'https://yandex.ru/maps/org/123/?ll=37.65,55.8',
    'https://yandex.ru/maps/?ll=37.65,55.8&whatshere%5Bpoint%5D=30.2,55.19',
  ]) {
    await field.fill(invalid)
    await expect(apply(page)).toBeDisabled()
  }
  await field.press('Enter')
  await expect(field).toBeFocused()
  await field.fill('https://yandex.ru/maps/?ll=37.648642%2C55.782716&z=14')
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
  await expect(map(page)).toContainText('HTTPS')
  await expect(button(page, 'Моё местоположение')).toHaveCount(0)
  await coordinates(page).fill('55.7943584, 49.1114975')
  await apply(page).click()
  await expect(place(page)).toHaveValue('Казань')
  expect(await page.locator('html').getAttribute('data-gps-calls')).toBeNull()
})

test('Карта • метка Яндекса важнее центра экрана и совпадает с ячейкой Истры из списка', async ({ page }) => {
  const log = observe(page)
  await page.goto('/')
  await choose(page, 'crop', 'Картофель')
  await button(page, 'На карте').click()
  await coordinates(page).fill(
    'https://yandex.ru/maps/?ll=37.65%2C55.8&mode=whatshere&whatshere%5Bpoint%5D=36.8601454%2C55.9062267',
  )
  await apply(page).click()
  await expect(place(page)).toHaveValue('Истра')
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
  await button(page, 'Яндекс Карты').click()
  const widget = map(page).locator('iframe[title="Яндекс Карты"]')
  await expect(widget).toBeVisible()
  const src = new URL((await widget.getAttribute('src'))!)
  expect(src.origin).toBe('https://yandex.ru')
  expect(src.searchParams.get('ll')?.split(',').map(Number)).toEqual([37.65, 55.8])
  expect(decodeURIComponent(src.href)).not.toMatch(exactPoint)
  await apply(page).click()
  await submit(page).click()
  await calculate(page).click()
  await expect(button(page, 'Пересчитать')).toBeVisible()
  expect(log.bodies('forecast')[0].cell_id).toBe('ru_28_51')
  const storage = await page.evaluate(() => JSON.stringify([sessionStorage, localStorage, history.state]))
  expect(storage).not.toMatch(exactPoint)
  for (const request of log.requests) {
    const url = new URL(request.url())
    expect(decodeURIComponent(url.href)).not.toMatch(exactPoint)
    if (url.pathname.startsWith(api)) expect(request.postData() ?? '').not.toMatch(exactPoint)
  }
})

test.describe('Карта на телефоне', () => {
  test.use({ viewport: { width: 360, height: 720 }, isMobile: mobileViewport, hasTouch: true })
  test('Отказ от геолокации оставляет выбор точки касанием', async ({ page }) => {
    await page.goto('/')
    await page.evaluate(() => (document.documentElement.dataset.gpsDenied = 'yes'))
    await button(page, 'На карте').tap()
    await button(page, 'Моё местоположение').tap()
    await expect(page.locator('html')).toHaveAttribute('data-gps-calls', '1')
    await expect(apply(page)).toBeDisabled()
    await button(page, 'Выбор точки').tap()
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
