import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  mobileViewport,
  advice,
  band,
  button,
  calculate,
  choose,
  crop,
  date,
  details,
  expectInlineResult,
  month,
  observe,
  place,
  start,
  submit,
} from './garden'

async function noOverflow(page: Page) {
  await page.evaluate(() => document.fonts.ready)
  await expect
    .poll(() =>
      page.evaluate(() => {
        const html = document.documentElement
        const oversized = Array.from(document.querySelectorAll<HTMLElement>('dialog[open]')).some(
          (el) => el.scrollWidth > el.clientWidth + 1,
        )
        return html.scrollWidth <= html.clientWidth + 1 && !oversized
      }),
    )
    .toBe(true)
}

async function sevenColumns(page: Page) {
  await noOverflow(page)
  const days = page.locator('[data-date]:visible')
  await expect(days).toHaveCount(31)
  const positions = await days.evaluateAll((nodes) =>
    nodes.map((el) => {
      const { x, y, width, height } = el.getBoundingClientRect()
      return {
        x,
        y,
        width,
        height,
        clipped: el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1,
      }
    }),
  )
  const limit = page.viewportSize()!.width
  expect(positions.filter((box) => box.clipped || box.x < 0 || box.x + box.width > limit + 1)).toEqual([])
  expect(new Set(positions.map((box) => Math.round(box.x))).size).toBe(7)
  for (let i = 1; i < positions.length; i++) {
    const a = positions[i - 1]
    const b = positions[i]
    expect(b.x >= a.x + a.width - 1 || b.y >= a.y + a.height - 1).toBe(true)
  }
}

async function accessible(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze()
  expect(
    result.violations.map((v) => ({
      id: v.id,
      help: v.help,
      nodes: v.nodes.slice(0, 3).map((n) => [n.target, n.failureSummary]),
    })),
  ).toEqual([])
}

for (const [width, height] of [
  [360, 800],
  [390, 844],
  [768, 1024],
  [1440, 1000],
]) {
  test.describe(width + ' px', () => {
    const mobile = width < 960
    test.use({ viewport: { width, height }, isMobile: mobile && mobileViewport, hasTouch: mobile })
    const activate = (loc: Locator) => (mobile ? loc.tap() : loc.click())

    test('A12 • сетка без обрезки, панель, возврат фокуса и профилактика', async ({ page }, info) => {
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
      await page.goto('/')
      await expect(crop(page)).toBeVisible()
      await noOverflow(page)
      await choose(page, 'crop', 'Картофель')
      await choose(page, 'place', 'Истра')
      await activate(submit(page))
      await expect(calculate(page)).toBeVisible()
      await sevenColumns(page)
      await activate(calculate(page))
      if (mobile) {
        await expectInlineResult(page)
        const calendar = (await page.locator('.grid-card').boundingBox())!
        const question = (await page.locator('.interest').boundingBox())!
        expect(question.y).toBeGreaterThanOrEqual(calendar.y + calendar.height - 1)
        await expect(band(page, '07-12')).toBeInViewport({ ratio: 1 })
        await activate(page.locator('.open-week'))
      }
      await expect(details(page)).toContainText(/4 из 5/)
      await expect(page.locator('[aria-live]')).not.toHaveCount(0)
      if (mobile) {
        await expect(page.getByRole('dialog')).toBeVisible()
        await expect(page.getByRole('dialog').locator('.interest')).toHaveCount(0)
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).not.toBeVisible()
      }
      await sevenColumns(page)
      const chosen = date(page, '07-15')
      if (process.env.CAPTURE === '1' && width === 390) {
        await page.screenshot({
          path: info.outputPath('month-390.png'),
          fullPage: true,
          animations: 'disabled',
        })
      }
      await expect(chosen).toHaveAccessibleName(/15 июля 2027/i)
      const initial = await chosen.boundingBox()
      await activate(chosen)
      await expect(details(page)).toContainText(/12\s*[–—-]\s*18 июля/i)
      if (mobile) {
        const box = await page.getByRole('dialog').boundingBox()
        expect(box!.y + box!.height).toBeCloseTo(height, 0)
      } else {
        const sunday = await date(page, '07-18').boundingBox()
        const panel = await details(page).boundingBox()
        expect(panel!.x).toBeGreaterThanOrEqual(sunday!.x + sunday!.width)
        expect((await chosen.boundingBox())!.y).toBeCloseTo(initial!.y, 0)
      }
      await noOverflow(page)
      if (process.env.CAPTURE === '1' && (width === 390 || width === 1440)) {
        await page.screenshot({ path: info.outputPath('july-' + width + '.png'), animations: 'disabled' })
      }
      await activate(button(page, 'О болезни'))
      await expect(details(page)).toContainText(/Иллюстрация/i)
      await activate(advice(page))
      await expect(details(page)).toContainText('Проверенные сведения пока не добавлены')
      await noOverflow(page)
      if (mobile) {
        await activate(button(page, /Закрыть/i))
        await expect(chosen).toBeFocused()
      }
      await expect(date(page, '07-12')).toHaveAccessibleName(/Осмотр растений/i)
      expect(errors).toEqual([])
    })
  })
}

async function tabTo(page: Page, target: Locator, key: 'Tab' | 'Alt+Tab') {
  for (let i = 0; i < 35; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) break
    await page.keyboard.press(key)
  }
  await expect(target).toBeFocused()
  await expect
    .poll(() =>
      target.evaluate((el) => {
        if (!el.matches(':focus-visible')) return false
        // Ободок текстового поля охватывает иконку, значение и кнопку раскрытия.
        const box = el.closest('.input-wrap:focus-within') ?? el
        const style = getComputedStyle(box)
        return style.outlineStyle !== 'none' || (box !== el && style.boxShadow !== 'none')
      }),
    )
    .toBe(true)
}

test('A12 • сценарий только клавишами, доступные имена и видимый фокус', async ({ page, browserName }) => {
  await page.goto('/')
  await expect(crop(page)).toBeVisible()
  let forward: 'Tab' | 'Alt+Tab' = 'Tab'
  // В WebKit на macOS обычный Tab может обходить только поля. Если он
  // пропустил кнопки шапки, используем системный Option+Tab для полного обхода.
  if (browserName === 'webkit' && process.platform === 'darwin') {
    await page.keyboard.press('Tab')
    if (await crop(page).evaluate((el) => el === document.activeElement)) forward = 'Alt+Tab'
  }
  await tabTo(page, crop(page), forward)
  await page.keyboard.insertText('карт')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await tabTo(page, place(page), forward)
  await page.keyboard.insertText('Ист')
  await page.keyboard.press('Enter')
  await tabTo(page, submit(page), forward)
  await page.keyboard.press('Enter')
  await expect(calculate(page)).toBeVisible()
  await tabTo(page, calculate(page), forward)
  await page.keyboard.press('Enter')
  await expect(details(page)).toContainText(/4 из 5/)
  await tabTo(page, date(page, '07-12'), forward)
  for (const [key, md] of [
    ['ArrowRight', '07-13'],
    ['ArrowRight', '07-14'],
    ['ArrowRight', '07-15'],
    ['ArrowDown', '07-22'],
    ['ArrowUp', '07-15'],
  ]) {
    await page.keyboard.press(key)
    await expect(date(page, md)).toBeFocused()
  }
  await page.keyboard.press('Enter')
  await expect(details(page)).toContainText(/12\s*[–—-]\s*18 июля/)
  await tabTo(page, button(page, 'О болезни'), forward)
  await page.keyboard.press('Enter')
  await expect(details(page)).toContainText(/Иллюстрация/i)
  await tabTo(page, advice(page), forward)
  await page.keyboard.press('Enter')
  await expect(date(page, '07-12')).toHaveAccessibleName(/Осмотр растений/i)
})

for (const width of [390, 1440]) {
  test('A12 • быстрые стрелки до следующего кадра, ' + width + ' px', async ({ page, browserName }) => {
    await page.setViewportSize({ width, height: 844 })
    await start(page)
    await calculate(page).click()
    if (width === 390) {
      await expectInlineResult(page)
      await expect(band(page, '07-12')).toContainText('4 из 5')
    } else await expect(details(page)).toContainText('4 из 5')
    await date(page, '07-12').focus()
    // Dispatch each discrete event after React has committed the previous
    // selection, without waiting for the browser to paint the next frame.
    const run = (keys: string[]) =>
      page.evaluate(async (sequence) => {
        const days = []
        for (const key of sequence) {
          document.activeElement?.dispatchEvent(
            new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
          )
          await Promise.resolve()
          days.push(document.activeElement?.getAttribute('data-date')?.slice(5))
        }
        return days
      }, keys)
    expect(await run(Array(5).fill('ArrowRight'))).toEqual(['07-13', '07-14', '07-15', '07-16', '07-17'])
    await page.keyboard.press('Enter')
    await expect(details(page)).toContainText('17 июля')
    if (width === 390) {
      await page.keyboard.press('Escape')
      await expect(date(page, '07-17')).toBeFocused()
    }
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    expect(await run(['ArrowDown', 'ArrowDown', 'ArrowRight', 'ArrowLeft'])).toEqual([
      '07-24',
      '07-31',
      '08-01',
      '07-31',
    ])
    await expect(date(page, '07-31')).toBeFocused()
    await expect(date(page, '07-31')).toHaveAttribute('aria-pressed', 'true')
    // Inspect the first instant of focus, without waiting for the 470 ms
    // reveal. A retrying style assertion could miss a clipped focus ring.
    const lastWeek = band(page, '07-26')
    await lastWeek.evaluate((el) => {
      el.addEventListener(
        'focus',
        () => {
          el.dataset.initial = [
            getComputedStyle(el).clipPath,
            getComputedStyle(el.closest('.dates')!).opacity,
          ].join('/')
        },
        { once: true },
      )
    })
    await page.keyboard.press(browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab')
    await expect(lastWeek).toBeFocused()
    expect(await lastWeek.getAttribute('data-initial')).toBe('none/1')
  })
}

test('A12 • автоматические проверки WCAG на форме, в календаре и в мобильной панели', async ({ page }) => {
  await page.goto('/')
  await expect(crop(page)).toBeVisible()
  await accessible(page)
  await choose(page, 'crop', 'Картофель')
  await choose(page, 'place', 'Истра')
  await submit(page).click()
  await calculate(page).click()
  await expect(details(page)).toContainText(/4 из 5/)
  await accessible(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.locator('.open-week')).toBeVisible()
  await accessible(page)
  await date(page, '07-15').click()
  await button(page, 'О болезни').click()
  await advice(page).click()
  await expect(details(page)).toContainText('Запланируйте осмотр растений.')
  await accessible(page)
})

test('Анимация • движение, пауза и системное уменьшение движения', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  const wing = page.locator('.wing').first()
  await expect(wing).toHaveCSS('animation-play-state', 'running')
  await expect(wing).toHaveCSS('animation-name', 'beat')
  await button(page, 'Приостановить анимацию').click()
  await expect(wing).toHaveCSS('animation-play-state', 'paused')
  await button(page, 'Включить анимацию').click()
  await expect(wing).toHaveCSS('animation-play-state', 'running')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(wing).toHaveCSS('animation-name', 'none')
  await expect(page.locator('.motion')).toBeHidden()
})

test('A12 • длинное название культуры не накрывает действие при смене ширины', async ({ page }) => {
  await start(page, 'Земляника садовая')
  const heading = page.locator('.pair h1')
  await expect(heading).toHaveText('Земляника садовая')
  for (const width of [320, 360, 390, 590, 600, 720, 721, 768, 810, 959, 960, 1180, 1240, 1440]) {
    await page.setViewportSize({ width, height: 820 })
    await noOverflow(page)
    await expect
      .poll(
        async () => {
          const [a, b] = await Promise.all([heading.boundingBox(), button(page, 'Изменить').boundingBox()])
          return !!(a && b && (a.x + a.width <= b.x || a.y + a.height <= b.y || b.y + b.height <= a.y))
        },
        { message: width + ' px' },
      )
      .toBeTruthy()
    expect(await heading.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), width + ' px').toBeTruthy()
  }
})

test('Быстрый переход по году • клавиши, полное описание месяца и два разных маркера', async ({ page }) => {
  await start(page)
  await calculate(page).click()
  await expect(details(page)).toContainText('4 из 5')
  await advice(page).click()
  const july = button(page, 'Июл')
  await expect(july).toHaveAccessibleDescription(/Июль 2027.*Осмотр растений.*Есть сигнал/)
  await expect(july).toHaveClass(/with-work with-risk/)
  await july.press('ArrowLeft')
  await expect(button(page, 'Июн')).toBeFocused()
  await expect(month(page)).toHaveValue('6')
  await button(page, 'Июн').press('ArrowRight')
  await expect(july).toBeFocused()
  await expect(month(page)).toHaveValue('7')
})

test.describe('Сенсорное управление', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: mobileViewport, hasTouch: true })
  test('Перелистывание месяца и закрытие панели движением вниз', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Генерация сенсорного свайпа требует CDP')
    const requests = observe(page)
    const client = await page.context().newCDPSession(page)
    async function swipe(loc: Locator, dx: number, dy: number) {
      const box = (await loc.boundingBox())!
      const x = box.x + box.width / 2
      const y = box.y + box.height / 2
      await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
      for (let step = 1; step <= 5; step++)
        await client.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x: x + (dx * step) / 5, y: y + (dy * step) / 5 }],
        })
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    }
    await start(page)
    await swipe(date(page, '05-14'), -110, 0)
    await expect(month(page)).toHaveValue('6')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await calculate(page).tap()
    await expectInlineResult(page)
    await page.locator('.open-week').tap()
    await expect(details(page)).toContainText('4 из 5')
    await advice(page).tap()
    await expect(page.locator('.observation')).toBeInViewport()
    await expect(page.locator('.sheet .modal-head .badge')).toBeInViewport({ ratio: 1 })
    await swipe(page.locator('.sheet .modal-head h2'), 0, 118)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(date(page, '07-12')).toHaveAccessibleName(/Осмотр растений/)
    await date(page, '07-26').tap()
    await button(page, 'Закрыть').tap()
    await date(page, '07-26').evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await expect(page.locator('.month-name .badge')).toBeInViewport({ ratio: 1 })
    await swipe(date(page, '07-23'), -110, 0)
    await expect(month(page)).toHaveValue('8')
    await expect(page.locator('.month-name h2')).toHaveText('Август')
    await expect(page.locator('.month-name .badge')).toBeInViewport({ ratio: 1 })
    await expect(date(page, '08-01')).toBeInViewport({ ratio: 1 })
    expect(requests.forPath('forecast')).toHaveLength(1)
    expect(requests.forPath('recommendations')).toHaveLength(1)
  })
})

test.describe('Панель с анимацией', () => {
  test.use({
    viewport: { width: 360, height: 740 },
    isMobile: mobileViewport,
    hasTouch: true,
    reducedMotion: 'no-preference',
  })
  test('A12 • возврат фокуса после закрытия с анимацией на границе месяца', async ({ page }) => {
    await start(page)
    await calculate(page).tap()
    await expectInlineResult(page)
    await page.locator('.open-week').tap()
    await expect(details(page)).toContainText('4 из 5')
    await button(page, 'Закрыть').tap()
    await expect(date(page, '07-12')).toBeFocused()
    await month(page).selectOption('8')
    const first = date(page, '08-01')
    await first.tap()
    await expect(details(page)).toContainText('Недостаточно данных')
    await button(page, 'Закрыть').tap()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(first).toBeFocused()
    await expect(first).toBeInViewport({ ratio: 1 })
  })
})

test('A13 • пометка демо остаётся у обзора внизу короткого экрана', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 })
  await start(page)
  await calculate(page).click()
  await expectInlineResult(page)
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
  const badge = page.locator('.jump-list .badge')
  await expect(badge).toBeInViewport({ ratio: 1 })
  await expect(badge).toHaveAccessibleName(/Демо.*условные данные/)
  await badge.click()
  await expect(page.getByRole('dialog', { name: 'Демонстрационный календарь' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(badge).toBeFocused()
})
