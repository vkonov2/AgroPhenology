import { expect, test, type APIResponse, type Page } from '@playwright/test'
import {
  mobileViewport,
  advice,
  api,
  button,
  calculate,
  change,
  choose,
  crop,
  date,
  details,
  expectInlineResult,
  layer,
  observe,
  potatoResult,
  start,
  submit,
} from './garden'

test('Сравнение мест • F5 до и после расчёта сохраняет дату и переход к первой неделе', async ({ page }) => {
  const log = observe(page)
  await potatoResult(page)
  const day = date(page, '07-15')
  await day.click()
  await change(page, 'place', 'Коломна')
  await page.reload()
  await expect(day).toHaveAttribute('aria-pressed', 'true')
  await calculate(page).click()
  await expect(details(page)).toContainText('1 из 5')
  await expect(day).toHaveAttribute('aria-pressed', 'true')
  const jump = button(page, /Первая неделя с сигналом/)
  await expect(jump).toBeVisible()
  await page.reload()
  await expect(jump).toBeVisible()
  await expect(day).toHaveAttribute('aria-pressed', 'true')
  expect(log.forPath('forecast')).toHaveLength(2)
  await jump.click()
  await expect(date(page, '07-19')).toHaveAttribute('aria-pressed', 'true')
  await expect(details(page)).toContainText('2 из 5')
})

test('Слои • скрытие метки не отменяет работу в выбранный день', async ({ page }) => {
  const log = observe(page)
  await potatoResult(page)
  await advice(page).click()
  await expect(date(page, '07-12').locator('.inspection')).toBeVisible()
  await layer(page, 'Профилактика').uncheck()
  await expect(date(page, '07-12').locator('.inspection')).not.toBeVisible()
  await expect(page.locator('.daily')).toContainText('Осмотр растений')
  await expect(date(page, '07-12')).toHaveAccessibleName(/Осмотр растений/)
  await button(page, /10–23 мая/).click()
  await layer(page, 'Посадка').uncheck()
  await expect(date(page, '05-10').locator('.job')).not.toBeVisible()
  await expect(page.locator('.daily')).toContainText('Посадка')
  await expect(date(page, '05-10')).toHaveAccessibleName(/Посадка/)
  expect(log.forPath('forecast')).toHaveLength(1)
  expect(log.forPath('recommendations')).toHaveLength(1)
})

const yes = 'Хочу попробовать в сезоне'
const no = 'Пока нет'
const receipt = (p: Page) => p.locator('.interest').filter({ hasText: 'Ответ сохранён' })

test('Один визит • после F5 показан последний подтверждённый ответ из другой вкладки', async ({ page }) => {
  await potatoResult(page)
  await button(page, yes).click()
  await expect(receipt(page)).toContainText(yes)
  const second = await page.context().newPage()
  await potatoResult(second)
  await expect(receipt(second)).toContainText(yes)
  await button(second, 'Изменить ответ').click()
  await button(second, no).click()
  await expect(receipt(second)).toContainText(no)
  await second.close()
  const log = observe(page)
  await page.reload()
  await expect(receipt(page)).toContainText(no)
  expect(log.forPath('interest').filter((r) => r.method() === 'POST')).toHaveLength(0)
  expect(log.events()).toEqual([])
})

// Не отзываем cookie посреди секундного показа профилактики. Иначе при
// медленном открытии второй вкладки 404 приходит раньше проверяемого действия.
async function finishFirstVisit(page: Page) {
  const exposure = page.waitForResponse(
    (response) =>
      response.url().endsWith(api + 'events') &&
      response.request().postDataJSON()?.name === 'advice_available_view',
  )
  await potatoResult(page)
  await advice(page).scrollIntoViewIfNeeded()
  expect((await exposure).ok()).toBe(true)
  await button(page, no).click()
  await expect(receipt(page)).toContainText(no)
  await page.context().clearCookies()
}

test('Новый визит • пересчёт в старой вкладке обновляет подтверждённый ответ', async ({ page }) => {
  await finishFirstVisit(page)
  const second = await page.context().newPage()
  await potatoResult(second)
  await button(second, yes).click()
  await expect(receipt(second)).toContainText(yes)
  await second.close()

  const log = observe(page)
  const response = page.waitForResponse('**/api/v1/forecast')
  await button(page, 'Пересчитать').click()
  expect((await response).status()).toBe(200)
  await expect(receipt(page)).toContainText(yes)
  await page.reload()
  await expect(receipt(page)).toContainText(yes)
  expect(log.forPath('interest').filter((r) => r.method() === 'POST')).toHaveLength(0)
})

test('Отказ sessionStorage • F5 не возвращает старую культуру и её осмотр', async ({ page }) => {
  await potatoResult(page)
  await advice(page).click()
  await expect(date(page, '07-12').locator('.inspection')).toBeVisible()
  // Чтение и удаление доступны, отказ возникает только при записи нового состояния.
  await page.evaluate(() => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (this === sessionStorage && key === 'dacha')
        throw new DOMException('Нет места', 'QuotaExceededError')
      original.call(this, key, value)
    }
  })
  await change(page, 'crop', 'Яблоня')
  await calculate(page).click()
  await expect(details(page)).toContainText('Парша яблони')
  await expect.soft(page.getByRole('status').filter({ hasText: 'Браузер не сохраняет выбор' })).toBeVisible()
  await page.reload()
  await expect(crop(page)).toBeVisible()
  await expect(page.locator('.inspection')).toHaveCount(0)
})

test('Повреждённый ID • после F5 можно заново рассчитать риск для сохранённой пары', async ({ page }) => {
  await potatoResult(page)
  await advice(page).click()
  await expect(date(page, '07-12').locator('.inspection')).toBeVisible()
  await page.evaluate(() => {
    const saved = JSON.parse(sessionStorage.dacha)
    sessionStorage.dacha = JSON.stringify({ ...saved, forecast_id: 'invalid-id' })
  })
  const log = observe(page)
  await page.reload()
  await expect(calculate(page)).toBeEnabled()
  await expect(page.locator('.pair')).toContainText('Картофель')
  await expect(page.locator('.pair')).toContainText('Истра')
  await expect(page.locator('[data-week],.inspection')).toHaveCount(0)
  expect(log.forPath('forecast')).toHaveLength(0)
  expect(log.forPath('recommendations')).toHaveLength(0)
  await calculate(page).click()
  await expect(details(page)).toContainText('4 из 5')
  expect(log.forPath('forecast')).toHaveLength(1)
})

// Сервер уже завершил действие. Задерживаем только доставку его ответа до смены экрана.
async function holdPost(page: Page, path: 'forecast' | 'interest' | 'events') {
  let ready!: (response: APIResponse) => void
  let release!: () => void
  let finish!: () => void
  const saved = new Promise<APIResponse>((resolve) => {
    ready = resolve
  })
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const delivered = new Promise<void>((resolve) => {
    finish = resolve
  })
  await page.route('**' + api + path, async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    if (path === 'events' && route.request().postDataJSON().name !== 'week_open') return route.continue()
    const response = await route.fetch()
    ready(response)
    await gate
    try {
      await route.fulfill({ response })
    } finally {
      finish()
    }
  })
  return { saved, release, delivered }
}

test('Ответ 404 • запоздалое событие старого визита не снимает новый расчёт яблони', async ({ page }) => {
  const log = observe(page)
  await potatoResult(page, { waitForView: true })
  await page.context().clearCookies()
  const pending = await holdPost(page, 'events')
  const stale = page.waitForResponse(
    (r) => r.url().endsWith(api + 'events') && r.request().postDataJSON().name === 'week_open',
  )
  try {
    await date(page, '07-19').click()
    const response = await pending.saved
    expect(response.status()).toBe(404)
    expect((await response.json()).error.code).toBe('VISIT_EXPIRED')
    await change(page, 'crop', 'Яблоня')
    await calculate(page).click()
    await expect(details(page)).toContainText('Парша яблони')
    await expect.poll(() => log.events().filter((e) => e === 'forecast_view')).toHaveLength(2)
  } finally {
    pending.release()
  }
  await pending.delivered
  await (await stale).finished()
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  )
  await expect(page.locator('.expiry')).toHaveCount(0)
  await expect(details(page)).toContainText('Парша яблони')
  await page.reload()
  await expect(details(page)).toContainText('Парша яблони')
  expect(log.forPath('forecast')).toHaveLength(2)
})

test('Ответ 404 • открытие недели после смены визита в другой вкладке снимает старый ответ', async ({
  page,
}) => {
  await finishFirstVisit(page)
  const second = await page.context().newPage()
  await potatoResult(second)
  await button(second, yes).click()
  await expect(receipt(second)).toContainText(yes)
  await second.close()
  const log = observe(page)
  const pending = await holdPost(page, 'events')
  try {
    await date(page, '07-19').click()
    const response = await pending.saved
    expect(response.status()).toBe(404)
    expect((await response.json()).error.code).toBe('VISIT_EXPIRED')
  } finally {
    pending.release()
  }
  await pending.delivered
  await expect(page.locator('.expiry')).toBeVisible()
  await expect(page.locator('.interest,[data-week]')).toHaveCount(0)
  await expect(calculate(page)).toBeEnabled()
  expect(log.forPath('forecast')).toHaveLength(0)
  await calculate(page).click()
  await expect(receipt(page)).toContainText(yes)
  expect(log.forPath('forecast')).toHaveLength(1)
  expect(log.forPath('interest')).toHaveLength(0)
})

test.describe('Медленная сеть на телефоне', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: mobileViewport, hasTouch: true })

  test('Запоздавший расчёт не перекрывает редактор и не сбрасывает новый выбор', async ({ page }) => {
    await start(page)
    const pending = await holdPost(page, 'forecast')
    try {
      await calculate(page).tap()
      await pending.saved
      await button(page, 'Изменить').tap()
      await choose(page, 'crop', 'Яблоня')
    } finally {
      pending.release()
    }
    await pending.delivered
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    )
    await expect(page.locator('dialog[open]')).toHaveCount(1)
    await expect(crop(page)).toHaveValue('Яблоня')
    await submit(page).tap()
    await expect(page.getByRole('heading', { name: 'Яблоня' })).toBeVisible()
    await expect(page.locator('[data-week]')).toHaveCount(0)
  })

  test('Закрытие карточки не даёт отправить второй ответ до подтверждения первого', async ({ page }) => {
    const log = observe(page)
    await potatoResult(page)
    const pending = await holdPost(page, 'interest')
    try {
      await button(page, yes).tap()
      await pending.saved
      await page.locator('.open-week').tap()
      await expect(page.getByRole('dialog')).toBeVisible()
      await expect(page.getByRole('dialog').locator('.interest')).toHaveCount(0)
      await button(page, 'Закрыть').tap()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(button(page, no)).toBeDisabled()
      await expect(button(page, yes)).toBeDisabled()
    } finally {
      pending.release()
    }
    await pending.delivered
    await expect(receipt(page)).toContainText(yes)
    await button(page, 'Изменить ответ').tap()
    await button(page, no).tap()
    await expect(receipt(page)).toContainText(no)
    await page.reload()
    await expect(receipt(page)).toContainText(no)
    expect(log.forPath('interest').filter((r) => r.method() === 'POST')).toHaveLength(2)
  })

  test('Смена культуры в том же визите сохраняет запоздалое подтверждение интереса', async ({ page }) => {
    const log = observe(page)
    await potatoResult(page)
    const pending = await holdPost(page, 'interest')
    try {
      await button(page, yes).tap()
      await pending.saved
      await change(page, 'crop', 'Яблоня')
      await calculate(page).tap()
      await expectInlineResult(page)
      await expect(button(page, no)).toBeDisabled()
      await page.locator('.open-week').tap()
      await expect(details(page)).toContainText('Парша яблони')
    } finally {
      pending.release()
    }
    await pending.delivered
    await expect(details(page)).toContainText('Парша яблони')
    await button(page, 'Закрыть').tap()
    await expect(receipt(page)).toContainText(yes)
    expect(log.forPath('interest').filter((r) => r.method() === 'POST')).toHaveLength(1)
  })
})

test('Пересчёт • поздний ответ не отменяет более свежий выбор в этой вкладке', async ({ page }) => {
  await potatoResult(page)
  const forecast = await holdPost(page, 'forecast')
  await button(page, 'Пересчитать').click()
  try {
    await forecast.saved
    await button(page, yes).click()
    await expect(receipt(page)).toContainText(yes)
  } finally {
    forecast.release()
  }
  await forecast.delivered
  await expect(button(page, 'Пересчитать')).toBeEnabled()
  await expect(receipt(page)).toContainText(yes)
  await page.reload()
  await expect(receipt(page)).toContainText(yes)
})
