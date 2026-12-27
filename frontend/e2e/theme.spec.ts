import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import {
  advice,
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
  submit,
} from './garden'

const theme = (p: Page) => button(p, 'Вечерняя тема')

async function checkStillGarden(page: Page) {
  for (const item of ['.painting', '.landscape .sun', '.hero h1', '.choice']) {
    const region = page.locator(item)
    await expect(region).toBeVisible()
    await expect(region).toHaveCSS('opacity', '1')
    // A visible box can be transparent on the first frame of a paused fade.
    await expect(region).toHaveCSS('animation-name', 'none')
  }
}

test('Пауза после F5 • пейзаж, светило и форма остаются видимыми без повтора входа', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  for (const dark of [false, true]) {
    if (dark) {
      await page.setViewportSize({ width: 360, height: 640 })
      await theme(page).click()
    }
    await checkTheme(page, dark)
    await button(page, 'Приостановить анимацию').click()
    await page.reload()
    await checkTheme(page, dark)
    await checkStillGarden(page)
    await button(page, 'Включить анимацию').click()
    await checkStillGarden(page)
    await expect(page.locator('.sun > div')).toHaveCSS('animation-play-state', 'running')
  }
})

async function checkTheme(page: Page, dark: boolean) {
  await expect(theme(page)).toHaveAttribute('aria-pressed', String(dark))
  await expect(page.locator('html')).toHaveCSS('color-scheme', dark ? 'dark' : 'light')
  // В Chromium при круговой смене темы сохранить фокус можно до окончания анимации.
  await page.waitForFunction(
    () =>
      !document.documentElement.style.viewTransitionName &&
      (!CSS.supports('selector(:active-view-transition)') ||
        !document.documentElement.matches(':active-view-transition')),
  )
}

async function audit(page: Page, state: string) {
  await page.evaluate(() => document.fonts.ready)
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze()
  expect
    .soft(
      violations.map((v) => ({
        rule: v.id,
        nodes: v.nodes.slice(0, 4).map((n) => [n.target, n.failureSummary]),
      })),
      state,
    )
    .toEqual([])
}

test('Оформление после F5 • пауза и вечер остаются только в истории этой вкладки', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const log = observe(page)
  await page.goto('/')
  await button(page, 'Приостановить анимацию').click()
  await theme(page).click()
  await checkTheme(page, true)
  await page.reload()
  await checkTheme(page, true)
  await expect(button(page, 'Включить анимацию')).toBeVisible()
  await expect(crop(page)).toBeEnabled()
  expect(await page.evaluate(() => [localStorage.length, Object.keys(sessionStorage)])).toEqual([
    0,
    ['dacha-journal-v2'],
  ])
  expect(await page.evaluate(() => sessionStorage.getItem('dacha-journal-v2'))).not.toMatch(/paused|evening/)
  await choose(page, 'crop', 'Картофель')
  await choose(page, 'place', 'Истра')
  await submit(page).click()
  await calculate(page).click()
  const day = date(page, '07-15')
  await day.click()
  await change(page, 'place', 'Коломна')
  await page.reload()
  await checkTheme(page, true)
  await expect(page.locator('.app')).toHaveClass(/paused/)
  await expect(day).toHaveAttribute('aria-pressed', 'true')
  await calculate(page).click()
  await expect(details(page)).toContainText('1 из 5')
  await theme(page).click()
  await checkTheme(page, false)
  await page.reload()
  await checkTheme(page, false)
  await expect(button(page, /Первая неделя с сигналом/)).toBeVisible()
  await expect(details(page)).toContainText('1 из 5')
  await expect(day).toHaveAttribute('aria-pressed', 'true')
  expect(log.forPath('forecast')).toHaveLength(2)
  await theme(page).click()
  await checkTheme(page, true)
  const fresh = await page.context().newPage()
  await fresh.emulateMedia({ reducedMotion: 'no-preference' })
  await fresh.goto('/')
  await checkTheme(fresh, false)
  await expect(button(fresh, 'Приостановить анимацию')).toBeVisible()
  await fresh.close()
})

for (const motion of ['no-preference', 'reduce'] as const) {
  test(
    'Тема • выбор, расчёт и отметки сохраняются при смене оформления, motion=' + motion,
    async ({ page }) => {
      await page.emulateMedia({ reducedMotion: motion })
      const requests = observe(page)
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
      await page.goto('/')
      await checkTheme(page, false)
      await choose(page, 'crop', 'Картофель')
      await choose(page, 'place', 'Истра')
      await theme(page).press('Enter')
      await checkTheme(page, true)
      await expect(theme(page)).toBeFocused()
      await expect(crop(page)).toHaveValue('Картофель')
      await expect(place(page)).toHaveValue('Истра')
      if (motion === 'reduce') {
        await expect(page.locator('.motion')).toBeHidden()
        expect(
          await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length),
        ).toBe(0)
      } else {
        await button(page, 'Приостановить анимацию').click()
        await expect
          .poll(() =>
            page.evaluate(
              () =>
                document
                  .getAnimations()
                  .filter(
                    (a) => a.playState === 'running' && a.effect?.getComputedTiming().iterations === Infinity,
                  ).length,
            ),
          )
          .toBe(0)
        await button(page, 'Включить анимацию').click()
      }
      await submit(page).click()
      await checkTheme(page, true)
      expect(requests.forPath('forecast')).toHaveLength(0)
      await calculate(page).click()
      await expect(details(page)).toContainText('4 из 5')
      await date(page, '07-15').click()
      await advice(page).click()
      await expect(date(page, '07-12')).toHaveAccessibleName(/Осмотр растений/)
      await layer(page, 'Сбор').uncheck()
      await button(page, 'Пока нет').click()
      await expect(page.getByText('Ответ сохранён')).toBeVisible()
      const snapshot = await page.evaluate(() => sessionStorage.dacha)
      for (const dark of [false, true]) {
        await theme(page).click()
        await checkTheme(page, dark)
        await expect(month(page)).toHaveValue('7')
        await expect(date(page, '07-15')).toHaveAttribute('aria-pressed', 'true')
        await expect(details(page)).toContainText('4 из 5')
        await expect(date(page, '07-12')).toHaveAccessibleName(/Осмотр растений/)
        await expect(layer(page, 'Сбор')).not.toBeChecked()
        await expect(page.getByText('Ответ сохранён')).toBeVisible()
        expect(await page.evaluate(() => sessionStorage.dacha)).toEqual(snapshot)
      }
      for (const path of ['calendar', 'forecast', 'recommendations', 'interest'])
        expect(requests.forPath(path), path).toHaveLength(1)
      expect(errors).toEqual([])
    },
  )
}

test('Вечерняя тема • WCAG формы, выбора места, календаря и мобильной карточки', async ({ page }) => {
  await page.goto('/')
  await theme(page).click()
  await checkTheme(page, true)
  await expect(crop(page)).toBeVisible()
  await audit(page, 'форма')
  await choose(page, 'crop', 'Картофель')
  await place(page).click()
  await expect(option(page, 'Истра')).toBeVisible()
  await audit(page, 'открытый выбор места')
  await option(page, 'Истра').click()
  await submit(page).click()
  await expect(calculate(page)).toBeVisible()
  await audit(page, 'календарь до расчёта')
  await calculate(page).click()
  await expect(details(page)).toContainText('4 из 5')
  await audit(page, 'результат')
  await page.setViewportSize({ width: 360, height: 800 })
  await date(page, '07-15').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await button(page, 'О болезни').click()
  await expect(details(page)).toContainText('Иллюстрация')
  await advice(page).click()
  await expect(details(page)).toContainText('Запланируйте осмотр растений.')
  await audit(page, 'мобильная панель с пояснениями и профилактикой')
  await button(page, 'Закрыть').click()
  await expect(date(page, '07-15')).toBeFocused()
  await button(page, 'Изменить').click()
  await place(page).click()
  await expect(option(page, 'Дмитров')).toBeVisible()
  await audit(page, 'выбор другого места на телефоне')
})

test('Тема • медленная иллюстрация не блокирует переключатель и форму', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/garden-evening.webp', async (route) => {
    await gate
    await route.continue()
  })
  await page.goto('/')
  await expect(crop(page)).toBeEnabled()
  const started = page.waitForRequest('**/garden-evening.webp')
  try {
    await theme(page).click()
    await started
    await expect(theme(page)).toHaveAttribute('aria-pressed', 'true', { timeout: 1500 })
    await expect(theme(page)).toHaveAttribute('aria-busy', 'false')
    await choose(page, 'crop', 'Земляника садовая', 'клубника')
    await theme(page).click()
    await checkTheme(page, false)
  } finally {
    release()
  }
  await expect(crop(page)).toHaveValue('Земляника садовая')
})

for (const action of ['пауза', 'повтор', 'календарь'] as const) {
  test('Тема • во время подготовки иллюстрации — ' + action, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.goto('/')
    await expect(crop(page)).toBeEnabled()
    test.skip(!(await page.evaluate(() => 'startViewTransition' in document)))
    if (action === 'календарь') {
      await choose(page, 'crop', 'Картофель')
      await choose(page, 'place', 'Истра')
    }
    // Hold the decode and the fallback timer independently of machine speed.
    await page.evaluate(() => {
      const decode = HTMLImageElement.prototype.decode
      HTMLImageElement.prototype.decode = function () {
        if (!this.src.endsWith('/garden-evening.webp')) return decode.call(this)
        return new Promise<void>((resolve) => window.setTimeout(resolve, 250))
      }
      const start = document.startViewTransition.bind(document)
      document.startViewTransition = (update) => {
        document.documentElement.dataset.reveal = 'started'
        return start(update)
      }
    })
    const now = Date.now()
    await page.clock.install({ time: now })
    await page.clock.pauseAt(now + 1000)
    await theme(page).press('Enter')
    await expect(theme(page)).toHaveAttribute('aria-busy', 'true')
    if (action === 'пауза') await button(page, 'Приостановить анимацию').click()
    if (action === 'повтор') await theme(page).press('Enter')
    if (action === 'календарь') await submit(page).click()
    await page.clock.fastForward(300)
    await page.clock.resume()
    await checkTheme(page, action !== 'повтор')
    await expect(theme(page)).toHaveAttribute('aria-busy', 'false')
    await expect(page.locator('html')).not.toHaveAttribute('data-reveal')
    if (action === 'пауза') await expect(button(page, 'Включить анимацию')).toBeVisible()
    if (action === 'календарь')
      await expect(page.getByRole('heading', { name: 'Картофель', level: 1 })).toBeFocused()
  })
}

test('Тема • форма принимает первый клик и ввод во время кругового перехода', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  await expect(crop(page)).toBeEnabled()
  test.skip(!(await page.evaluate(() => 'startViewTransition' in document)))
  // Freeze the reveal so a Playwright retry cannot mask a click lost to a snapshot.
  await page.addStyleTag({ content: '::view-transition-old(root) { animation-play-state: paused }' })
  await theme(page).press('Enter')
  await page.waitForFunction(() =>
    document.getAnimations().some((a) => a instanceof CSSAnimation && a.animationName === 'moonrise'),
  )
  await crop(page).click({ timeout: 2000 })
  await page.keyboard.type('Карто')
  await expect(crop(page)).toHaveValue('Карто')
  await expect(option(page, 'Картофель')).toBeVisible()
  await checkTheme(page, true)
})

test('Переключатель темы остаётся под пальцем при входе в календарь', async ({ page }) => {
  await page.setViewportSize({ width: 1680, height: 930 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => {
    const animate = Element.prototype.animate
    Element.prototype.animate = function (frames, options) {
      const motion = animate.call(this, frames, options)
      if (this.matches('.header-actions')) motion.playbackRate = 0.05
      return motion
    }
  })
  await page.goto('/')
  await choose(page, 'crop', 'Картофель')
  await choose(page, 'place', 'Истра')
  await submit(page).press('Enter')
  await expect(page.locator('.planner')).toBeVisible()
  const point = await theme(page).boundingBox()
  await page.mouse.move(point!.x + point!.width / 2, point!.y + point!.height / 2)
  await page.mouse.down()
  await expect
    .poll(() => page.locator('.header-actions').evaluate((item) => item.getAnimations()[0]?.playState))
    .toBe('paused')
  await page.mouse.up()
  await expect(theme(page)).toHaveAttribute('aria-pressed', 'true')
})

for (const mode of ['play', 'pause', 'reduce'] as const) {
  test('Переход к календарю • фокус и движение растения, ' + mode, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: mode === 'reduce' ? 'reduce' : 'no-preference' })
    await page.addInitScript(() => {
      // Track the browser's actual animation even on fast CI where the
      // short transition might already be complete after a click.
      const original = Element.prototype.animate
      Element.prototype.animate = function (frames, options) {
        const animation = original.call(this, frames, options)
        if (this.matches('.pair .botanical, .top > *'))
          queueMicrotask(() => {
            if (animation.id.endsWith('-arrival')) this.setAttribute('data-played', animation.id)
          })
        return animation
      }
    })
    await page.goto('/')
    if (mode === 'pause') await button(page, 'Приостановить анимацию').click()
    await choose(page, 'crop', 'Картофель')
    await choose(page, 'place', 'Истра')
    await submit(page).press('Enter')
    const heading = page.getByRole('heading', { name: 'Картофель', level: 1 })
    await expect(heading).toBeFocused()
    await expect(heading).toHaveAccessibleDescription('Истра')
    const played = page.locator('.pair .botanical[data-played]')
    const header = page.locator('.top > [data-played="header-arrival"]')
    await expect(header).toHaveCount(mode === 'play' ? 2 : 0)
    await expect(played).toHaveCount(mode === 'play' ? 1 : 0)
    await page.reload()
    await expect(heading).toBeVisible()
    await expect(heading).not.toBeFocused()
    await expect(header).toHaveCount(0)
    await expect(played).toHaveCount(0)
  })
}
