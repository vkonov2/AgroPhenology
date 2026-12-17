import { expect, test, type Page, type Route } from '@playwright/test'
import {
  advice,
  api,
  band,
  button,
  calculate,
  change,
  choose,
  crop,
  date,
  details,
  month,
  observe,
  place,
  potatoResult,
  start,
  submit,
} from './garden'

function gate() {
  let open!: () => void
  const promise = new Promise<void>((resolve) => {
    open = resolve
  })
  return { open, promise }
}

const unavailable = (route: Route) =>
  route.fulfill({
    status: 503,
    json: {
      error: {
        code: 'SOURCE_UNAVAILABLE',
        message: 'Временный сбой',
        request_id: '5ad4a069-b233-4169-810d-f411a24d543c',
      },
    },
  })

async function waitForRender(p: Page) {
  await p.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  )
}

test('A07 • запоздавший ответ картофеля не попадает в календарь яблони', async ({ page }) => {
  const fetched = gate()
  const release = gate()
  const delivered = gate()
  await page.route(
    '**/api/v1/forecast',
    async (route) => {
      const response = await route.fetch()
      fetched.open()
      await release.promise
      try {
        await route.fulfill({ response })
      } finally {
        delivered.open()
      }
    },
    { times: 1 },
  )
  await start(page)
  await calculate(page).click()
  await fetched.promise
  try {
    await change(page, 'crop', 'Яблоня')
    await expect(month(page)).toHaveValue('4')
    await calculate(page).click()
    await expect(details(page)).toContainText(/Парша яблони/i)
  } finally {
    release.open()
  }
  await delivered.promise
  await waitForRender(page)
  await expect(month(page)).toHaveValue('5')
  await expect(band(page, '05-17')).toBeVisible()
  await expect(details(page)).toContainText(/Парша яблони/i)
  await expect(page.locator('body')).not.toContainText(/фитофтороз/i)
  const stored = await page.evaluate(() => sessionStorage.dacha)
  expect(stored).not.toContain('potato')
})

test('A08 • двойной клик, потеря ответа после записи на сервер и явный пересчёт', async ({ page }) => {
  const log = observe(page)
  const release = gate()
  let initialId: string | undefined
  await page.route(
    '**/api/v1/forecast',
    async (route) => {
      const saved = await route.fetch()
      initialId = (await saved.json()).forecast_id
      await release.promise
      await route.abort('connectionreset')
    },
    { times: 1 },
  )
  await start(page)
  try {
    await calculate(page).dblclick()
  } finally {
    release.open()
  }
  await button(page, 'Повторить').click()
  await expect(band(page, '07-12')).toBeVisible()
  expect(initialId).toBeTruthy()
  expect(await page.evaluate(() => sessionStorage.dacha)).toContain(initialId)
  const response = page.waitForResponse('**/api/v1/forecast')
  await button(page, 'Пересчитать').click()
  const newId = (await (await response).json()).forecast_id
  expect(newId).not.toBe(initialId)
  await expect.poll(() => page.evaluate(() => sessionStorage.dacha)).toContain(newId)
  const bodies = log.bodies('forecast')
  expect(bodies).toHaveLength(3)
  expect(bodies[0]).toEqual(bodies[1])
  expect(bodies[1].request_id).not.toEqual(bodies[2].request_id)
  expect(log.events().filter((event) => event === 'forecast_click')).toHaveLength(2)
  await expect.poll(() => log.events().filter((event) => event === 'forecast_view')).toHaveLength(2)
})

test('A10 • сбой календаря, расчёта, профилактики, заявки и журнала не разрушает пройденные шаги', async ({
  page,
}) => {
  const log = observe(page)
  for (const path of ['calendar?*', 'forecast', 'recommendations?*', 'interest']) {
    await page.route('**' + api + path, unavailable, { times: 1 })
  }
  await page.route('**/api/v1/events', (route) => route.abort())
  await page.goto('/')
  await choose(page, 'crop', 'Картофель')
  await choose(page, 'place', 'Истра')
  await submit(page).click()
  await expect(button(page, 'Повторить')).toBeVisible()
  await expect(crop(page)).toHaveValue('Картофель')
  await expect(place(page)).toHaveValue('Истра')
  await button(page, 'Повторить').click()
  await calculate(page).click()
  await expect(month(page)).toHaveValue('5')
  await button(page, 'Повторить').click()
  await advice(page).click()
  await expect(details(page)).toContainText('4 из 5')
  await expect(date(page, '07-12')).not.toHaveAccessibleName(/Осмотр растений/i)
  await button(page, 'Повторить').click()
  await expect(date(page, '07-12')).toHaveAccessibleName(/Осмотр растений/i)
  await button(page, 'Пока нет').click()
  await expect(page.getByText('Ответ сохранён')).not.toBeVisible()
  await button(page, 'Повторить').click()
  await expect(page.getByText(/Ответ сохранён/)).toBeVisible()
  expect(log.forPath('calendar')).toHaveLength(2)
  expect(log.forPath('forecast')).toHaveLength(2)
  expect(log.forPath('recommendations')).toHaveLength(2)
  expect(log.forPath('interest')).toHaveLength(2)
  expect(log.events().filter((event) => event === 'error_view')).toHaveLength(4)
  expect(log.events().filter((event) => event === 'forecast_click')).toHaveLength(1)
})

for (const missing of ['all', 'some', 'none']) {
  test('A14 • сводка при отсутствии сигналов, пропуски ' + missing, async ({ page }) => {
    if (missing !== 'none') await page.setViewportSize({ width: 360, height: 640 })
    await page.route('**/api/v1/forecast', async (route) => {
      const response = await route.fetch()
      const result = await response.json()
      for (const week of result.weeks) {
        const absent = missing === 'all' || (missing === 'some' && week.start === '2027-07-12')
        Object.assign(week, {
          hits: 0,
          hit_years: [],
          valid: absent ? 0 : 5,
          level: absent ? 'insufficient' : 'none',
          missing_years: absent ? [2022, 2023, 2024, 2025, 2026] : [],
        })
      }
      await route.fulfill({ response, json: result })
    })
    await start(page)
    await calculate(page).click()
    const summary =
      missing === 'all' ? 'Для сводки не хватает наблюдений' : 'В доступные недели сигналов не было'
    await expect(page.locator('body')).toContainText(summary)
    const empty = page.locator('.empty-season')
    await expect(empty).toBeFocused()
    await expect(empty).toBeInViewport({ ratio: 1 })
    await expect(page.getByRole('status').filter({ hasText: summary })).toHaveCount(1)
    await expect(month(page)).toHaveValue('5')
    await expect(advice(page).and(page.locator(':enabled'))).toHaveCount(0)
  })
}

test('A02 • при включённой Метрике тестовый счётчик получает только имена целей', async ({ page }) => {
  const external: string[] = []
  await page.route('https://**/*', (route) => {
    external.push(route.request().url())
    return route.abort()
  })
  await page.route('**/api/v1/config', (route) =>
    route.fulfill({
      json: { mode: 'demo', metrika_enabled: true, metrika_id: '12345678', webvisor_enabled: false },
    }),
  )
  await page.addInitScript(() => {
    const calls: unknown[][] = []
    Object.assign(window, { calls, ym: (...values: unknown[]) => calls.push(values) })
  })
  await start(page)
  await calculate(page).click()
  await expect(details(page)).toContainText('4 из 5')
  const calls = () => page.evaluate(() => (window as unknown as { calls: unknown[][] }).calls)
  await expect.poll(async () => (await calls()).map((call) => call[2])).toContain('forecast_view')
  const goals = (await calls()).filter((call) => call[1] === 'reachGoal')
  expect(goals.map((call) => call.slice(1))).toEqual([
    ['reachGoal', 'calendar_view'],
    ['reachGoal', 'forecast_click'],
    ['reachGoal', 'forecast_view'],
  ])
  expect(JSON.stringify(await calls())).not.toMatch(/Картофель|Истра|mo_01|potato|[0-9a-f]{8}-[0-9a-f]{4}/i)
  expect(external.every((url) => /^https:\/\/mc\.yandex\.(ru|com)\/metrika\//.test(url))).toBe(true)
})

test('A08 • после истечения визита ждём подтверждение новой сессии перед повторным расчётом', async ({
  page,
}) => {
  const log = observe(page)
  await potatoResult(page, { waitForView: true })
  await page.context().clearCookies()
  const started = gate(),
    release = gate()
  await page.route(
    '**/api/v1/crops',
    async (route) => {
      started.open()
      await release.promise
      await route.continue()
    },
    { times: 1 },
  )
  await advice(page).click()
  await started.promise
  try {
    await expect(page.locator('.expiry')).toBeVisible()
    await expect(calculate(page)).toBeDisabled({ timeout: 1000 })
    await expect(page.locator('[data-week]')).toHaveCount(0)
  } finally {
    release.open()
  }
  await expect(calculate(page)).toBeEnabled()
  expect(log.forPath('crops')).toHaveLength(2)
  expect(log.forPath('forecast')).toHaveLength(1)
  await calculate(page).click()
  await expect(details(page)).toContainText('4 из 5')
  await expect.poll(() => log.events().filter((x) => x === 'calendar_view')).toHaveLength(2)
  await expect.poll(() => log.events().filter((x) => x === 'forecast_view')).toHaveLength(2)
  const events = log.events().length
  await page.reload()
  await expect(details(page)).toContainText('4 из 5')
  expect(log.events()).toHaveLength(events)
  expect(log.forPath('forecast')).toHaveLength(2)
})

test('A08 • при сетевой ошибке повтор восстановления не запускает расчёт', async ({ page }) => {
  const log = observe(page)
  await potatoResult(page, { waitForView: true })
  await page.context().clearCookies()
  await page.route('**/api/v1/crops', unavailable, { times: 1 })
  await advice(page).click()
  await expect(page.locator('.expiry')).toBeVisible()
  await expect(button(page, 'Повторить')).toBeVisible({ timeout: 1600 })
  await expect(calculate(page)).toBeDisabled()
  await button(page, 'Повторить').click()
  await expect(calculate(page)).toBeEnabled()
  expect(log.forPath('forecast')).toHaveLength(1)
  await calculate(page).click()
  await expect(details(page)).toContainText('4 из 5')
  expect(log.forPath('forecast')).toHaveLength(2)
})

test('A08 • открытие другой недели после истечения скрывает старые данные', async ({ page }) => {
  const log = observe(page)
  await potatoResult(page, { waitForView: true })
  await page.context().clearCookies()
  await date(page, '07-19').click()
  await expect(page.locator('.expiry')).toBeVisible({ timeout: 2000 })
  await expect(page.locator('[data-week]')).toHaveCount(0)
  await expect(calculate(page)).toBeEnabled()
  expect(log.forPath('forecast')).toHaveLength(1)
})

// Opt in on the isolated stack with the same SESSION_TTL_MINUTES. Do not
// advance the browser clock or manipulate cookies, visits or the database.
const minutes = Number(process.env.DACHA_TTL_MINUTES)
if (minutes === 1 || minutes === 30) {
  test('A08 • реальное время визита, активная и открытые бездействующие вкладки', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(minutes * 60_000 + 95_000)
    if (
      !baseURL ||
      !['127.0.0.1', 'localhost'].includes(new URL(baseURL).hostname) ||
      new URL(baseURL).port === '8080'
    )
      throw new Error('Используйте изолированный локальный стенд')
    const sessions = await Promise.all(
      Array.from({ length: 4 }, async () => {
        const p = await browser.newPage({
          baseURL,
          viewport: { width: 1280, height: 920 },
          reducedMotion: 'reduce',
        })
        const log = observe(p)
        await potatoResult(p, { waitForView: true })
        await advice(p).click()
        await expect(date(p, '07-12').locator('.inspection')).toBeVisible()
        await button(p, 'Пока нет').click()
        await expect(p.getByText('Ответ сохранён')).toBeVisible()
        return { p, log }
      }),
    )
    const [idle, open, week, layers] = sessions
    const at = Date.now()
    const elapsed = () => Math.round((Date.now() - at) / 1000)
    const ttl = minutes * 60_000
    const waitUntil = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, at + ms - Date.now())))
    try {
      console.log('Готовы четыре независимых визита. Ожидание по часам сервера и браузера.')
      await waitUntil(ttl * 0.6)
      await date(week.p, '07-15').click()
      await layers.p.getByRole('checkbox', { name: 'Сбор' }).uncheck()
      console.log(elapsed(), 'с. Два действия в разных визитах. Остальные вкладки не трогаем.')
      await waitUntil(ttl + (minutes === 1 ? 5000 : 60_000))
      console.log(elapsed(), 'с. Возврат на страницу после истечения срока неактивных визитов.')
      await Promise.all([idle.p.reload(), week.p.reload(), layers.p.reload(), date(open.p, '07-19').click()])
      for (const { p, log } of [idle, open]) {
        await expect(p.locator('.expiry')).toBeVisible()
        await expect(p.locator('[data-week],.inspection,.interest')).toHaveCount(0)
        await expect(calculate(p)).toBeEnabled()
        expect(log.forPath('forecast')).toHaveLength(1)
        await calculate(p).click()
        await expect(details(p)).toContainText('4 из 5')
        await expect(p.locator('.inspection')).toHaveCount(0)
        expect(log.forPath('forecast')).toHaveLength(2)
      }
      for (const { p, log } of [week, layers]) {
        await expect(date(p, '07-12').locator('.inspection')).toBeVisible()
        await expect(p.locator('.interest')).toContainText('Ответ сохранён')
        expect(log.forPath('forecast')).toHaveLength(1)
        expect(log.forPath('interest')).toHaveLength(1)
      }
      await expect(date(week.p, '07-15')).toHaveAttribute('aria-pressed', 'true')
      await expect(layers.p.getByRole('checkbox', { name: 'Сбор' })).not.toBeChecked()
    } finally {
      await Promise.all(sessions.map(({ p }) => p.close()))
    }
  })
}

// One real visit across the normal 30-minute expiry boundary. The short run
// exercises selectors and counts only. It cannot verify the server lifetime.
const walk = process.env.DACHA_WALK
if (walk === 'short' || walk === '36') {
  test('A08 • один визит, шесть культур и восстановление после поворота экрана', async ({ page, baseURL }) => {
    const url = new URL(baseURL!)
    if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !url.port || url.port === '8080')
      throw new Error('Укажите BASE_URL изолированного локального стенда')
    const duration = walk === '36' ? 36 * 60_000 : 0
    test.setTimeout(duration + 100_000)
    const log = observe(page)
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.name))
    page.on('response', (reply) => {
      if (reply.status() >= 400) errors.push(String(reply.status()) + ' ' + new URL(reply.url()).pathname)
    })
    const started = Date.now()
    const visit = async () =>
      (await page.context().cookies()).find((cookie) => cookie.name === 'visit' && cookie.httpOnly)?.value
    await potatoResult(page, { waitForView: true })
    const first = await visit()
    expect(!!first).toBe(true)
    const checkpoint = async (step: number, title: string) => {
      expect((await visit()) === first, 'Сервер сохранил исходный визит').toBe(true)
      await expect(page.locator('.expiry')).toHaveCount(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
      expect(errors).toEqual([])
      console.log(
        Math.round((Date.now() - started) / 1000),
        'с.',
        title,
        'Расчётов',
        log.forPath('forecast').length,
      )
      const delay = started + (step * duration) / 10 - Date.now()
      if (delay > 0) await new Promise<void>((resolve) => setTimeout(resolve, delay))
    }
    await date(page, '07-15').click()
    await advice(page).click()
    await button(page, 'Пока нет').click()
    await expect(page.getByText('Ответ сохранён')).toBeVisible()
    await checkpoint(1, 'Истра')
    await change(page, 'place', 'Коломна')
    await expect(page.locator('[data-week], .inspection')).toHaveCount(0)
    await calculate(page).click()
    await expect(details(page)).toContainText('1 из 5')
    await expect(date(page, '07-15')).toHaveAttribute('aria-pressed', 'true')
    await checkpoint(2, 'Коломна')
    await page.setViewportSize({ width: 390, height: 844 })
    await date(page, '07-19').click()
    await advice(page).click()
    await page.keyboard.press('Escape')
    await expect(date(page, '07-19').locator('.inspection')).toBeVisible()
    await page.setViewportSize({ width: 1440, height: 900 })
    await button(page, 'Вечерняя тема').click()
    await expect(page.locator('.app')).toHaveClass(/evening/)
    await checkpoint(3, 'Смена ориентации и темы')
    await page.reload()
    await expect(date(page, '07-19').locator('.inspection')).toBeVisible()
    await expect(page.locator('.interest')).toContainText('Пока нет')
    const others = ['Яблоня', 'Огурец', 'Лук', 'Земляника садовая', 'Томат']
    for (const [index, name] of others.entries()) {
      await change(page, 'crop', name)
      await expect(page.locator('.inspection, [data-week]')).toHaveCount(0)
      await calculate(page).click()
      await expect(details(page).locator('.count')).toBeVisible()
      await advice(page).click()
      await expect(page.locator('.inspection')).toHaveCount(1)
      if (!index) {
        await button(page, 'Изменить ответ').click()
        await button(page, 'Хочу попробовать в сезоне').click()
        await expect(page.getByText('Ответ сохранён')).toBeVisible()
      }
      await checkpoint(4 + index, name)
    }
    for (const [index, width] of [360, 1440].entries()) {
      await page.setViewportSize({ width, height: 820 })
      await page.reload()
      await expect(page.locator('.app')).toHaveClass(/evening/)
      await expect(page.locator('.inspection')).toHaveCount(1)
      await expect(page.locator('.interest')).toContainText('Хочу попробовать в сезоне')
      await checkpoint(9 + index, 'Восстановление при ширине ' + width)
    }
    await page.reload()
    await expect(page.locator('.inspection')).toHaveCount(1)
    await expect(page.locator('.interest')).toContainText('Хочу попробовать в сезоне')
    await checkpoint(10, 'Завершение')
    expect(log.forPath('forecast')).toHaveLength(7)
    expect(log.forPath('interest')).toHaveLength(2)
    expect(new Set(log.bodies('forecast').map((item) => item.crop_id)).size).toBe(6)
  })
}
