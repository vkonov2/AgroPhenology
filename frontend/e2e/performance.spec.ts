import { expect, firefox, test, type Page } from '@playwright/test'
import {
  api,
  band,
  button,
  calculate,
  choose,
  crop,
  expectInlineResult,
  observe,
  option,
  submit,
} from './garden'

test('Иллюстрации культур нужны только при выборе и не блокируют его при ошибке загрузки', async ({
  page,
}) => {
  const requests: string[] = []
  await page.route(/\/botanical(?:-orchard)?\.webp$/, (route) => {
    requests.push(route.request().url())
    return route.abort()
  })
  await page.goto('/')
  await expect(crop(page)).toBeEnabled()
  expect(requests).toHaveLength(0)
  await crop(page).click()
  const potato = option(page, 'Картофель')
  await expect(potato).toBeVisible()
  await expect.poll(() => requests.some((url) => url.endsWith('/botanical.webp'))).toBe(true)
  await expect.poll(() => requests.some((url) => url.endsWith('/botanical-orchard.webp'))).toBe(true)
  await expect(option(page, 'Груша').locator('svg')).toBeVisible()
  await expect(potato.locator('.botanical')).toHaveCSS('background-image', /sprout\.svg/)
  await potato.click()
  await expect(crop(page)).toHaveValue('Картофель')
})

test('Рисунки восьми культур независимы, даже когда одна культура есть и в поле, и в списке', async ({
  page,
}) => {
  await page.goto('/')
  await choose(page, 'crop', 'Перец')
  await crop(page).click()
  await expect(page.locator('.illustrated[data-crop="pepper"]')).toHaveCount(2)
  const icons = page.locator('.botanical.illustrated svg')
  await expect(icons).toHaveCount(9)
  expect(
    await icons.evaluateAll((items) =>
      items.every((svg) => {
        const paint = svg.querySelector('radialGradient')
        return (
          paint &&
          document.querySelector('#' + CSS.escape(paint.id)) === paint &&
          svg.querySelector('g')?.getAttribute('fill') === `url(#${paint.id})`
        )
      }),
    ),
  ).toBe(true)
})

test('Все восемь акварелей в списке загружаются одним файлом и сохраняют порядок при поиске', async ({
  page,
}) => {
  await page.goto('/')
  const sheet = page.waitForResponse('**/botanical-orchard.webp')
  await crop(page).click()
  expect((await sheet).ok()).toBe(true)
  const cells = page.locator('.crop-list .illustrated')
  const positions = () =>
    cells.evaluateAll((items) => items.map((node) => getComputedStyle(node, '::after').backgroundPosition))
  const grid = await positions()
  expect(new Set(grid).size).toBe(8)
  await crop(page).fill('груш')
  expect(await positions()).toEqual([grid[7]])
  await crop(page).press('Enter')
  await expect(crop(page)).toHaveValue('Груша')
  expect(
    await page
      .locator('.input-wrap > .botanical')
      .evaluate((node) => getComputedStyle(node, '::after').backgroundPosition),
  ).toBe(grid[7])
})

test('Переход по Tab и смена темы после расчёта не запрашивают вечернюю панораму', async ({
  page,
  browserName,
}) => {
  const requests: string[] = []
  page.on('request', (request) => {
    if (request.url().endsWith('/garden-evening.webp')) requests.push(request.url())
  })
  await page.goto('/')
  const theme = button(page, 'Вечерняя тема')
  await page.locator('.brand').focus()
  await page.keyboard.press(browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab')
  await expect(theme).toBeFocused()
  await choose(page, 'crop', 'Картофель')
  await choose(page, 'place', 'Истра')
  await submit(page).click()
  await expect(calculate(page)).toBeEnabled()
  expect(requests).toHaveLength(0)
  // На широком экране перед расчётом видна миниатюра сада. В результате её нет.
  await calculate(page).click()
  await expect(page.locator('.garden-strip')).toHaveCount(0)
  await expect(page.locator('.interest')).toBeVisible()
  await theme.click()
  await expect(theme).toHaveAttribute('aria-pressed', 'true')
  await page.reload()
  await expect(page.locator('.interest')).toBeVisible()
  await expect(theme).toHaveAttribute('aria-pressed', 'true')
  expect(requests).toHaveLength(0)
})

test('На паузе, в справке и при уменьшении движения свет не следует за мышью', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  await expect(crop(page)).toBeEnabled()
  const position = () =>
    page
      .locator('.sunlight')
      .evaluate(
        (glow) =>
          new Promise<string>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve(glow.style.transform))),
          ),
      )
  const move = async (x: number) => {
    await page.mouse.move(x, 220)
    return position()
  }
  const fine = await page.evaluate(() => matchMedia('(any-pointer: fine)').matches)
  const start = await move(125)
  if (fine) expect(start).not.toBe('')
  await button(page, 'Как это работает').press('Enter')
  await expect(page.locator('dialog[open]')).toBeVisible()
  expect(await move(252)).toBe(start)
  await page.keyboard.press('Escape')
  await button(page, 'Приостановить анимацию').press('Enter')
  expect(await move(290)).toBe(start)
  await button(page, 'Включить анимацию').press('Enter')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await position()
  expect(await move(301)).toBe(start)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await position()
  const end = await move(313)
  if (fine) expect(end).not.toBe(start)
  else expect(end).toBe('')
})

async function checkWelcomeForm(page: Page) {
  await page.goto('/')
  await expect(crop(page)).toBeEnabled()
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [640, 360],
    [780, 360],
    [844, 390],
    [960, 540],
    [568, 320],
  ]) {
    await page.setViewportSize({ width, height })
    const problems = await page.locator('.hero').evaluate(async (hero) => {
      await document.fonts.ready
      const rect = (selector: string) => hero.querySelector(selector)!.getBoundingClientRect()
      const issues: string[] = []
      const sun = document.querySelector('.sun')!.getBoundingClientRect()
      const year = rect('h1 em')
      if (sun.width && sun.left < year.right && sun.top < year.bottom && sun.bottom > year.top)
        issues.push('Солнце перекрывает год')
      const map = rect('.open-map')
      if (rect('.picker:has(.open-map) label').right > map.left) issues.push('Карта перекрывает вопрос')
      if (rect('.picker:has(.open-map) .input-wrap').top < map.bottom) issues.push('Карта перекрывает поле')
      const text = new Range()
      text.selectNodeContents(hero.querySelector('.go')!.firstChild!)
      const label = text.getBoundingClientRect()
      const go = rect('.go')
      if (label.top < go.top || label.bottom > go.bottom) issues.push('Обрезан текст кнопки')

      // Empty inputs can report scrollWidth === clientWidth even for a clipped placeholder.
      for (const field of hero.querySelectorAll<HTMLInputElement>('input[placeholder]')) {
        const style = getComputedStyle(field, '::placeholder')
        const sample = document.createElement('span')
        sample.textContent = field.placeholder
        sample.style.cssText = 'position:fixed;visibility:hidden;white-space:nowrap;'
        for (const name of ['font-family', 'font-size', 'font-weight', 'letter-spacing'])
          sample.style.setProperty(name, style.getPropertyValue(name))
        document.body.append(sample)
        if (sample.offsetWidth > field.clientWidth) issues.push(field.placeholder)
        sample.remove()
      }
      return issues
    })
    expect(problems, width + '×' + height).toEqual([])
  }
  await choose(page, 'crop', 'Картофель')
  await choose(page, 'place', 'Истра')
  await expect(submit(page)).toBeEnabled()
  await submit(page).click()
  await button(page, 'Изменить').click()
  const placePicker = page.getByRole('dialog').locator('.picker:has(.open-map)')
  await expect(placePicker).toBeVisible()
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [414, 900],
    [844, 390],
    [1280, 800],
  ]) {
    await page.setViewportSize({ width, height })
    const clear = await placePicker.evaluate((picker) => {
      const rect = (selector: string) => picker.querySelector(selector)!.getBoundingClientRect()
      const map = rect('.open-map')
      return rect('label').right <= map.left && map.bottom <= rect('.input-wrap').top
    })
    expect(clear, 'Изменение места, ' + width + '×' + height).toBe(true)
  }
}

test('Кнопка карты, подсказки и подпись действия помещаются в обеих ориентациях', async ({ page }) => {
  await checkWelcomeForm(page)
})

if (process.env.PW_ENGINE === 'firefox')
  test('Кнопка карты, подсказки и подпись действия при минимальном шрифте 20 px', async ({ baseURL }) => {
    const browser = await firefox.launch({
      firefoxUserPrefs: { 'font.minimum-size.x-western': 20, 'font.minimum-size.x-cyrillic': 20 },
    })
    try {
      const page = await browser.newPage({
        baseURL,
        locale: 'ru-RU',
        reducedMotion: 'reduce',
        serviceWorkers: 'block',
      })
      await checkWelcomeForm(page)
    } finally {
      await browser.close()
    }
  })

test('Курсив нужен только на главной, полные шрифты для русского интерфейса не загружаются', async ({
  page,
}) => {
  const fonts: string[] = []
  // Interception disables the HTTP cache, giving both pages a cold start.
  await page.route('**/*.woff2', (route) => {
    fonts.push(new URL(route.request().url()).pathname)
    return route.continue()
  })
  await page.goto('/')
  await expect(crop(page)).toBeEnabled()
  await page.evaluate(() => document.fonts.ready)
  expect(fonts.some((url) => url.includes('literata-year'))).toBe(true)
  expect(fonts.filter((url) => url.includes('-wght-'))).toEqual([])

  await choose(page, 'crop', 'Картофель')
  await choose(page, 'place', 'Истра')
  await submit(page).click()
  await calculate(page).click()
  await expect(page.locator('.interest')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  fonts.length = 0
  await page.reload()
  await expect(page.locator('.interest')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  expect(fonts.filter((url) => /literata-year|italic|-wght-/.test(url))).toEqual([])
})

test('При зависании шрифтов можно рассчитать риск и восстановить результат', async ({ page }) => {
  const report = observe(page)
  let release!: () => void
  const hold = new Promise<void>((resolve) => {
    release = resolve
  })
  const held: string[] = []
  await page.route('**/*.woff2', async (route) => {
    held.push(route.request().url())
    await hold
    await route.continue()
  })
  try {
    await page.setViewportSize({ width: 390, height: 844 })
    // Some browsers wait for pending fonts before firing window.load.
    await page.goto('/', { waitUntil: 'domcontentloaded' })
    await expect(crop(page)).toBeEnabled()
    await expect.poll(() => held.length).toBeGreaterThan(0)
    await choose(page, 'crop', 'Картофель')
    await choose(page, 'place', 'Истра')
    await submit(page).click()
    // If F5 interrupts delivery, the journal legitimately retries the same event.
    const shown = page.waitForResponse(
      (response) =>
        response.url().endsWith(api + 'events') &&
        response.status() === 204 &&
        response.request().postDataJSON()?.name === 'forecast_view',
    )
    await calculate(page).click()
    await expectInlineResult(page)
    await (await shown).finished()
    held.length = 0
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.locator('.open-week')).toBeVisible()
    await expect(page.locator('.interest')).toBeVisible()
    await expect.poll(() => held.length).toBeGreaterThan(0)
    expect(report.events().filter((event) => event === 'forecast_view')).toHaveLength(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  } finally {
    release()
  }
})

// An optional comparison, not a machine-dependent threshold in the acceptance tests.
type Sample = { fcp: number; ready: number; lcp: number; cls: number; bytes: number }
declare global {
  interface Window {
    dachaMeasure: Omit<Sample, 'bytes' | 'fcp'>
  }
}
async function settled(page: Page): Promise<Sample> {
  await page.waitForLoadState('networkidle')
  await page.evaluate(() => document.fonts.ready)
  // Let the last paint and web-font metric updates arrive before reading them.
  await page.waitForTimeout(630)
  return page.evaluate(() => ({
    ...window.dachaMeasure,
    fcp: Math.round(performance.getEntriesByName('first-contentful-paint')[0].startTime),
    bytes: (performance.getEntriesByType('resource') as PerformanceResourceTiming[]).reduce(
      (total, r) => total + r.transferSize,
      0,
    ),
  }))
}
function median(samples: Sample[]) {
  const field = (key: keyof Sample) =>
    samples.map((x) => x[key]).sort((a, b) => a - b)[Math.floor(samples.length / 2)]
  return {
    fcp: field('fcp'),
    ready: field('ready'),
    lcp: field('lcp'),
    cls: field('cls'),
    bytes: field('bytes'),
  }
}

function target(label: string, address?: string) {
  const url = address && new URL(address)
  if (!url || !['127.0.0.1', 'localhost'].includes(url.hostname) || !url.port || url.port === '8080')
    throw new Error('Для замера нужен локальный тестовый адрес')
  return { label, origin: url.origin, home: [] as Sample[], restored: [] as Sample[] }
}

if (process.env.DACHA_PERF === '1')
  test('Замер главной и восстановления на ограниченном соединении', async ({
    browser,
    browserName,
    baseURL,
  }) => {
    test.setTimeout(300_000)
    expect(browserName).toBe('chromium')
    const targets = [target('Текущая', baseURL)]
    if (process.env.DACHA_COMPARE_URL) targets.unshift(target('Исходная', process.env.DACHA_COMPARE_URL))
    for (let index = 0; index < 5; index++) {
      // Alternate the order to reduce bias from changes in the host load.
      for (const { label, origin, home, restored } of index % 2 ? [...targets].reverse() : targets) {
        const page = await browser.newPage({
          baseURL: origin,
          isMobile: true,
          hasTouch: true,
          viewport: { width: 390, height: 844 },
          reducedMotion: 'no-preference',
        })
        try {
          const session = await page.context().newCDPSession(page)
          await session.send('Network.enable')
          await session.send('Network.setCacheDisabled', { cacheDisabled: true })
          await session.send('Network.emulateNetworkConditions', {
            offline: false,
            latency: 120,
            downloadThroughput: 200000,
            uploadThroughput: 100000,
            connectionType: 'cellular4g',
          })
          await session.send('Emulation.setCPUThrottlingRate', { rate: 2 })
          await page.addInitScript(() => {
            const measure = (window.dachaMeasure = { cls: 0, lcp: 0, ready: 0 })
            let windowStart = 0,
              lastShift = 0,
              score = 0
            new PerformanceObserver((list) => {
              for (const entry of list.getEntries()) {
                const shift = entry as PerformanceEntry & { hadRecentInput: boolean; value: number }
                if (shift.hadRecentInput) continue
                if (!score || shift.startTime - lastShift >= 1000 || shift.startTime - windowStart >= 5000) {
                  windowStart = shift.startTime
                  score = 0
                }
                lastShift = shift.startTime
                score += shift.value
                measure.cls = Math.max(measure.cls, score)
              }
            }).observe({ type: 'layout-shift', buffered: true })
            new PerformanceObserver((list) => {
              for (const entry of list.getEntries()) measure.lcp = Math.round(entry.startTime)
            }).observe({ type: 'largest-contentful-paint', buffered: true })
            new MutationObserver((_, observer) => {
              if (document.querySelector('.choice,.open-week')) {
                measure.ready = Math.round(performance.now())
                observer.disconnect()
              }
            }).observe(document, { childList: true, subtree: true })
          })
          await page.goto('/')
          await expect(page.locator('.choice')).toBeVisible({ timeout: 20000 })
          home.push(await settled(page))
          await choose(page, 'crop', 'Картофель')
          await choose(page, 'place', 'Истра')
          await submit(page).click()
          await calculate(page).click()
          await expectInlineResult(page)
          await expect(band(page, '07-12')).toContainText(
            process.env.DACHA_HISTORICAL === '1' ? '3 из 5' : '4 из 5',
          )
          await page.waitForTimeout(470)
          await page.reload()
          await expect(page.locator('.open-week')).toBeVisible({ timeout: 20000 })
          restored.push(await settled(page))
          console.log(label, index + 1, home[index], restored[index])
        } finally {
          await page.close()
        }
      }
    }
    for (const { label, home, restored } of targets) {
      console.log(label, 'медиана, главная', median(home))
      console.log(label, 'медиана, восстановление', median(restored))
    }
  })

// Observe rendering opportunities for a foreground page. This is not a
// measurement of the display panel or a pass/fail limit on a developer's CPU.
if (process.env.DACHA_MOTION === '1')
  test('Фоновое движение • день, вечер, пауза и уменьшение движения', async ({
    page,
    browserName,
    baseURL,
  }) => {
    target('Текущая', baseURL)
    expect(browserName).toBe('chromium')
    test.setTimeout(360_000)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.goto('/')
    await expect(page.locator('.choice')).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Performance.enable')
    async function metrics() {
      const { metrics } = await cdp.send('Performance.getMetrics')
      return Object.fromEntries(metrics.map(({ name, value }) => [name, value]))
    }
    for (const mode of ['day', 'evening', 'paused', 'reduce']) {
      if (mode === 'evening') {
        await button(page, 'Вечерняя тема').click()
        await expect(page.locator('.app')).toHaveClass(/evening/)
      }
      if (mode === 'paused') await button(page, 'Приостановить анимацию').click()
      if (mode === 'reduce') {
        await button(page, 'Включить анимацию').click()
        await page.emulateMedia({ reducedMotion: 'reduce' })
      }
      await page.waitForTimeout(2200)
      const before = await metrics()
      const result = await page.evaluate(async () => {
        const gaps: number[] = []
        const active = () => document.getAnimations().filter((a) => a.playState === 'running').length
        const startCount = active()
        let long = 0
        const observer = new PerformanceObserver((list) => {
          long += list.getEntries().length
        })
        observer.observe({ type: 'longtask' })
        const tick = () => new Promise<number>((resolve) => requestAnimationFrame(resolve))
        const start = await tick()
        let prev = start
        while (prev - start < 60_000) {
          const now = await tick()
          gaps.push(now - prev)
          prev = now
        }
        long += observer.takeRecords().length
        observer.disconnect()
        gaps.sort((a, b) => a - b)
        return {
          rate: Number(((1000 * gaps.length) / (prev - start)).toFixed(2)),
          p95: Number(gaps[Math.ceil(gaps.length * 0.95) - 1].toFixed(2)),
          over32: gaps.filter((g) => g > 32).length,
          long,
          startCount,
          endCount: active(),
        }
      })
      const after = await metrics()
      console.log(
        mode,
        JSON.stringify({
          ...result,
          layouts: after.LayoutCount - before.LayoutCount,
          recalc: after.RecalcStyleCount - before.RecalcStyleCount,
        }),
      )
      if (mode === 'paused' || mode === 'reduce') {
        expect(result.startCount).toBe(0)
        expect(result.endCount).toBe(0)
      } else {
        expect(result.startCount).toBeGreaterThan(0)
        expect(result.endCount).toBeGreaterThan(0)
      }
    }
  })
