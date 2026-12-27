import AxeBuilder from '@axe-core/playwright'
import { expect, firefox, test, type Page } from '@playwright/test'
import {
  api,
  button,
  calculate,
  checkPublicCopy,
  change,
  choose,
  crop,
  date,
  details,
  mobileViewport,
  goMonth,
  expectMonth,
  observe,
  start,
  submit,
} from './garden'
import type { Forecast } from '../src/api'

if (process.env.DACHA_HISTORICAL === '1') {
  test.beforeEach(async ({ page, baseURL }) => {
    const url = new URL(baseURL!)
    if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !url.port || url.port === '8080')
      throw new Error('Нужен изолированный стенд historical')
    const config = await page.request.get(api + 'config')
    expect(await config.json()).toMatchObject({ mode: 'historical' })
    const crops = await page.request.get(api + 'crops')
    expect((await crops.json()).map((c: { crop_id: string }) => c.crop_id)).toEqual([
      'potato',
      'apple',
      'cucumber',
      'onion',
      'strawberry',
      'tomato',
      'winter_garlic',
      'zucchini',
      'pumpkin',
      'pepper',
      'gooseberry',
      'currant',
      'plum',
      'pear',
    ])
  })
  async function simpleCopy(p: Page) {
    await checkPublicCopy(p)
    await expect(p.locator('body')).not.toContainText(
      /модел|обучени|первая регистрация|Хаттон|ERA5|NASA POWER|Open-Meteo|DOWNCAST|Neufeld|Bulger|C5-P|202[2-6]|Яндекс Карт|DaData|Natural Earth|HTTPS/i,
    )
    await expect(p.locator('iframe')).toHaveCount(0)
  }

  test('Неполные настройки не открывают демонстрацию, повтор восстанавливает форму', async ({ page }) => {
    const replies = [{}, { mode: 'unknown' }]
    await page.route('**/api/v1/config', (r) => r.fulfill({ json: replies.shift() }), { times: 2 })
    await page.goto('/')
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(page.getByRole('alert')).toContainText('Сервис временно недоступен.')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Не удалось открыть календарь')
      await expect(button(page, 'Повторить')).toBeFocused()
      await simpleCopy(page)
      await page.keyboard.press('Enter')
    }
    await expect(page.getByRole('combobox', { name: /Что выращиваете/ })).toBeVisible()
    await simpleCopy(page)
  })

  test('Медленный старт • заголовок сохраняет место, показ формы учитывается только после загрузки', async ({
    page,
  }) => {
    const log = observe(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.route('**/garden.webp', (r) => r.abort())
    let resume!: () => void
    const hold = new Promise<void>((ok) => {
      resume = ok
    })
    await page.route('**' + api + 'crops', async (route) => {
      await hold
      await route.continue()
    })
    const title = page.getByRole('heading', { level: 1 })
    const titleY = () => title.evaluate((el) => el.getBoundingClientRect().top)
    let before: number
    try {
      await page.goto('/')
      await expect(title).toContainText('Когда сажать')
      await expect(page.getByRole('status')).toContainText('Загружаем календарь')
      await expect(page.locator('.painting .cottage')).toBeVisible()
      await expect(page.locator('.choice, [role=combobox]')).toHaveCount(0)
      await expect(button(page, 'Как это работает')).toBeDisabled()
      await page.evaluate(() => document.fonts.ready)
      before = await titleY()
      expect(log.events()).not.toContain('landing_view')
    } finally {
      resume()
    }
    await expect(crop(page)).toBeEnabled()
    await page.evaluate(() => document.fonts.ready)
    expect(Math.abs((await titleY()) - before)).toBeLessThan(2)
    await expect(page.locator('.waiting-catalog')).toHaveCount(0)
    await expect.poll(log.events).toContain('landing_view')
    await choose(page, 'crop', 'Яблоня')
    await expect(crop(page)).toHaveValue('Яблоня')
    expect(log.events().filter((e) => e === 'landing_view')).toHaveLength(1)
  })

  test('Медленный старт • сохранённый календарь открывается без главной страницы', async ({ page }) => {
    await start(page)
    let resume!: () => void
    const hold = new Promise<void>((ok) => {
      resume = ok
    })
    await page.route('**' + api + 'crops', async (route) => {
      await hold
      await route.continue()
    })
    try {
      await page.reload({ waitUntil: 'domcontentloaded' })
      await expect(page.locator('.planning .loading')).toContainText('Загружаем календарь')
      await expect(page.locator('.hero, .landscape, .choice')).toHaveCount(0)
    } finally {
      resume()
    }
    await expect(page.locator('.planner[data-restored]')).toBeVisible()
  })

  test('При возврате на календарь градусы Цельсия обходятся без полной латиницы', async ({ page }) => {
    const latins: string[] = []
    page.on('request', (req) => {
      if (/onest-latin-wght-normal.*\.woff2/.test(req.url())) latins.push(req.url())
    })
    await start(page)
    await page.reload()
    await expect(page.locator('.planner[data-restored] .season-condition')).toContainText('+8 °C')
    await expect(page.locator('.planner')).toHaveCSS('animation-name', 'none')
    await page.evaluate(() => document.fonts.ready)
    expect(latins).toHaveLength(0)
  })

  test('Короткая справка и одна карта на телефоне', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 })
    await page.addInitScript(() => Object.defineProperty(window, 'isSecureContext', { value: false }))
    await page.route('https://tile.openstreetmap.org/**', (r) => r.abort())
    await page.goto('/')
    const help = button(page, 'Как это работает')
    await expect(help).toHaveCount(1)
    await expect(help).toBeEnabled()
    await help.press('Enter')
    await expect(page.getByRole('dialog')).toContainText('3 из 5')
    await expect(button(page, 'Понятно')).toBeInViewport({ ratio: 1 })
    await simpleCopy(page)
    await page.keyboard.press('Escape')
    await expect(help).toBeFocused()
    await choose(page, 'place', 'Истра')
    await button(page, 'На карте').click()
    await expect(page.getByLabel('Координаты', { exact: true })).toBeVisible()
    await expect(button(page, 'Выбрать место')).toBeInViewport({ ratio: 1 })
    await expect(button(page, 'Моё местоположение')).toHaveCount(0)
    await simpleCopy(page)
  })

  test('Сад и пауза помещаются под формой на коротких экранах', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.goto('/')
    await expect(page.locator('.hero .choice')).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    const pause = button(page, 'Приостановить анимацию')
    for (const [width, height] of [
      [320, 568],
      [375, 667],
      [390, 700],
      [414, 736],
      [568, 320],
      [667, 375],
      [768, 768],
      [820, 820],
    ]) {
      await page.setViewportSize({ width, height })
      await expect(pause).toBeInViewport({ ratio: 1 })
      const freeSpace = await page.locator('.garden-cat').evaluate((cat) => {
        const edge = document.querySelector('.hero .choice')!.getBoundingClientRect().bottom
        // Include the full height of the butterfly's arc.
        return window.innerHeight - edge - 1.06 * cat.getBoundingClientRect().width
      })
      expect(freeSpace, width + '×' + height).toBeGreaterThanOrEqual(0)
    }
  })

  test('Рисунки в небе не перекрывают заголовок даже при ошибке формы', async ({ page }) => {
    await page.goto('/')
    await choose(page, 'crop', 'Земляника садовая')
    await choose(page, 'place', 'Истра')
    await page.route('**/api/v1/calendar?*', (route) => route.abort())
    await submit(page).click()
    await expect(page.getByRole('alert')).toBeVisible()
    for (const evening of [false, true]) {
      if (evening) await button(page, 'Вечерняя тема').click()
      await expect(button(page, 'Вечерняя тема')).toHaveAttribute('aria-pressed', String(evening))
      for (const [width, height] of [
        [320, 606],
        [360, 640],
        [390, 667],
        [390, 844],
        [530, 920],
        [721, 844],
        [768, 1024],
        [959, 890],
        [940, 606],
        [1024, 768],
      ]) {
        await page.setViewportSize({ width, height })
        const collisions = await page.locator('.hero h1').evaluate(async (title) => {
          await document.fonts.ready
          const text = new Range()
          text.selectNodeContents(title)
          return Array.from(document.querySelectorAll('.sun, .flock, .flight'))
            .filter((item) => {
              const box = item.getBoundingClientRect()
              return (
                box.width &&
                Array.from(text.getClientRects()).some(
                  (line) =>
                    line.bottom > box.top &&
                    line.top < box.bottom &&
                    line.left < box.right &&
                    line.right > box.left,
                )
              )
            })
            .map((node) => node.className)
        })
        expect(collisions, `${width}×${height}, вечерняя тема ${evening}`).toEqual([])
      }
    }
  })

  async function result(p: Page, keyboard = false) {
    const response = p.waitForResponse((r) => new URL(r.url()).pathname === api + 'forecast')
    if (keyboard) await calculate(p).press('Enter')
    else await calculate(p).click()
    const reply = await response
    expect(reply.status()).toBe(200)
    const f: Forecast = await reply.json()
    expect(f.mode).toBe('historical')
    expect(f.weeks).toHaveLength(30)
    expect(f.weeks.some((w) => w.valid >= 3)).toBe(true)
    if (['potato', 'apple'].includes(f.crop_id))
      expect(f.weeks.slice(-5).every((w) => w.valid === 0 && w.level === 'insufficient')).toBe(true)
    if (p.viewportSize()!.width < 960) {
      await expect(p.locator('.open-week')).toBeVisible()
      await expect(p.getByRole('dialog')).toHaveCount(0)
      await expect(p.locator('.calendar-column > .interest')).toHaveCount(1)
      await expect(p.locator('.week[data-active] .band')).toBeInViewport({ ratio: 1 })
    } else {
      await expect(details(p)).toContainText('прошлых сезонов')
    }
    await simpleCopy(p)
    await expect(p.locator('body')).not.toContainText(
      /Условные данные|Учебный пример|Показан пример для Подмосковья|Показать профилактику/i,
    )
    return f
  }

  for (const [width, height] of [
    [375, 667],
    [390, 844],
  ]) {
    test.describe('Телефон ' + width + '×' + height, () => {
      test.use({ viewport: { width, height }, hasTouch: true, isMobile: mobileViewport })
      test('После расчёта неделя видна, вопрос под сеткой, панель только по нажатию', async ({ page }) => {
        const log = observe(page)
        await start(page)
        await result(page)
        const grid = page.locator('.grid-card')
        await expect(grid.locator('.band[aria-pressed=true]')).toHaveCount(1)
        // A tap on the previous screen can leave a sticky :hover on a different week in WebKit.
        if (!(await page.evaluate(() => matchMedia('(hover: hover)').matches))) {
          const extraFrames = await grid.locator('.band[aria-pressed=false]').evaluateAll((buttons) =>
            buttons.filter((button) => {
              const style = getComputedStyle(button)
              return style.outlineStyle !== 'none' || style.borderTopColor === style.color
            }).length,
          )
          expect(extraFrames).toBe(0)
        }
        const question = page.locator('.interest')
        await expect(question).toHaveCount(1)
        await expect(question.locator('h3')).toBeInViewport({ ratio: 1 })
        await expect(button(page, 'Пока нет')).toBeInViewport({ ratio: 1 })
        await expect(button(page, 'Хочу попробовать в сезоне')).toBeInViewport({ ratio: 1 })
        const box = (await grid.boundingBox())!
        expect((await question.boundingBox())!.y).toBeGreaterThanOrEqual(box.y + box.height)
        await expect(page.locator('.calendar-year')).toBeInViewport({ ratio: 1 })
        expect(log.forPath('interest')).toHaveLength(0)
        await page.locator('.week[data-active] .band').tap()
        await expect(details(page)).toContainText('прошлых сезонов')
        await checkPublicCopy(page)
        await expect(page.getByRole('dialog').locator('.interest')).toHaveCount(0)
        await button(page, 'Закрыть').tap()
        await expect(page.locator('.day[aria-pressed=true]')).toBeFocused()
        await button(page, 'Пока нет').tap()
        await expect(question).toContainText('Ответ сохранён')
        await checkPublicCopy(page)
        await button(page, 'Пересчитать').tap()
        await expect.poll(() => log.forPath('forecast').length).toBe(2)
        await expect(button(page, 'Пересчитать')).toBeEnabled()
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await expect(question).toContainText('Ответ сохранён')
        await page.reload()
        await expect(question).toContainText('Ответ сохранён')
        await expect(page.getByRole('dialog')).toHaveCount(0)
        expect(log.forPath('interest')).toHaveLength(1)
      })
    })
  }

  test('Во время появления результата вся полоса сразу доступна для касания', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await start(page)
    await page.evaluate(() => {
      const grid = document.querySelector<HTMLElement>('.grid-card')!
      const observer = new MutationObserver(() => {
        const bands = [...grid.querySelectorAll('.band')]
        if (!bands.length) return
        observer.disconnect()
        grid.scrollIntoView({ block: 'start', behavior: 'instant' })
        const ready = bands.every((band) => {
          const box = band.getBoundingClientRect()
          return [0.08, 0.5, 0.88].every((part) =>
            band.contains(document.elementFromPoint(box.x + box.width * part, box.y + box.height / 2)),
          )
        })
        grid.dataset.firstPaint = ready ? 'ready' : 'blocked'
      })
      observer.observe(grid, { childList: true, subtree: true })
    })
    await result(page)
    await expect(page.locator('.grid-card')).toHaveAttribute('data-first-paint', 'ready')
    const dates = page.locator('.dates')
    await expect(dates).toHaveAttribute('data-turn', 'next')
    await expect(dates.locator('.band').last()).toHaveCSS('clip-path', 'none')
    await goMonth(page, 5)
    await expect(dates).toHaveAttribute('data-turn', 'previous')
    await page.locator('.season-item.harvest button').last().click()
    await expect(dates).toHaveAttribute('data-turn', 'next')
    await page.reload()
    await expect(page.locator('.planner[data-restored] .band').first()).toBeVisible()
    await expect(dates).not.toHaveAttribute('data-turn')
    await goMonth(page, 7)
    await expect(dates).toHaveAttribute('data-turn', 'previous')
  })

  test('Отметка дня недели следует за выбором даже при смене месяца и без анимации', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await start(page)
    const day = page.locator('.day[aria-pressed=true]')
    const weekday = page.locator('.weekdays [data-current]')
    const bud = day.locator('.date-sprout')
    await expect(weekday).toHaveText('Сб')
    await expect(bud).toHaveAttribute('aria-hidden', 'true')
    await expect(bud).toHaveCSS('animation-name', 'date-bud')
    await day.press('ArrowLeft')
    await expect(day).toHaveAttribute('data-date', '2027-04-30')
    await expect(weekday).toHaveText('Пт')
    await expect(day).toBeFocused()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await day.press('ArrowRight')
    await day.press('ArrowRight')
    await expect(day).toHaveAttribute('data-date', '2027-05-02')
    await expect(weekday).toHaveText('Вс')
    await expect(bud).toHaveCSS('animation-name', 'none')
    await expect(page.locator('.date-sprout')).toHaveCount(1)
  })

  test('Индикатор на форме следует только за подтверждёнными полями', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/')
    const trail = page.locator('.garden-trail')
    const bug = trail.locator('.ladybird')
    await expect(trail).toHaveAttribute('aria-hidden', 'true')
    await expect(bug).toHaveCSS('transition-duration', '0s')
    await expect(trail).toHaveAttribute('data-steps', '0')
    await choose(page, 'place', 'Истра')
    await expect(trail).toHaveAttribute('data-steps', '1')
    const crop = page.getByRole('combobox', { name: /Что выращиваете/ })
    await crop.click()
    const options = page.getByRole('option')
    const crops: { title: string }[] = await (await page.request.get(api + 'crops')).json()
    await expect(options).toHaveText(crops.map((c) => c.title))
    await expect(options.locator('> .botanical')).toHaveCount(14)
    await expect(options.locator('small, > svg')).toHaveCount(0)
    await crop.fill('Карто')
    await expect(options).toHaveAccessibleName('Картофель')
    await expect(trail).toHaveAttribute('data-steps', '1')
    await expect(submit(page)).toBeDisabled()
    await crop.press('Enter')
    await expect(trail).toHaveAttribute('data-steps', '2')
    await page.reload()
    await expect(trail).toHaveAttribute('data-steps', '2')
    await crop.click()
    await button(page, 'Очистить культуру').click()
    await expect(trail).toHaveAttribute('data-steps', '1')
    await expect(submit(page)).toBeDisabled()
  })

  test('Шкалы месяца показывают только видимую часть работ, подсветка сохраняет выбор', async ({ page, browserName }) => {
    await start(page)
    const tab = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab'
    const plan = page.locator('.reference')
    const checkRange = async (group: string, days: number, start: number, end: number) => {
      const strip = plan.locator('.reference-' + group + ' .month-range').first()
      await expect(strip).toHaveAttribute('aria-hidden', 'true')
      await expect(strip).toHaveAttribute('data-days', String(days))
      const [left, right] = await strip.locator('> span').evaluate((track) => {
        const { x, width } = track.getBoundingClientRect()
        const bar = track.firstElementChild!.getBoundingClientRect()
        return [(bar.left - x) / width, (bar.right - x) / width]
      })
      expect(left).toBeCloseTo((start - 1) / days, 2)
      expect(right).toBeCloseTo(end / days, 2)
    }
    await checkRange('planting', 31, 1, 15)
    await checkRange('observation', 31, 25, 31)
    const toggle = page.locator('.layer-list .observation input')
    const preview = page.locator('.day-label[data-preview=observation]')
    await toggle.locator('..').hover()
    await expect(preview).toHaveCount(7)
    await page.mouse.move(0, 0)
    await expect(preview).toHaveCount(0)
    await page.locator('.layer-list .care input').press(tab)
    await expect(toggle).toBeFocused()
    await expect(preview).toHaveCount(7)
    await page.locator('.layer-list label.planting').hover()
    await expect(page.locator('.day-label[data-preview=planting]')).toHaveCount(15)
    await page.mouse.move(0, 0)
    await expect(toggle).toBeFocused()
    await expect(preview).toHaveCount(7)
    await toggle.press('Space')
    await expect(preview).toHaveCount(0)
    await expect(plan.locator('.reference-observation')).toHaveCount(0)
    await toggle.press('Space')
    await expect(preview).toHaveCount(7)
    await toggle.press('Shift+' + tab)
    await expect(preview).toHaveCount(0)
    if (browserName === 'chromium') {
      await page.locator('.layer-list label.observation').click()
      await page.mouse.move(0, 0)
      await expect(toggle).not.toBeChecked()
      await page.keyboard.press('Space')
      await expect(toggle).toBeChecked()
      await expect(preview).toHaveCount(7)
    }
    await expect(page.locator('[data-date="2027-05-01"]')).toHaveAttribute('aria-pressed', 'true')
    await goMonth(page, 6)
    await checkRange('observation', 30, 1, 15)
  })

  test('Срок из сводки подсвечивает оба месяца и дни открытого месяца без перехода', async ({
    page,
    browserName,
  }) => {
    await start(page, 'Огурец')
    await goMonth(page, 4)
    const buttons = page.locator('.season-item.planting button')
    const months = page.locator('.year-rail button[data-period="planting"]')
    const days = page.locator('.day[data-period="planting"]')
    const selected = page.locator('.day[aria-pressed=true]')
    const before = await selected.getAttribute('data-date')
    const check = async () => {
      await expect(months).toHaveText(['Апр', 'Май'])
      await expect(days).toHaveCount(6)
      await expect(days.first()).toHaveAttribute('data-date', '2027-04-25')
      await expect(days.last()).toHaveAttribute('data-date', '2027-04-30')
      await expect(selected).toHaveAttribute('data-date', before!)
    }
    await buttons.first().hover()
    await check()
    await page.mouse.move(0, 0)
    await expect(months).toHaveCount(0)
    await expect(days).toHaveCount(0)
    const tab = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab'
    await buttons.nth(1).press('Shift+' + tab)
    await expect(buttons.first()).toBeFocused()
    await check()
    await page.locator('.layer-list label.planting').click()
    await buttons.first().hover()
    await expect(months).toHaveCount(0)
    await expect(days).toHaveCount(0)
  })

  test('В плане подсвечивается только срок выбранной работы, сам день не меняется', async ({ page, browserName }) => {
    await start(page)
    const tab = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab'
    const plan = page.locator('.reference')
    const care = plan.locator('.care-info .disclosure')
    const period = plan.locator('.reference-observation .period-jump').first()
    const preview = page.locator('.day[data-period]')
    await period.hover()
    await expect(preview).toHaveCount(7)
    await expect(preview.first()).toHaveAttribute('data-date', '2027-05-25')
    await page.mouse.move(0, 0)
    await expect(preview).toHaveCount(0)
    await care.press(tab)
    await expect(period).toBeFocused()
    await expect(preview).toHaveCount(7)
    await plan.locator('.reference-planting .period-jump').first().hover()
    await expect(preview).toHaveCount(15)
    await page.mouse.move(0, 0)
    await expect(period).toBeFocused()
    await expect(preview).toHaveCount(7)
    await period.press('Shift+' + tab)
    await expect(preview).toHaveCount(0)
    await care.press('Enter')
    await care.press(tab)
    await expect(plan.locator('.care-info .period-jump').first()).toBeFocused()
    await expect(preview.first()).toHaveAttribute('data-period', 'care')
    await expect(page.locator('.day[aria-pressed=true]')).toHaveAttribute('data-date', '2027-05-01')
    await care.press('Enter')
    await expect(preview).toHaveCount(0)
    await goMonth(page, 6)
    await period.hover()
    await expect(preview.first()).toHaveAttribute('data-date', '2027-06-01')
    await expect(preview.last()).toHaveAttribute('data-date', '2027-06-15')
  })

  test('Рисунки на главной и в справке следуют теме и настройкам движения', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.goto('/')
    await expect(page.locator('.brand-sun')).toBeVisible()
    await expect(page.locator('.brand-left')).toHaveCSS('animation-name', 'unfold-mark')
    await choose(page, 'crop', 'Картофель')
    await expect(page.locator('.trail-bloom')).toHaveCount(1)
    await choose(page, 'place', 'Истра')
    await expect(page.locator('.trail-bloom')).toHaveCount(2)
    await expect(page.locator('.last .trail-flower')).toHaveCSS('animation-name', 'petal-open')
    await button(page, 'Вечерняя тема').click()
    await expect(page.locator('.brand-moon')).toBeVisible()
    await expect(page.locator('.brand-sun')).toBeHidden()
    const help = button(page, 'Как это работает')
    await help.press('Enter')
    await expect(page.locator('.guide-lens')).toHaveCSS('animation-name', 'inspect-leaf')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(page.locator('.guide-lens')).toHaveCSS('animation-name', 'none')
    await expect(page.locator('.last .trail-flower')).toHaveCSS('animation-name', 'none')
    await page.keyboard.press('Escape')
    await expect(help).toBeFocused()
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await button(page, 'Приостановить анимацию').click()
    await help.press('Enter')
    await expect(page.locator('.guide-lens')).toHaveCSS('animation-name', 'none')
    await expect(button(page, 'Понятно')).toBeInViewport({ ratio: 1 })
  })

  test('Расчёт • длинная кнопка и пояснение сохраняют высоту при ожидании', async ({ page }) => {
    await start(page, 'Огурец')
    await page.evaluate(() => document.fonts.ready)
    const sizes = [320, 480, 768, 1024]
    const measure = async (width: number) => {
      await page.setViewportSize({ width, height: 720 })
      await expect(page.locator('.columns > .get-risk')).toHaveCount(width < 960 ? 1 : 0)
      return page.locator('.get-risk').evaluate((card: HTMLElement) => {
        const action = card.querySelector('button')!
        return [action.offsetHeight, action.offsetTop - card.offsetTop, card.offsetHeight]
      })
    }
    const heights = new Map<number, number[]>()
    for (const width of sizes) heights.set(width, await measure(width))
    let finish!: () => void
    const hold = new Promise<void>((ok) => {
      finish = ok
    })
    await page.route('**' + api + 'forecast', async (route) => {
      await hold
      await route.continue()
    })
    try {
      await calculate(page).press('Enter')
      await expect(page.locator('.get-risk [role=status]')).toHaveText(/Первый расчёт/)
      for (const width of sizes) {
        expect(await measure(width), width + ' px').toEqual(heights.get(width))
        await expect(button(page, 'Считаем…')).toBeDisabled()
        await expect(calculate(page)).toHaveCount(0)
      }
    } finally {
      finish()
    }
    await expect(page.locator('.jump-list')).toBeVisible()
  })

  test('Расчёт • во время ожидания лупа следует настройке движения и исчезает с ответом', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await start(page)
    let finish!: () => void
    const hold = new Promise<void>((ok) => {
      finish = ok
    })
    await page.route('**' + api + 'forecast', async (route) => {
      await hold
      await route.continue()
    })
    const pending = page.locator('.get-risk [aria-busy=true]')
    // Measure layout independently of the press transform and WebKit's subpixel interpolation.
    const height = await calculate(page).evaluate((b: HTMLElement) => b.offsetHeight)
    try {
      await calculate(page).click()
      await expect(pending).toBeDisabled()
      await expect(pending).toHaveAccessibleName('Считаем…')
      await expect(pending.locator('.guide-lens')).toHaveCSS('animation-name', 'inspect-leaf')
      await expect(pending.locator('.mill-sails')).toHaveCSS('animation-name', 'catch-wind')
      await expect(pending.locator('.waiting-field')).toHaveCount(2)
      const gap = await pending.evaluate((action) => {
        const label = action.querySelector('span:not([aria-hidden])')!
        const range = document.createRange()
        range.selectNodeContents(label)
        const text = range.getBoundingClientRect()
        const [left, right] = action.querySelectorAll('.waiting-field')
        return Math.min(text.left - left.getBoundingClientRect().right, right.getBoundingClientRect().left - text.right)
      })
      expect(gap).toBeGreaterThan(0)
      expect(await pending.evaluate((b: HTMLElement) => b.offsetHeight)).toBe(height)
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await expect(pending.locator('.guide-lens')).toHaveCSS('animation-name', 'none')
      await expect(pending.locator('.mill-sails')).toHaveCSS('animation-name', 'none')
    } finally {
      finish()
    }
    await expect(page.locator('.open-week')).toBeVisible()
    await expect(pending).toHaveCount(0)
    await expect(page.locator('.waiting-field')).toHaveCount(0)
  })

  test('Форма читаема сразу, пауза сохраняет кадр сада и не повторяет выбор', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.goto('/')
    const form = page.locator('.hero .choice')
    await expect(form).toHaveCSS('animation-name', 'none')
    await expect(form).toHaveCSS('opacity', '1')
    await choose(page, 'crop', 'Картофель')
    await choose(page, 'place', 'Истра')
    const marker = page.locator('.ladybird')
    await expect(marker).toHaveCSS('transition-property', 'transform')
    await page.mouse.move(150, 140)
    await button(page, 'Приостановить анимацию').press('Enter')
    await page.locator('.paused .landscape').evaluate(async (scene) => {
      await Promise.all(scene.getAnimations({ subtree: true }).map((action) => action.ready))
    })
    const frame = () =>
      page
        .locator('.sunlight, .flight, .kitten-face, .amber')
        .evaluateAll((layers) => layers.map((layer) => getComputedStyle(layer).transform))
    const frozen = await frame()
    await page.mouse.move(620, 640)
    await page.waitForTimeout(130)
    expect(await frame()).toEqual(frozen)
    await button(page, 'Включить анимацию').press('Enter')
    const active = await form.evaluate((element) =>
      element
        .getAnimations({ subtree: true })
        .filter((a) => a instanceof CSSAnimation && a.playState === 'running')
        .map((a) => (a as CSSAnimation).animationName),
    )
    expect(active).toEqual([])
    await expect.poll(frame).not.toEqual(frozen)
    await page.setViewportSize({ width: 414, height: 736 })
    await expect(page.locator('.sunbeams')).toBeVisible()
    await page.setViewportSize({ width: 667, height: 375 })
    await expect(page.locator('.sun')).toBeHidden()
    await button(page, 'Приостановить анимацию').press('Enter')
    await expect
      .poll(() =>
        page.locator('.paused .landscape').evaluate((scene) =>
          scene.getAnimations({ subtree: true }).filter((item) => item.playState === 'running').length,
        ),
      )
      .toBe(0)
  })

  test('Небо, выбор культуры и рисунки сезона учитывают настройки движения', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.goto('/')
    await expect(page.locator('.clouds').first()).toHaveCSS('animation-name', 'breeze')
    const cat = page.locator('.garden-cat')
    const face = cat.locator('.kitten-face')
    await expect(cat).toHaveAttribute('aria-hidden', 'true')
    await expect(face).toHaveCSS('animation-name', 'follow-butterfly')
    await expect(page.locator('.amber')).toHaveCSS('animation-name', 'flutter-past')
    await expect(cat.locator('.kitten-awake').first()).toBeVisible()
    const balloon = page.locator('.balloon')
    await expect(balloon).toBeVisible()
    await expect(balloon).toHaveCSS('animation-name', 'sail')
    const theme = button(page, 'Вечерняя тема')
    await theme.click()
    await expect(page.locator('.northern-lights')).toHaveCSS('animation-name', 'shimmer')
    await expect(balloon.locator('.burner')).toHaveCSS('animation-name', 'kindle')
    await expect(face).toHaveCSS('animation-name', 'doze')
    await expect(cat.locator('.kitten-awake').first()).toBeHidden()
    await expect(cat.locator('.kitten-asleep').first()).toBeVisible()
    await expect(page.locator('.amber')).toHaveCount(0)
    await button(page, 'Приостановить анимацию').click()
    await expect(face).toHaveCSS('animation-play-state', 'paused')
    await expect(balloon).toHaveCSS('animation-play-state', 'paused')
    await expect(balloon.locator('.burner')).toHaveCSS('animation-play-state', 'paused')
    await button(page, 'Включить анимацию').click()
    await expect(balloon.locator('.burner')).toHaveCSS('animation-play-state', 'running')
    await expect(face).toHaveCSS('animation-play-state', 'running')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(face).toHaveCSS('animation-name', 'none')
    await expect(balloon).toHaveCSS('animation-name', 'none')
    await expect(balloon.locator('.burner')).toHaveCSS('animation-name', 'none')
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await choose(page, 'crop', 'Смородина')
    await expect(page.locator('.input-wrap > .botanical')).toHaveCSS('animation-name', 'selected-plant')
    await expect(page.locator('.ladybird svg')).toHaveCSS('animation-name', 'scuttle')
    await choose(page, 'place', 'Истра')
    await expect(page.locator('.ladybird svg')).toHaveCSS('animation-name', 'alight')
    await expect(submit(page).locator('.guide-sprout')).toHaveCSS('animation-name', 'turn-leaf')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(submit(page).locator('.guide-sprout')).toHaveCSS('animation-name', 'none')
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await submit(page).click()
    const shoot = page.locator('.season-sketch .shoot')
    const harvest = page.locator('.season-sketch .picked')
    await expect(shoot).toHaveCSS('animation-name', 'sprout')
    await expect(harvest).toHaveCSS('animation-name', 'pick-fruit')
    await expect(page.locator('.field-edge svg').first()).toHaveCSS('animation-name', 'hill-rise')
    await button(page, /Выбрать месяц/).click()
    const stamps = page.locator('.month-stamp')
    await expect(stamps.first()).toHaveCSS('animation-name', 'stamp-arrive')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(stamps.first()).toHaveCSS('animation-name', 'none')
    await expect(page.locator('.field-edge svg').first()).toHaveCSS('animation-name', 'none')
    await page.keyboard.press('Escape')
    await expect(shoot).toHaveCSS('animation-name', 'none')
    await expect(harvest).toHaveCSS('animation-name', 'none')
    await expect(page.locator('.season-sketch').last()).toBeVisible()
  })

  test('При смене месяца меняется сад, а места для года и стрелок хватает', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await start(page)
    const view = page.locator('.context .season-landscape')
    await expect(view).toBeVisible()
    for (const [month, season] of [[4, 'spring'], [7, 'summer'], [11, 'autumn'], [1, 'winter']] as const) {
      await goMonth(page, month)
      await expect(view).toHaveAttribute('data-season', season)
      await expect(view.locator('.sky-disc')).toHaveCSS('animation-name', 'garden-rise')
    }
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(view.locator('.sky-disc')).toHaveCSS('animation-name', 'none')
    const scene = page.locator('.month-control .season-landscape')
    for (const width of [390, 360, 320]) {
      await page.setViewportSize({ width, height: 844 })
      await goMonth(page, 5)
      if (width === 390) await expect(scene).toBeVisible()
      await goMonth(page, 9)
      await expect(scene).toHaveAttribute('data-season', 'autumn')
      await expect(scene).toBeHidden()
      const year = await page.locator('.calendar-year').boundingBox()
      const arrows = await page.locator('.month-control .arrows').boundingBox()
      expect(year!.x + year!.width).toBeLessThan(arrows!.x)
      expect(arrows!.x + arrows!.width).toBeLessThanOrEqual(width)
    }
  })

  test('Сбой справки • повтор виден у нижнего края и возвращает фокус к срокам', async ({ page }) => {
    const log = observe(page)
    await page.setViewportSize({ width: 320, height: 568 })
    await start(page)
    await result(page)
    await page.locator('[data-date="2027-07-12"]').click()
    const article = details(page).locator('.material')
    const toggle = article.locator('.disclosure').first()
    await toggle.evaluate((button) => button.scrollIntoView({ block: 'end', behavior: 'instant' }))
    await page.route('**/issues/*', (route) => route.abort(), { times: 1 })
    await toggle.press('Enter')
    const retry = article.getByRole('button', { name: 'Повторить' })
    await expect(article.getByRole('alert')).toBeInViewport({ ratio: 1 })
    await expect(retry).toBeInViewport({ ratio: 1 })
    await retry.press('Enter')
    await expect(article.locator('.observation-months')).toBeVisible()
    await expect(toggle).toBeFocused()
    await expect(toggle).toBeInViewport({ ratio: 1 })
    await expect(retry).toHaveCount(0)
    expect(log.forPath('forecast')).toHaveLength(1)
  })

  test('Текст о сроках виден сразу после раскрытия на коротком экране', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 })
    await start(page)
    await result(page)
    await page.locator('[data-date="2027-07-22"]').click()
    const article = details(page).locator('.material')
    const toggle = article.locator('.disclosure').first()
    await toggle.evaluate((button) => button.scrollIntoView({ block: 'end', behavior: 'instant' }))
    await toggle.press('Enter')
    await expect(article.locator('.material-copy p').first()).toBeInViewport({ ratio: 1 })
    await expect(toggle).toBeFocused()
    await expect(toggle).toBeInViewport({ ratio: 1 })
    await expect.poll(async () => {
      const header = await page.locator('dialog[open] .modal-head').boundingBox()
      return (await toggle.boundingBox())!.y - header!.y - header!.height
    }).toBeGreaterThanOrEqual(-1)
  })

  test('Рисунки ухода, справочника и осмотра не мешают чтению при сокращённом движении', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await start(page)
    const plan = page.locator('.reference')
    await plan.locator('.care-info .disclosure').press('Enter')
    await expect(plan.locator('.care-can')).toHaveCSS('animation-name', 'water-seedling')
    const plant = plan.locator('.care-art-plant')
    await expect(plant).toHaveCSS('animation-name', 'care-root')
    await plan.locator('.substance-guide .disclosure').press('Enter')
    await expect(plan.locator('.guide-page')).toHaveCSS('animation-name', 'guide-page-turn')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(plan.locator('.care-can')).toHaveCSS('animation-name', 'none')
    await expect(plant).toHaveCSS('animation-name', 'none')
    await expect(plan.locator('.guide-page')).toHaveCSS('animation-name', 'none')
    await expect(plan.locator('.substance-results')).toBeVisible()
    await result(page, true)
    const summary = details(page).locator('.week-summary')
    await expect(summary.locator('.season-sprig')).toBeVisible()
    await expect(summary.locator('.inspection-plant')).toHaveAttribute('data-crop', 'potato')
    await expect(summary.locator('.inspection-cloud')).toHaveCSS('animation-name', 'none')
    await expect(summary.locator('.inspection-shoot')).toHaveCSS('animation-name', 'none')
    await expect(summary.locator('.inspection-lens')).toHaveCSS('animation-name', 'none')
    await expect(summary.locator('.lens-sample')).toHaveCSS('animation-name', 'none')
    await expect(summary.locator('.inspection-light')).toHaveCSS('animation-name', 'none')
    await expect(summary.locator('.inspection-heading h3')).toBeVisible()
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await expect(summary.locator('.inspection-shoot')).toHaveCSS('animation-name', 'inspect-grow')
    await expect(summary.locator('.inspection-lens')).toHaveCSS('animation-name', 'inspect-lens')
    await expect(summary.locator('.lens-sample')).toHaveCSS('animation-name', 'inspect-slide')
    await expect(summary.locator('.inspection-light')).toHaveCSS('animation-name', 'inspection-rise')
    await expect(summary.locator('.inspection-cloud')).toHaveCSS('animation-name', 'inspect-breeze')
  })

  test('Пауза останавливает и декоративные эффекты кнопок и результата', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.goto('/')
    await button(page, 'Приостановить анимацию').click()
    await choose(page, 'crop', 'Картофель')
    await choose(page, 'place', 'Истра')
    await submit(page).hover()
    const running = () =>
      page.evaluate(() =>
        document.getAnimations().filter((a) => a.playState === 'running' && a instanceof CSSAnimation)
          .map((a) => (a as CSSAnimation).animationName),
      )
    expect(await running()).toEqual([])
    await submit(page).click()
    await calculate(page).hover()
    expect(await running()).toEqual([])
    await result(page)
    expect(await running()).toEqual([])
    await expect(details(page).locator('.inspection-light')).toHaveCSS('animation-name', 'none')
    await expect(details(page).locator('.inspection-cloud')).toHaveCSS('animation-name', 'none')
    await expect(details(page).locator('.inspection-lens')).toHaveCSS('animation-name', 'none')
    const mill = page.locator('.windmill')
    await mill.scrollIntoViewIfNeeded()
    await expect(page.locator('.season-panel')).toHaveAttribute('data-arrived', 'true')
    await expect(mill).toHaveCSS('animation-name', 'none')
    await expect(page.locator('.reference .watch-lens').first()).toHaveCSS('animation-name', 'none')
    await goMonth(page, 8)
    expect(await running()).toEqual([])
    await button(page, /Выбрать месяц/).click()
    await page.locator('.month-guide button.harvest').click()
    await expect(page.locator('.stamp-cloud').first()).toHaveCSS('animation-name', 'none')
    await expect(page.locator('.month-tiles [data-match] .stamp-art').first()).toHaveCSS('animation-name', 'none')
    await expect(page.locator('.month-tiles [data-match] .work-marks').first()).toHaveCSS('animation-name', 'none')
    await expect(page.locator('.month-tiles .month-range > span > span').first()).toHaveCSS('animation-name', 'none')
  })

  test('Шесть недель и смена ширины не скрывают календарь за панелью', async ({ page }) => {
    const phone = { width: 375, height: 667 }
    await page.setViewportSize(phone)
    await start(page, 'Земляника садовая')
    await result(page, true)
    await expect(page.locator('.flowering-note')).toBeInViewport({ ratio: 1 })
    await expect(page.locator('.flowering-note')).toContainText('только во время цветения')
    await expect(page.locator('.interest h3')).toBeInViewport({ ratio: 1 })
    await goMonth(page, 5)
    await expect(page.locator('.dates .week')).toHaveCount(6)
    await page.locator('.open-week').click()
    await expect(page.locator('dialog[open]')).toHaveCount(1)
    await page.setViewportSize({ width: 1200, height: 830 })
    await expect(page.locator('aside .interest')).toHaveCount(1)
    await page.setViewportSize(phone)
    await expect(page.locator('.calendar-column .interest')).toHaveCount(1)
    await expect(page.locator('dialog[open]')).toHaveCount(0)
    await expectMonth(page, 5)
  })

  for (const [title, crop, model, disease] of [
    ['Огурец', 'cucumber', 'Neufeld', 'Пероноспороз огурца'],
    ['Лук', 'onion', 'DOWNCAST', 'Пероноспороз лука'],
    ['Земляника садовая', 'strawberry', 'Bulger', 'Серая гниль земляники'],
    ['Томат', 'tomato', 'Hutton', 'Фитофтороз томата'],
  ]) {
    test('Погода • ' + title + ' • правило, смена участка и восстановление', async ({ page }) => {
      await page.setViewportSize({ width: 360, height: 740 })
      await start(page, title)
      const a = await result(page, true)
      expect(a.crop_id).toBe(crop)
      expect(a.model_version.split(':')[0]).toBe(model)
      expect(a.data_version).toMatch(/^era5-msk-v1:/)
      expect(a.coverage).toEqual({ start: '2027-04-05', end: '2027-10-31' })
      expect(a.weeks.at(-1)!.valid).toBeGreaterThanOrEqual(3)
      await page.locator('.open-week').press('Enter')
      await expect(details(page)).toContainText(disease)
      await expect(details(page).locator('.inspection-plant')).toHaveAttribute('data-crop', crop)
      const sample = details(page).locator('.lens-sample use')
      await expect(sample).toBeVisible()
      expect(await sample.evaluate((node) => {
        const id = node.getAttribute('href')?.slice(1)
        const source = id && document.getElementById(id)
        return !!source && source.closest('.inspection-plant') === node.closest('.inspection-plant')
      })).toBe(true)
      await expect(details(page)).toContainText('прошлых сезонов')
      await page.keyboard.press('Escape')
      await simpleCopy(page)
      await change(page, 'place', 'Казань')
      const b = await result(page)
      expect(b.weather_cell).toEqual({ lat: 55.75, lng: 49 })
      expect(b.model_version).toEqual(a.model_version)
      expect(b.data_version).not.toBe(a.data_version)
      expect(b.weeks).not.toEqual(a.weeks)
      await page.reload()
      await page.locator('.open-week').click()
      await expect(details(page)).toContainText(disease)
      await simpleCopy(page)
      if (crop === 'strawberry') {
        await page.setViewportSize({ width: 320, height: 568 })
        const hint = details(page).locator('.inspection-hint')
        await expect(hint.getByRole('heading')).toHaveText('Если в эту неделю земляника цветёт')
        const timing = hint.locator('.cadence')
        await expect(timing).toBeVisible()
        expect(await timing.evaluate((el) => el.clientHeight / parseFloat(getComputedStyle(el).lineHeight)))
          .toBeLessThan(1.1)
        await expect(details(page).locator('.inspection-hint')).not.toContainText(/листья|побеги/i)
        await expect(details(page)).not.toContainText('На эту неделю можно наметить осмотр')
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
    })
  }

  test('История • одна модель и разные архивы, смена точки на карте, восстановление', async ({ page }) => {
    const log = observe(page)
    await start(page)
    await expectMonth(page, 5)
    await expect(page.getByRole('heading', { level: 2, name: 'Май', exact: true })).toBeVisible()
    await expect(page.locator('[data-date="2027-05-01"]')).toHaveAttribute('aria-pressed', 'true')
    const a = await result(page, true)
    await expect(page.locator('[data-date][aria-pressed="true"]')).toBeFocused()
    expect(a.model_version).toMatch(/^C5-P:/)
    expect(a.weather_cell).toEqual({ lat: 56, lng: 37 })
    expect(a.coverage).toEqual({ start: '2027-05-25', end: '2027-09-19' })
    await button(page, 'Изменить').click()
    await page.route('https://tile.openstreetmap.org/**', (r) => r.abort())
    await button(page, 'На карте').click()
    await page.getByPlaceholder('55.75, 37.62').fill('55.79435, 49.11149')
    await button(page, 'Выбрать место').click()
    await submit(page).click()
    await expect(page.locator('#current-place')).toContainText('Казань')
    await expect(details(page)).toHaveCount(0)
    const b = await result(page)
    expect(b.weather_cell).toEqual({ lat: 55.75, lng: 49 })
    expect(b.model_version).toBe(a.model_version)
    expect(b.data_version).not.toEqual(a.data_version)
    expect(b.weeks).not.toEqual(a.weeks)
    await page.reload()
    await expect(details(page)).toContainText('Фитофтороз картофеля')
    await simpleCopy(page)
    expect(log.forPath('forecast')).toHaveLength(2)
    expect(log.forPath('forecast/' + b.forecast_id)).toHaveLength(1)
    await change(page, 'crop', 'Яблоня')
    const apple = await result(page)
    expect(apple.model_version).toMatch(/^O4:/)
    expect(apple.weather_cell).toEqual({ lat: 56, lng: 48.75 })
    expect(apple.coverage).toEqual({ start: '2027-04-05', end: '2027-09-18' })
    await expect(details(page)).toContainText('Парша яблони')
    expect(apple.data_version).toMatch(/^power-ag-utc-v1:/)
    expect(log.forPath('recommendations')).toHaveLength(0)
  })
  test('Сравнение сохраняет даже зимнюю дату и ведёт к сигналу заявленного уровня', async ({ page }) => {
    await start(page)
    await result(page)
    await goMonth(page, 1)
    await change(page, 'place', 'Казань')
    const request = page.waitForResponse((response) => response.url().endsWith(api + 'forecast'))
    await calculate(page).click()
    const f: Forecast = await (await request).json()
    const first = f.weeks.find((w) => w.level === 'recurring')!
    expect(f.weeks.some((w) => w.level === 'rare' && w.start < first.start)).toBe(true)
    await expect(details(page)).toContainText('Вне периода расчёта')
    await expectMonth(page, 1)
    await expect(page.locator('.next')).toContainText('Первый повторяющийся сигнал')
    await page.reload()
    await page.locator('.signal-link').press('Enter')
    await expect(page.locator(`[data-date="${first.start}"]`)).toBeFocused()
    await expect(details(page)).toContainText('Повторяющийся сигнал')
  })
  test('Два города одной ячейки меняют только местную подпись', async ({ page }) => {
    const log = observe(page)
    await page.goto('/')
    await choose(page, 'crop', 'Картофель')
    await choose(page, 'place', 'Долгопрудный')
    await submit(page).click()
    const f = await result(page)
    await goMonth(page, 7)
    const selected = page.locator('[data-date="2027-07-12"]')
    await selected.click()
    const labels = page.getByRole('checkbox', { name: 'Стадии роста' })
    await labels.uncheck()
    const total = log.forPath('calendar').length
    for (const town of ['Химки', 'Долгопрудный']) {
      await button(page, 'Изменить').click()
      await choose(page, 'place', town)
      await submit(page).click()
      await expect(page.locator('#current-place')).toContainText(town)
      await expect(selected).toHaveAttribute('aria-pressed', 'true')
      await expect(labels).not.toBeChecked()
      await expect(details(page)).toContainText('прошлых сезонов')
    }
    expect(log.forPath('calendar')).toHaveLength(total)
    await page.reload()
    await expect(page.locator('#current-place')).toContainText('Долгопрудный')
    await expect(selected).toHaveAttribute('aria-pressed', 'true')
    await expect(labels).not.toBeChecked()
    await expect(details(page)).toContainText('прошлых сезонов')
    expect(log.forPath('forecast')).toHaveLength(1)
    expect(log.forPath('forecast/' + f.forecast_id)).toHaveLength(1)
    expect(log.events()).not.toContain('location_change')
  })

  for (const motion of ['reduce', 'no-preference'] as const) {
    test('Нижний край кнопки расчёта остаётся под указателем · ' + motion, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: motion })
      await start(page)
      const target = calculate(page)
      await target.scrollIntoViewIfNeeded()
      await page.evaluate(() => document.fonts.ready)
      await target.hover({ trial: true })
      const box = (await target.boundingBox())!
      const x = box.x + box.width / 2
      const y = Math.floor(box.y + box.height - 1)
      await page.mouse.move(x, y)
      const stays = await target.evaluate(async (button, point) => {
        for (let frame = 0; frame < 12; frame++) {
          await new Promise(requestAnimationFrame)
          if (!button.contains(document.elementFromPoint(point.x, point.y))) return false
        }
        return true
      }, { x, y })
      expect(stays).toBe(true)
      await page.mouse.click(x, y)
      await expect(details(page)).toBeVisible()
    })
  }
  test('История • выбранное число видно на низком экране при расчёте с клавиатуры', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 660 })
    await page.goto('/')
    await choose(page, 'crop', 'Картофель')
    await choose(page, 'place', 'Москва')
    await submit(page).click()
    await result(page, true)
    const day = page.locator('[data-date][aria-pressed="true"]')
    await expect(day).toBeFocused()
    await expect(day).toBeInViewport({ ratio: 1 })
  })
  test('Шестая строка мая • шапка, метки и возврат на выбранную неделю', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await start(page, 'Яблоня')
    await result(page)
    await goMonth(page, 5)
    const selected = page.locator('.day[aria-pressed=true]')
    await selected.press('End')
    await expect(selected).toHaveAttribute('data-date', '2027-05-31')
    const markers = button(page, 'Метки')
    await expect(markers).toBeInViewport({ ratio: 1 })
    await markers.click()
    await expect(page.locator('.layer-list')).toBeInViewport()
    await markers.click()
    await expect(page.locator('.week[data-active] .band')).toBeInViewport({ ratio: 1 })
    await expect(selected).toBeInViewport({ ratio: 1 })
    await selected.press('Home')
    await expect(selected).toHaveAttribute('data-date', '2027-05-01')
    await expect.poll(() => selected.evaluate((el) => {
      const rect = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + 2))
    })).toBe(true)
    // Follow the toolbar past the final row. Separate sticky rows would
    // overlap here, even though each button still intersects the viewport.
    const overlapping = await page.locator('.grid-card').evaluate(async (grid) => {
      const bottom = grid.getBoundingClientRect().bottom + scrollY
      for (const remaining of [200, 130, 90]) {
        scrollTo({ top: bottom - remaining, behavior: 'instant' })
        await new Promise((resolve) => requestAnimationFrame(resolve))
        const [title, actions, note] = ['.month-control', '.layer-switch', '.calendar-caption'].map(
          (selector) => grid.querySelector(selector)!.getBoundingClientRect(),
        )
        if (title.bottom > actions.top + 1 || actions.bottom > note.top + 1) return true
      }
      return false
    })
    expect(overlapping).toBe(false)
  })
  test('Метки месяца соответствуют датам и фильтрам после смены месяца и перезагрузки', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 })
    await start(page)
    const key = page.locator('.month-key')
    await expect(key).toBeVisible()
    await expect(key).toContainText('Посадка')
    await goMonth(page, 7)
    await expect(key).toContainText('Стадии роста')
    await expect(key).not.toContainText('Посадка')
    const stages = page.locator('.date-markers i.development')
    await expect(stages).toHaveCount(31)
    await button(page, 'Метки').press('Enter')
    const check = page.getByRole('checkbox', { name: 'Стадии роста' })
    await check.press('Space')
    await expect(check).not.toBeChecked()
    await expect(key).not.toContainText('Стадии роста')
    await expect(stages).toHaveCount(0)
    await page.reload()
    await expect(key).toBeVisible()
    await expect(key).not.toContainText('Стадии роста')
    await button(page, 'Метки').click()
    await check.check()
    await page.locator('[data-date="2027-07-12"]').click()
    await expect(page.locator('dialog .reference-development')).toContainText('Цветение')
    await simpleCopy(page)
  })

  test('История • мобильная карточка и период без оценки', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 })
    await start(page, 'Яблоня')
    await result(page)
    await goMonth(page, 9)
    const edge = page.locator('[data-week="2027-09-13"]')
    await expect(edge).toContainText('Только 13–18 сентября')
    await expect(edge).toHaveAccessibleName(/Только 13–18 сентября.*4 из 4 сезонов/)
    await expect(edge.locator('.band-years i')).toHaveCount(4)
    const outside = page.locator('[data-date="2027-09-19"]')
    await expect(outside).toHaveAccessibleName(/Вне периода расчёта/)
    await expect(outside).not.toHaveAccessibleName(/сигнал/i)
    await outside.click()
    await expect(details(page)).toContainText('Для этого дня нет оценки')
    await expect(details(page).locator('.count, .material')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(edge).toHaveAttribute('aria-pressed', 'false')
    await expect(page.locator('.season-marks [data-selected], .season-chart [aria-current]')).toHaveCount(0)
    await edge.click()
    await expect(page.locator('.season-marks [data-selected]')).toHaveCount(1)
    const evidence = details(page).locator('.week-evidence')
    await expect(evidence.locator('.missing')).toHaveText('В расчёт вошли 4 из 5 сезонов.')
    await expect(evidence.locator('.count strong')).toHaveText('в 4 из 4')
    await expect(details(page).locator('.inspection-plant')).toHaveAttribute('data-crop', 'apple')
    const sprig = details(page).locator('.season-sprig')
    await expect(sprig).toHaveAttribute('aria-hidden', 'true')
    await expect(sprig.locator('[data-state=hit]')).toHaveCount(4)
    await expect(sprig.locator('[data-state=missing]')).toHaveCount(1)
    const leaves = page.locator('.links [aria-pressed=true] .week-leaves')
    await expect(leaves.locator('i')).toHaveCount(4)
    await expect(leaves.locator('.yes')).toHaveCount(4)
    await page.keyboard.press('Escape')
    await goMonth(page, 10)
    await expect(page.locator('.grid-card')).toContainText('Вне периода расчёта')
    await expect(page.locator('.grid-card')).not.toContainText('Недостаточно данных')
    await expect(page.locator('.season-marks i')).toHaveCount(30)
    await expect(page.locator('.season-marks i[data-mark=outside]')).toHaveCount(6)
    await expect(page.locator('.links')).not.toContainText('октября')
    await page.locator('[data-date="2027-10-11"]').click()
    await expect(details(page)).toContainText('Для этой недели нет оценки')
    await simpleCopy(page)
    await expect(page.locator('.seasons')).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
  })

  if ((process.env.PW_ENGINE ?? 'chromium') === 'chromium') {
    test('При высокой контрастности заполненные листья отличимы от пустых', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 })
      await start(page)
      await result(page)
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme, forcedColors: 'active', reducedMotion: 'reduce' })
        for (const selector of ['.band-years', '.week-leaves']) {
          const leaves = page.locator(selector + ':has(.yes):has(i:not(.yes))').first()
          const colors = await leaves.evaluate((row) => {
            const filled = row.querySelector('.yes')!
            return {
              fill: getComputedStyle(filled).backgroundColor,
              empty: getComputedStyle(row.querySelector('i:not(.yes)')!).backgroundColor,
              paper: getComputedStyle(row.closest('button')!).backgroundColor,
              line: getComputedStyle(filled, '::after').backgroundColor,
            }
          })
          expect(colors.fill).not.toBe(colors.empty)
          expect(colors.fill).not.toBe(colors.paper)
          if (selector === '.band-years') expect(colors.line).not.toBe(colors.fill)
        }
      }
    })
  }

  test('Границы недели учитывают смену месяца и начало расчёта при фокусе', async ({ page, browserName }) => {
    const log = observe(page)
    const chosen = page.locator('.day[aria-pressed=true]')
    const range = (start: string) =>
      page.locator(`.week:has([data-week="2027-${start}"]) .week-range[aria-hidden=true]`)
    async function checkSpan(start: string, from: string, to: string) {
      await expect(range(start)).toHaveCSS('opacity', '1')
      const box = (await range(start).boundingBox())!
      const first = (await page.locator(`[data-date="2027-${from}"]`).boundingBox())!
      const last = (await page.locator(`[data-date="2027-${to}"]`).boundingBox())!
      expect(Math.abs(box.x - first.x)).toBeLessThan(1)
      expect(Math.abs(box.x + box.width - last.x - last.width)).toBeLessThan(1)
    }

    await page.setViewportSize({ width: 390, height: 844 })
    await start(page)
    await result(page)
    await expect(page.locator('.band-years').first()).toBeVisible()
    await goMonth(page, 8)
    await expect(chosen).toHaveAttribute('data-date', '2027-08-01')
    const bridge = page.locator('.week[data-active] .week-bridge[aria-hidden=true]')
    await expect(bridge.getByText('26 июля – 1 августа')).toBeVisible()
    await checkSpan('07-26', '08-01', '08-01')
    await chosen.press('ArrowLeft')
    await checkSpan('07-26', '07-26', '07-31')

    await page.setViewportSize({ width: 1440, height: 980 })
    await goMonth(page, 5)
    await page.mouse.move(0, 0)
    await expect(range('05-24')).toHaveCSS('opacity', '0')
    await chosen.press(browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab')
    await expect(page.locator('[data-week="2027-05-24"]')).toBeFocused()
    await checkSpan('05-24', '05-25', '05-30')
    await expect(chosen).toHaveAttribute('data-date', '2027-05-01')
    await page.getByRole('checkbox', { name: 'Полосы риска' }).uncheck()
    await expect(page.locator('.week-range, .week-bridge')).toHaveCount(0)
    expect(log.events()).not.toContain('week_open')
    expect(log.forPath('forecast')).toHaveLength(1)
  })

  test('Короткая первая неделя не приписывает понедельнику оценку вторника', async ({ page }) => {
    const log = observe(page)
    await start(page)
    await result(page)
    await goMonth(page, 5)
    await page.locator('[data-date="2027-05-24"]').click()
    await expect(details(page)).toContainText('Вне периода расчёта')
    await expect(page.locator('.season-marks [data-selected]')).toHaveCount(0)
    const first = page.locator('[data-week="2027-05-24"]')
    await expect(first).toContainText('Только 25–30 мая')
    await first.click()
    await expect(page.locator('[data-date="2027-05-25"]')).toHaveAttribute('aria-pressed', 'true')
    await expect(details(page)).toContainText('Недостаточно данных')
    await expect(details(page).locator('.week-evidence .count, .inspection-hint')).toHaveCount(0)
    await expect(details(page).locator('.season-leaf')).toHaveCount(5)
    await expect(details(page).locator('.season-leaf[data-state=hit]')).toHaveCount(0)
    await expect(details(page)).not.toContainText('Вне периода расчёта')
    await expect(page.locator('.season-marks i[data-mark=outside]')).toHaveCount(13)
    await expect
      .poll(() =>
        log
          .bodies('events')
          .filter((e) => e.name === 'week_open')
          .map((e) => e.week_start),
      )
      .toEqual(['2027-05-24'])
    await page.getByRole('checkbox', { name: 'Полосы риска' }).uncheck()
    await expect(page.locator('.band')).toHaveCount(0)
    await expect(page.locator('.season-overview')).toBeVisible()
    await expect(page.locator('.links')).toContainText('25–30 мая')
    await page.locator('.links button').filter({ hasText: '25–30 мая' }).click()
    await expect(details(page)).toContainText('25–30 мая')
    expect(log.forPath('forecast')).toHaveLength(1)
  })
  test('Печать месяца сохраняет границы расчёта, метки и выбор без повторных событий', async ({ page }) => {
    const log = observe(page)
    await page.addInitScript(() => {
      window.print = () => window.dispatchEvent(new Event('beforeprint'))
    })
    await start(page)
    const sheet = page.locator('.paper-month')
    async function print() {
      await button(page, 'Распечатать месяц').click()
      await page.emulateMedia({ media: 'print' })
      await expect(sheet).toBeVisible()
      await expect(sheet).toContainText('Мои заметки')
      await expect(sheet).not.toContainText(/Пока нет|Истра|Хочу попробовать|Рассчитать риск/)
      await expect(page.locator('.app')).not.toBeVisible()
    }
    async function close() {
      await page.emulateMedia({ media: 'screen' })
      await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
      await expect(sheet).toHaveCount(0)
    }
    await goMonth(page, 7)
    await print()
    await expect(sheet.locator('h1')).toContainText('Июль 2027')
    await expect(sheet.locator('.paper-signal')).toHaveCount(0)
    await expect(sheet).toContainText('Стадии роста')
    await close()
    expect(log.forPath('forecast')).toHaveLength(0)
    await result(page)
    await goMonth(page, 5)
    await page.getByRole('checkbox', { name: 'Стадии роста' }).uncheck()
    await print()
    await expect(sheet).toContainText('Фитофтороз картофеля')
    await expect(sheet).toContainText('Вне периода расчёта')
    await expect(sheet).toContainText('Только 25–30 мая')
    await expect(sheet).toContainText('Недостаточно данных')
    await expect(sheet).toContainText(/Сезонов с данными — [0-2] из 5/)
    await expect(sheet).not.toContainText('Стадии роста')
    await expect(sheet.locator('.paper-mark.development')).toHaveCount(0)
    await expect(sheet.locator('.paper-day-marks .planting')).toHaveCount(15)
    await close()
    await expectMonth(page, 5)
    await goMonth(page, 8)
    await print()
    const weeks = sheet.locator('tbody .paper-signal')
    await expect(weeks.first()).toContainText('26 июля – 1 августа')
    await expect(weeks.last()).toContainText('30 августа – 5 сентября')
    await expect(sheet.locator('.paper-day-marks .harvest')).toHaveCount(12)
    await close()
    await expectMonth(page, 8)
    await expect(page.getByRole('checkbox', { name: 'Стадии роста' })).not.toBeChecked()
    await page.getByRole('checkbox', { name: 'Полосы риска' }).uncheck()
    await print()
    await expect(sheet).toContainText('Полосы риска скрыты')
    await expect(sheet.locator('.paper-signal')).toHaveCount(0)
    await close()
    expect(log.forPath('forecast')).toHaveLength(1)
    expect(
      log.bodies('events').filter((e) => ['care_open', 'week_open'].includes(String(e.name))),
    ).toHaveLength(0)
  })

  test('Обзор связывает карточку с понедельником, не меняя расчёт или выбранную дату', async ({
    page,
    browserName,
  }) => {
    await page.setViewportSize({ width: 1440, height: 980 })
    const log = observe(page)
    await start(page)
    const forecast = await result(page)
    const chosen = page.locator('.day[aria-pressed=true]')
    const date = await chosen.getAttribute('data-date')
    const chart = page.locator('.season-chart')
    const readout = page.locator('.season-readout')
    const markerError = () =>
      chart.evaluate((node) => {
        const mark = node.querySelector('i[data-match]') ?? node.querySelector('i[data-selected]')
        const bee = document.querySelector('.orchard-bee')?.getBoundingClientRect()
        const box = mark?.getBoundingClientRect()
        return bee && box ? Math.abs(bee.left + bee.width / 2 - box.left - box.width / 2) : Infinity
      })
    await expect.poll(markerError).toBeLessThan(1)
    await expect(page.locator('.season-total')).toHaveText('Всего недель — ' + forecast.weeks.length)
    const heights = await chart.locator('.season-marks i').evaluateAll((bars) =>
      bars.map((bar) => bar.getBoundingClientRect().height / bar.parentElement!.getBoundingClientRect().height),
    )
    expect(heights).toHaveLength(forecast.weeks.length)
    forecast.weeks.forEach((week, n) => {
      if (week.level !== 'insufficient' && week.hits > 0) {
        expect(heights[n]).toBeCloseTo(week.hits / week.valid, 2)
      }
    })
    const june = chart.getByRole('button', { name: /^Июн\./ })
    const july = chart.getByRole('button', { name: /^Июл\./ })
    const matches = page.locator('.links [data-match]')
    const following = page.locator('.links button').filter({ hasText: '5–11 июля' })
    const crossing = page.locator('.links button').filter({ hasText: '28 июня – 4 июля' })
    const group = page.locator('.week-group').filter({ hasText: '28 июня – 4 июля' })
    await expect(group.locator('h4')).toHaveText('Июнь')
    await expect(group.locator('h4 svg')).toHaveAttribute('aria-hidden', 'true')
    const juneWeeks = forecast.weeks.filter((w) => w.start.startsWith('2027-06') && w.level !== 'none')
    await june.hover()
    await expect(readout.locator('strong')).toHaveText('Июнь')
    await expect(matches).toHaveCount(juneWeeks.length)
    await expect(crossing).toHaveAttribute('data-match')
    await july.hover()
    await expect(matches).toHaveCount(4)
    await expect(crossing).not.toHaveAttribute('data-match')
    await page.mouse.move(0, 0)
    const tab = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab'
    await june.focus()
    await chart.getByRole('button', { name: /^Май\./ }).hover()
    await june.press(tab)
    await expect(july).toBeFocused()
    await expect(matches).toHaveCount(4)
    // Scrolling can put another row under a stationary mouse after Tab.
    await crossing.dispatchEvent('pointerover', { pointerType: 'mouse' })
    await expect(crossing).not.toHaveAttribute('data-match')
    await expect(matches).toHaveCount(4)
    await page.mouse.move(0, 0)
    await following.press('Shift+' + tab)
    await expect(crossing).toBeFocused()
    await expect(june.locator('i[data-match]')).toHaveCount(1)
    await expect(june.locator('i').last()).toHaveAttribute('data-match')
    await expect(readout.locator('strong')).toHaveText('28 июня – 4 июля')
    const time = forecast.weeks.find((w) => w.start === '2027-06-28')!
    await expect(readout.locator('span')).toHaveText(`${time.hits} из ${time.valid} сезонов`)
    await expect.poll(markerError).toBeLessThan(1)
    await july.hover()
    await expect(matches).toHaveCount(4)
    await page.mouse.move(0, 0)
    await expect(june.locator('i').last()).toHaveAttribute('data-match')
    await page.locator('.frequent-filter input').check()
    await expect(chart.locator('i[data-match]')).toHaveCount(0)
    await expect.poll(markerError).toBeLessThan(1)
    await expect(chart.locator('i')).toHaveCount(forecast.weeks.length)
    await expect(chosen).toHaveAttribute('data-date', date!)
    expect(log.forPath('forecast')).toHaveLength(1)
    expect(log.events()).not.toContain('week_open')
  })

  test('На узком экране длинная дата не сдвигает список, пропуск отличается от отсутствия сигнала', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 568 })
    await start(page)
    await result(page)
    await page.evaluate(() => document.fonts.ready)
    const readout = page.locator('.season-readout')
    const height = () => readout.evaluate((node) => node.getBoundingClientRect().height)
    const original = await height()
    const chart = page.locator('.season-chart')
    await chart.getByRole('button', { name: /^Апр\./ }).hover()
    await expect(readout.locator('span')).toHaveText('Вне расчёта')
    await chart.getByRole('button', { name: /^Май\./ }).hover()
    await expect(readout.locator('span')).toHaveText('0 с сигналом · 1 без оценки')
    await page.locator('.links button').filter({ hasText: '25–30 мая' }).hover()
    await expect(readout.locator('span')).toHaveText('Без оценки')
    await page.locator('.links button').filter({ hasText: '30 августа – 5 сентября' }).hover()
    await expect(readout.locator('strong')).toHaveText('30 августа – 5 сентября')
    expect(await height()).toBe(original)
  })

  test('Панорама появляется над графиком, оставляет метки на месте и учитывает сокращение движения', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.setViewportSize({ width: 390, height: 844 })
    await start(page)
    await result(page)
    const art = page.locator('.season-orchard')
    await art.scrollIntoViewIfNeeded()
    await expect(art).toHaveAttribute('aria-hidden', 'true')
    const mill = art.locator('.windmill')
    await expect(mill).toHaveCSS('animation-name', 'mill-breeze')
    const wings = page.locator('.bee-wings')
    await expect(wings).toHaveCSS('animation-name', /^bee-(wing|flap)$/)
    const first = page.locator('.season-marks i').first()
    await expect(first).toHaveCSS('animation-name', 'none')
    await expect(art.locator('.orchard-night')).toBeHidden()
    await button(page, 'Вечерняя тема').click()
    await expect(art.locator('.orchard-night')).toBeVisible()
    await expect(page.locator('.season-marks i')).toHaveCount(30)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(mill).toHaveCSS('animation-name', 'none')
    await expect(wings).toHaveCSS('animation-name', 'none')
  })

  for (const width of [360, 1280]) {
    test('Из недели в сезон и обратно без повторного расчёта · ' + width, async ({ page }) => {
      await page.setViewportSize({ width, height: 720 })
      const log = observe(page)
      await start(page)
      const f = await result(page)
      const frequent = f.weeks.filter((w) => w.level === 'frequent')
      expect(frequent.length).toBeGreaterThan(0)
      await goMonth(page, 7)
      await page.locator('[data-date="2027-07-12"]').click()
      await button(page, 'Весь сезон').press('Enter')
      const title = page.getByRole('heading', { name: 'Недели сезона' })
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(title).toBeFocused()
      await expect(title).toBeInViewport({ ratio: 1 })
      const all = page.locator('.links button')
      const count = await all.count()
      expect(count).toBeGreaterThan(frequent.length)
      const key = page.locator('.season-key')
      const totals = await key.innerText()
      const filter = page.getByRole('checkbox', { name: /Только частые сигналы/ })
      await expect(page.locator('.frequent-filter b')).toContainText(String(frequent.length))
      await filter.check()
      const monthNumbers = [...new Set(frequent.map((w) => String(Number(w.start.slice(5, 7)))))]
      const groups = page.locator('.week-group')
      expect(await groups.evaluateAll((items) => items.map((el) => el.getAttribute('data-for-month')))).toEqual(
        monthNumbers,
      )
      await expect(page.locator('.week-group:not(:has(button))')).toHaveCount(0)
      await expect(all).toHaveCount(frequent.length)
      await expect(page.locator('.links [data-level="frequent"]')).toHaveCount(frequent.length)
      await expect(page.locator('.season-marks i')).toHaveCount(f.weeks.length)
      expect(await key.innerText()).toBe(totals)
      await filter.press('Space')
      await expect(all).toHaveCount(count)
      await expect(page.locator('.links')).toContainText('Без оценки')
      await filter.check()
      await all.first().click()
      await expect(details(page)).toContainText('Частый сигнал')
      await expect
        .poll(() =>
          log
            .bodies('events')
            .filter((e) => e.name === 'week_open')
            .map((e) => e.week_start),
        )
        .toEqual(['2027-07-12', frequent[0].start])
      expect(log.forPath('forecast')).toHaveLength(1)
    })
  }
  test('Посев и высадка разделены по способам выращивания, каждый срок открывает нужный день', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 640 })
    const log = observe(page)
    await start(page, 'Огурец')
    const planting = page.locator('.season-item.planting')
    await expect(planting.getByRole('group', { name: 'Через рассаду' }).getByRole('button')).toHaveCount(2)
    await expect(planting.locator('button > svg:visible')).toHaveCount(3)
    await expect(planting.locator('.alternative')).toHaveText('или')
    for (const [label, date] of [
      ['Посев на рассаду', '04-25'],
      ['Высадка рассады', '06-01'],
      ['Сразу в грунт', '05-25'],
    ]) {
      await planting.getByRole('button', { name: new RegExp(label) }).click()
      await expect(page.locator(`[data-date="2027-${date}"]`)).toBeFocused()
    }
    await change(page, 'crop', 'Томат')
    const options = planting.getByRole('group', { name: 'Варианты высадки рассады' })
    await expect(options).toContainText('с 20 мая')
    await expect(options).toContainText('1–10 июня')
    await expect(options.locator('.alternative')).toHaveText('или')
    await change(page, 'crop', 'Картофель')
    await expect(planting).toContainText('прогрев почвы до +8 °C')
    await expect(planting.locator('.alternative')).toHaveCount(0)
    await change(page, 'crop', 'Яблоня')
    await expect(planting.locator('.alternative')).toHaveText('или')
    await expect(page.locator('.season-item.harvest')).toContainText('Летние сорта')
    await expect(page.locator('.season-item.harvest')).toContainText('Осенние сорта')
    await change(page, 'crop', 'Земляника садовая')
    const choices = planting.locator('.season-options button')
    await expect(choices).toHaveCount(2)
    const stacked = () =>
      choices.evaluateAll(([a, b]) => a.getBoundingClientRect().bottom <= b.getBoundingClientRect().top)
    await page.setViewportSize({ width: 390, height: 844 })
    expect(await stacked()).toBe(false)
    await page.setViewportSize({ width: 320, height: 568 })
    expect(await stacked()).toBe(true)
    expect(log.forPath('forecast')).toHaveLength(0)
  })
  test('Заголовок передаёт название и город календарю без сдвига дат', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await start(page, 'Огурец')
    const town = page.locator('#current-place')
    const site = page.locator('.month-site')
    const firstRow = page.locator('.grid-card .week').first()
    await expect(town).toBeInViewport({ ratio: 1 })
    await expect(site).toBeHidden()
    const y = () => firstRow.evaluate((row) => row.getBoundingClientRect().top + window.scrollY)
    const top = await y()
    await page.locator('.grid-card').evaluate((grid) => grid.scrollIntoView({ behavior: 'instant' }))
    await expect(site).toBeVisible()
    await expect(site).toHaveText('Огурец · Истра')
    expect(Math.abs((await y()) - top)).toBeLessThan(1)
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
    await expect(site).toBeHidden()
    await page.setViewportSize({ width: 1024, height: 640 })
    await expect(calculate(page)).toBeInViewport({ ratio: 1 })
  })

  test('Условия посадки и ухода видны в ближайшей работе, названии дня и плане', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 })
    await start(page)
    await goMonth(page, 4)
    const next = page.locator('.reference .work-link')
    await expect(next).toContainText('прогрев почвы до +8 °C')
    await next.press('Enter')
    const day = (md: string) => page.locator(`[data-date="2027-${md}"]`)
    await expect(day('05-01')).toBeFocused()
    await expect(day('05-01')).toHaveAccessibleName(/прогрев почвы до \+8 °C/)
    await change(page, 'crop', 'Огурец')
    await goMonth(page, 6)
    await expect(page.locator('.reference-planting')).toContainText('через рассаду или сразу в грунт')
    await expect(day('06-03')).toHaveAccessibleName(/Через 10 дней после высадки/)
    await day('06-03').press('Enter')
    const plan = page.locator('dialog .reference')
    await expect(plan).toContainText('через рассаду или сразу в грунт')
    const art = plan.locator('.reference-planting .planting-art[aria-hidden="true"]')
    await expect(art).toHaveCount(2)
    const seed = art.locator('.falling-seed').first()
    await expect(seed).toHaveCSS('animation-name', 'none')
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await expect(seed).toHaveCSS('animation-name', 'sow-seed')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(seed).toHaveCSS('animation-name', 'none')
    await plan.getByRole('button', { name: 'Уход и подкормки' }).click()
    await expect(plan).toContainText('от даты высадки на вашем участке')
    await expect(plan).toContainText('Через 10 дней после высадки')
    await page.keyboard.press('Escape')
    // Возврат фокуса после закрытия диалога происходит на следующем кадре.
    await expect(plan).toHaveCount(0)
    await expect(day('06-03')).toBeFocused()
    await day('06-08').press('Enter')
    await expect(page.getByRole('dialog')).toHaveAccessibleName(/8 июня/)
    await expect(plan).not.toContainText('или сразу в грунт')
    await checkPublicCopy(page)
  })

  test('Карточка ухода открывается в пределах экрана, печать сохраняет элементы питания', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await start(page)
    await result(page)
    await goMonth(page, 7)
    await page.locator('[data-date="2027-07-19"]').click()
    const sheet = page.locator('dialog.sheet')
    const open = sheet.getByRole('button', { name: 'Уход и подкормки' })
    await open.focus()
    await open.press('Enter')
    const care = sheet.locator('.care-detail')
    await expect(sheet.locator('.care-heading[data-kind=feeding] .care-art')).toHaveAttribute(
      'aria-hidden',
      'true',
    )
    await expect(care).toContainText('клубней')
    await expect(care.locator('dd')).toHaveText('калий')
    await expect(care).toBeInViewport({ ratio: 1 })
    await expect(open).toBeFocused()
    await page.keyboard.press('Escape')
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))
    await expect(page.locator('.paper-month .care-detail dd')).toHaveText('калий')
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
    await goMonth(page, 8)
    await page.locator('[data-date="2027-08-20"]').click()
    await open.click()
    await expect(sheet.locator('.care-heading[data-kind=skip] .care-art')).toBeVisible()
    await expect(care).toContainText('перерыв')
    await expect(care.locator('dd')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await goMonth(page, 9)
    await page.locator('[data-date="2027-09-10"]').click()
    await open.click()
    await expect(sheet.locator('.care-heading[data-kind=care] .care-art')).toBeVisible()
    await expect(care).toContainText('подготовьте почву')
    await expect(care.locator('dd')).toHaveCount(0)
  })

  test('Карточка ухода • три элемента на узком экране и в печати', async ({ page }) => {
    const log = observe(page)
    await page.setViewportSize({ width: 320, height: 568 })
    await start(page)
    await button(page, 'Вечерняя тема').click()
    await goMonth(page, 6)
    const panel = page.locator('.reference .care-info')
    await panel.locator('.disclosure').press('Enter')
    const nutrients = ['азот', 'фосфор', 'калий']
    await expect(panel.locator('dd .care-nutrient')).toHaveText(nutrients)
    await expect(panel.locator('.care-detail')).toBeInViewport({ ratio: 1 })
    expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))
    const paper = page.locator('.paper-month')
    await expect(paper.locator('.care-detail dd')).toHaveText(nutrients.join(', '))
    await expect(paper.locator('.care-art')).toHaveCount(0)
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
    await expect.poll(() => log.events().filter((e) => e === 'care_open')).toHaveLength(1)
    expect(log.forPath('forecast')).toHaveLength(0)
  })

  test('Действующие вещества • справочник по культуре и фильтр без назначения обработки', async ({ page }) => {
    const log = observe(page)
    await start(page)
    const guide = page.locator('.reference .substance-guide')
    const toggle = guide.getByRole('button', { name: 'Действующие вещества' })
    const body = guide.locator('.substance-guide-body')
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    for (const name of [/мандипропамид/i, /тиаметоксам/i, /Bacillus subtilis/i])
      await expect(body.getByRole('listitem').filter({ hasText: name })).toBeVisible()
    await expect(body).not.toContainText(
      /фитоспорин|актара|ревус|эпин|брексил|маг-бор|\d+\s*(?:%|м?г|м?л|дн)|опрыскайте|обработайте/i,
    )
    const blight = body.getByRole('button', { name: /фитофтороз/i })
    await blight.click()
    await expect(blight).toHaveAttribute('aria-pressed', 'true')
    await expect(body.getByRole('listitem')).toHaveText([/^мандипропамид$/i, /^Bacillus subtilis$/i])
    // У перца тоже встречается фитофтороз, но набор веществ и выбор фильтра должны обновиться.
    await anotherReference(page, 'Перец')
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await toggle.click()
    await expect(body.getByRole('button', { name: 'Все', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(body).toContainText(/имидаклоприд/i)
    await expect(body).not.toContainText(/мандипропамид|тиаметоксам|брексил/i)
    expect(log.forPath('forecast')).toHaveLength(0)
    expect(log.forPath('recommendations')).toHaveLength(0)
    expect(log.requests.some((r) => new URL(r.url()).searchParams.get('advice') === 'true')).toBe(false)
    expect(log.events()).not.toContain('advice_open')
  })

  test('Действующие вещества • доступ с клавиатуры в карточке дня на телефоне', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 })
    const log = observe(page)
    await start(page)
    await result(page)
    await goMonth(page, 7)
    const date = page.locator('[data-date="2027-07-19"]')
    await date.press('Enter')
    const sheet = page.locator('dialog.sheet')
    const guide = sheet.locator('.substance-guide')
    const toggle = guide.getByRole('button', { name: 'Действующие вещества' })
    await toggle.focus()
    await toggle.press('Enter')
    await expect(toggle).toBeFocused()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const blight = guide.getByRole('button', { name: /фитофтороз/i })
    await expect(blight).toBeInViewport({ ratio: 1 })
    await blight.press('Space')
    await expect(blight).toHaveAttribute('aria-pressed', 'true')
    await expect(guide).toContainText(/мандипропамид/i)
    await expect(guide).not.toContainText(/тиаметоксам/i)
    const reset = guide.getByRole('button', { name: 'Все', exact: true })
    await reset.press('Space')
    await expect(reset).toBeFocused()
    await expect(guide.getByRole('listitem')).toHaveCount(11)
    await expect(guide.getByRole('listitem').last()).toBeInViewport({ ratio: 1 })
    expect(await guide.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    await page.keyboard.press('Escape')
    await expect(date).toBeFocused()
    await expect(page.locator('.reference .substance-guide button[aria-expanded]')).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    expect(log.forPath('forecast')).toHaveLength(1)
    expect(log.forPath('recommendations')).toHaveLength(0)
  })

  test('Действующие вещества • в старом календаре нет пустого справочника', async ({ page }) => {
    await page.route('**/api/v1/calendar?*', async (route) => {
      const response = await route.fetch()
      const calendar = await response.json()
      delete calendar.substance_guide
      await route.fulfill({ response, json: calendar })
    })
    await start(page)
    await expect(page.locator('.reference')).toBeVisible()
    await expect(page.locator('.substance-guide')).toHaveCount(0)
  })

  test('У лука осмотр зависит от фактической посадки и сбора, полосы продолжаются', async ({ page }) => {
    await start(page, 'Лук')
    await result(page)
    for (const [month, md, text] of [
      [4, '04-12', 'Если растения уже на грядке'],
      [8, '08-16', 'Если урожай ещё не собран'],
    ] as const) {
      await goMonth(page, month)
      await page.locator(`[data-date="2027-${md}"]`).click()
      await expect(details(page).locator('.inspection-hint')).toContainText(text)
      await expect(details(page).locator('.frequency')).toBeVisible()
    }
  })

  test('Срок ухода совпадает с условием на экране и в печати', async ({ page }) => {
    await start(page, 'Лук')
    await goMonth(page, 6)
    const marks = page.locator('.date-markers .care')
    await expect(marks).toHaveCount(20)
    await expect(page.locator('[data-date="2027-06-10"]')).not.toHaveAccessibleName(/Подкормка/)
    await expect(page.locator('[data-date="2027-06-11"]')).toHaveAccessibleName(/С середины июня/)
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))
    const paper = page.locator('.paper-month')
    await expect(paper.locator('.paper-day-marks .care')).toHaveCount(20)
    await expect(paper).toContainText('С середины июня, при формировании головки')
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  })

  test('Доступные подписи и контраст реального интерфейса в обеих темах', async ({ page }) => {
    test.setTimeout(60_000)
    const scan = async () => {
      const { violations } = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze()
      expect(
        violations.map(({ id, nodes }) => [id, nodes.slice(0, 3).map((n) => [n.target, n.failureSummary])]),
      ).toEqual([])
    }
    await start(page, 'Яблоня')
    await scan()
    await result(page)
    await goMonth(page, 9)
    await scan()
    await button(page, /Выбрать месяц/).click()
    await scan()
    await page.keyboard.press('Escape')
    await button(page, 'Вечерняя тема').click()
    await expect(button(page, 'Вечерняя тема')).toHaveAttribute('aria-pressed', 'true')
    await page.setViewportSize({ width: 375, height: 667 })
    await scan()
    await page.locator('[data-week="2027-09-13"]').click()
    await scan()
    await page.keyboard.press('Escape')
    await button(page, /Выбрать месяц/).click()
    await scan()
    await page.keyboard.press('Escape')
    await change(page, 'crop', 'Картофель')
    await button(page, 'Недавние календари').click()
    await scan()
  })

  for (const width of [320, 390, 1280]) {
    test(
      'Недели можно листать в карточке без пересчёта и повторного открытия · ' + width,
      async ({ page }) => {
        await page.setViewportSize({ width, height: width === 320 ? 568 : 768 })
        const log = observe(page)
        await start(page, 'Яблоня')
        await result(page)
        const previous = button(page, 'Предыдущая неделя')
        const next = button(page, 'Следующая неделя')
        const card = page.locator(width < 960 ? 'dialog.sheet' : 'aside .details')
        await goMonth(page, 7)
        await page.locator('[data-date="2027-07-29"]').click()
        await expect(card).toContainText('26 июля – 1 августа')
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        const summary = card.locator('.week-summary')
        await next.press('Enter')
        await expect(card).toContainText('2–8 августа')
        await expect(summary).toHaveAttribute('data-direction', 'next')
        await expect(card.locator('.journal-date')).toHaveCSS('animation-name', 'week-turn')
        await expect(next).toBeFocused()
        await expect(page.locator('[data-date="2027-08-05"]')).toHaveAttribute('aria-pressed', 'true')
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await previous.click()
        await expect(card).toContainText('26 июля – 1 августа')
        await expect(summary).toHaveAttribute('data-direction', 'previous')
        await expect(card.locator('.journal-date')).toHaveCSS('animation-name', 'none')
        await expect(summary).toHaveCSS('animation-name', 'none')
        if (width < 960) {
          await page.keyboard.press('Escape')
          await expect(page.locator('[data-date="2027-07-29"]')).toBeFocused()
        }
        await goMonth(page, 9)
        await page.locator('[data-date="2027-09-12"]').click()
        await next.click()
        await expect(card).toContainText('13–18 сентября')
        await expect(page.locator('[data-date="2027-09-18"]')).toHaveAttribute('aria-pressed', 'true')
        await expect(next).toHaveAttribute('aria-disabled', 'true')
        await next.press('Enter')
        await expect(card).toContainText('13–18 сентября')
        await previous.press('Enter')
        await expect(page.locator('[data-date="2027-09-12"]')).toHaveAttribute('aria-pressed', 'true')
        await expect
          .poll(() =>
            log
              .bodies('events')
              .filter((e) => e.name === 'week_open')
              .map((e) => e.week_start),
          )
          .toEqual(['2027-07-26', '2027-08-02', '2027-07-26', '2027-09-06', '2027-09-13', '2027-09-06'])
        expect(log.forPath('forecast')).toHaveLength(1)
        expect(await card.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
      },
    )
  }

  test('Ветка сезонов • при смене недели раскрываются только изменившиеся листья', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await start(page)
    await result(page)
    await goMonth(page, 7)
    await date(page, '07-05').click()
    const card = details(page)
    const next = button(page, 'Следующая неделя')
    for (const period of ['12–18 июля', '19–25 июля', '26 июля – 1 августа']) {
      const previous = await card.evaluateHandle((section) => ({
        stem: section.querySelector('.season-sprig'),
        leaves: Array.from(section.querySelectorAll('.season-leaf'), (leaf) => ({
          node: leaf,
          state: leaf.getAttribute('data-state'),
        })),
        scene: section.querySelector('.inspection-sky'),
        lens: section.querySelector('.inspection-lens'),
      }))
      await next.press('Enter')
      await expect(page.locator('dialog.sheet .journal-date')).toHaveText(period)
      const stable = await card.evaluate((section, old) => {
        const leaves = Array.from(section.querySelectorAll('.season-leaf'))
        const scene = section.querySelector('.inspection-sky')
        return (
          old.stem === section.querySelector('.season-sprig') &&
          (!scene || !old.scene || old.scene === scene) &&
          (!scene || !old.scene || (old.lens !== null && old.lens === section.querySelector('.inspection-lens'))) &&
          leaves.length === 5 &&
          leaves.every((leaf, i) => {
            const changed = old.leaves[i].state !== leaf.getAttribute('data-state')
            return changed === (old.leaves[i].node !== leaf)
          })
        )
      }, previous)
      await previous.dispose()
      expect(stable).toBe(true)
    }
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await button(page, 'Предыдущая неделя').click()
    await expect(card.locator('.season-leaf').first()).toHaveCSS('animation-name', 'none')
    await expect(page.locator('dialog.sheet .journal-date')).toHaveCSS('animation-name', 'none')
  })

  test('Недельная карточка • пролистывание после расчёта не сдвигает стрелку', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await start(page)
    await result(page)
    const next = button(page, 'Следующая неделя')
    const date = details(page).locator('.period-title')
    const box = (await next.boundingBox())!
    for (let step = 0; step < 4; step++) {
      const previous = await date.innerText()
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
      await expect(date).not.toHaveText(previous)
      expect(Math.abs((await next.boundingBox())!.y - box.y)).toBeLessThan(2)
    }
  })

  test('Недельная карточка • быстрый переход к справке сохраняет новый фокус', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 640 })
    await start(page)
    await result(page)
    const day = page.locator('.day[aria-pressed=true]')
    const info = details(page).locator('.material > .disclosure')
    await expect(info).toBeVisible()
    await day.evaluate(async (el: HTMLButtonElement) => {
      // Activate the same selection and move focus before the next paint.
      el.focus()
      el.click()
      await Promise.resolve()
      document.querySelector<HTMLButtonElement>('.details .material > .disclosure')!.focus()
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    })
    await expect(info).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(details(page).locator('.material-copy')).toBeVisible()
  })

  test('Недельная карточка • при чтении справки дата и стрелки остаются доступны', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 640 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await start(page, 'Яблоня')
    await result(page)
    await goMonth(page, 7)
    await date(page, '07-12').press('Enter')
    const card = details(page)
    const next = button(page, 'Следующая неделя')
    const info = card.locator('.material > .disclosure')
    await info.press('Enter')
    await expect(card.locator('.material-copy')).toBeVisible()
    await expect(info).toBeInViewport({ ratio: 1 })
    await expect(card.locator('.period-title')).toHaveText('12–18 июля')
    await expect(card.locator('.period-title')).toBeInViewport({ ratio: 1 })
    await expect(next).toBeInViewport({ ratio: 1 })
    const box = (await next.boundingBox())!
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await expect(card.locator('.period-title')).toHaveText('19–25 июля')
    await expect(card.locator('.week-evidence')).toBeInViewport({ ratio: 1 })
    await expect(card.locator('.material-copy')).toHaveCount(0)
    await next.press('Escape')
    await expect(date(page, '07-19')).toBeFocused()
  })

  test('Стрелки недели остаются под пальцем, выбранная строка видна на низком экране', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await start(page, 'Яблоня')
    await result(page)
    await goMonth(page, 8)
    await page.locator('[data-date="2027-08-31"]').click()
    const arrow = button(page, 'Следующая неделя')
    const first = (await arrow.boundingBox())!
    await page.mouse.click(first.x + 16, first.y + 16)
    await expect(page.locator('dialog.sheet')).toContainText('6–12 сентября')
    expect(Math.abs((await arrow.boundingBox())!.y - first.y)).toBeLessThan(2)
    await page.mouse.click(first.x + 16, first.y + 16)
    await expect(page.locator('dialog.sheet')).toContainText('13–18 сентября')
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 960, height: 540 })
    await goMonth(page, 8)
    const aug = page.locator('[data-date="2027-08-31"]')
    await aug.click()
    await aug.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
    await arrow.press('Enter')
    await expect(arrow).toBeFocused()
    const active = page.locator('[data-date="2027-09-07"]')
    await expect(active).toBeInViewport({ ratio: 1 })
    await expect
      .poll(() =>
        active.evaluate((element) => {
          const { x, y, width, height } = element.getBoundingClientRect()
          return element.contains(document.elementFromPoint(x + width / 2, y + height / 2))
        }),
      )
      .toBe(true)
  })

  test('История • при сбое пересчёта старый результат явно отмечен', async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 990 })
    await start(page, 'Яблоня')
    await result(page)
    await page.route('**/api/v1/forecast', (r) =>
      r.fulfill({ status: 503, json: { error: { code: 'SOURCE_UNAVAILABLE' } } }),
    )
    await button(page, 'Пересчитать').click()
    await expect(page.getByRole('alert')).toContainText('предыдущий расчёт')
    await expect(page.getByRole('alert')).toBeInViewport({ ratio: 1 })
    await expect(button(page, 'Повторить')).toBeInViewport({ ratio: 1 })
  })
  for (const width of [360, 768, 1280]) {
    test('Выбор даты показывает только актуальные работы · ' + width, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 })
      await page.goto('/')
      await choose(page, 'crop', 'Перец')
      await choose(page, 'place', 'Истра')
      await submit(page).click()
      await goMonth(page, 8)
      const card = page.locator(width < 960 ? 'dialog .reference' : 'aside .reference')
      await page.locator('[data-date="2027-08-18"]').press('Enter')
      await expect(card).toContainText('Фитофтороз')
      if (width < 960) {
        await expect(card.locator('h3')).toHaveText('Что в этот день')
        await page.keyboard.press('Escape')
      } else {
        await expect(card.locator('h3')).toHaveText('18 августа')
        await expect(card.locator('h3')).toBeInViewport()
      }
      const chosen = page.locator('[data-date="2027-08-22"]')
      await chosen.click()
      await expect(card).toContainText('Сбор урожая')
      await expect(card).not.toContainText('Фитофтороз')
      await checkPublicCopy(page)
      if (width >= 960) {
        await button(page, 'Весь месяц').click()
        await expect(chosen).toBeFocused()
        await expect(card).toContainText('план на месяц')
        await expect(card).toContainText('Фитофтороз')
      }
    })
  }

  test('Справочные сроки отделены от расчёта по погоде района', async ({ page }) => {
    await start(page)
    const forecast = await result(page)
    await goMonth(page, 7)
    await page.locator('[data-date="2027-07-12"]').click()
    const panel = details(page)
    const info = panel.getByRole('button', { name: /О сроках наблюдения · Фитофтороз/i })
    await info.click()
    const comparison = panel.locator('.local-timing')
    const week = forecast.weeks.find((w) => w.start === '2027-07-12')!
    await expect(comparison).toContainText('раньше обычного срока для средней полосы')
    await expect(comparison).toContainText('12–18 июля')
    await expect(comparison).toContainText(`Сигнал был в ${week.hits} из ${week.valid}`)
    await expect(panel.getByRole('button', { name: /О проблеме/ })).toHaveCount(0)
    const scale = panel.locator('.observation-months')
    await expect(panel.locator('.watch-calendar')).toHaveCount(0)
    await expect(scale).toHaveAttribute('aria-hidden', 'true')
    await expect(scale.locator('[data-observe]')).toHaveText(['Июл', 'Авг'])
    // The selected week starts on July 12. The reference dates start on July 20.
    const ranges = await scale.locator('i').evaluateAll((bars) =>
      bars.map((bar) => [getComputedStyle(bar).gridColumnStart, getComputedStyle(bar).gridColumnEnd]),
    )
    expect(ranges).toEqual([['20', '32'], ['1', '16']])
    await expect(panel).toContainText('20 июля – 15 августа')
    // The next week overlaps July 20, so leave the original note in place.
    await button(page, 'Следующая неделя').click()
    await info.click()
    await expect(comparison).toHaveCount(0)
    await expect(panel).toContainText('обычные сроки для средней полосы')
    await expect(panel).toContainText('и в другие недели')
    await checkPublicCopy(page)
  })

  test('Справка после обычного срока • граница сезона и только годы с данными', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 })
    await start(page, 'Яблоня')
    const forecast = await result(page)
    await goMonth(page, 9)
    await date(page, '09-13').click()
    const card = details(page)
    await card.getByRole('button', { name: /О сроках наблюдения/ }).click()
    const week = forecast.weeks.find((w) => w.start === '2027-09-13')!
    const comparison = card.locator('.local-timing')
    await expect(comparison).toContainText('13–18 сентября')
    await expect(comparison).toContainText('позже обычного срока')
    await expect(comparison).toContainText(`в ${week.hits} из ${week.valid} прошлых сезонов с данными`)
    await expect(card.locator('.observation-months [data-observe]')).toHaveText(['Май', 'Июн'])
  })

  for (const width of [360, 1440]) {
    test('Один доступ к срокам, отдельные подсказки для недели и дня · ' + width, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 })
      const log = observe(page)
      const day = (md: string) => page.locator(`[data-date="2027-${md}"]`)
      const panel = page.locator(width < 960 ? 'dialog[open]' : 'aside')
      const help = panel.getByRole('button', { name: /О сроках наблюдения · Фитофтороз/i })
      const close = async () => {
        if (width < 960) await page.keyboard.press('Escape')
      }
      await start(page)
      await goMonth(page, 7)
      await day('07-22').click()
      await expect(help).toHaveCount(1)
      await close()
      await result(page)
      const key = page.locator('.weather-key')
      await expect(key).toBeVisible()
      await day('07-05').click()
      const hint = panel.locator('.inspection-hint')
      await expect(hint.getByRole('heading', { level: 3 })).toHaveText('Осмотр каждый день')
      await expect(hint).toContainText('Начните обход с этой культуры')
      await expect(hint.locator('b')).toHaveText('каждый день')
      await expect(hint.locator('.lucide-shield')).toHaveAttribute('aria-hidden', 'true')
      await expect(hint).toContainText('По календарю — цветение')
      await expect(details(page)).toContainText('вне обычных сроков наблюдения')
      await close()
      await day('07-22').click()
      await expect(help).toHaveCount(1)
      await expect(panel.locator('.reference-observation')).toContainText('Фитофтороз')
      await expect(details(page)).not.toContainText('вне обычных сроков наблюдения')
      await expect(hint.getByRole('heading', { level: 3 })).toHaveText('Осмотр каждые 3–5 дней')
      await expect(hint.locator('b')).toHaveText('каждые 3–5 дней')
      await expect(hint.locator('.lucide-target')).toBeVisible()
      await help.press('Enter')
      await expect(panel.locator('.material-copy')).toHaveCount(1)
      await close()
      if (width < 960) await button(page, 'Метки').click()
      await page.getByRole('checkbox', { name: 'Стадии роста' }).uncheck()
      await day('07-05').click()
      await expect(hint).not.toContainText('цветение')
      await close()
      await goMonth(page, 6)
      await day('06-14').click()
      await expect(hint).toContainText('при обычном обходе')
      await expect(hint.locator('.lucide-search')).toBeVisible()
      await expect(hint).not.toContainText(/обработ|препарат/)
      await close()
      await day('06-02').click()
      await expect(details(page)).toContainText('Сигналов не было')
      await expect(hint).toContainText('Ухаживайте как обычно')
      await expect(hint).toContainText('условия могут измениться')
      await expect(hint.locator('.lucide-smile')).toBeVisible()
      await expect(hint).not.toContainText('По календарю')
      await close()
      await goMonth(page, 5)
      for (const md of ['05-24', '05-25']) {
        await day(md).click()
        await expect(details(page)).toBeVisible()
        await expect(hint).toHaveCount(0)
        await close()
      }
      expect(log.forPath('forecast')).toHaveLength(1)
    })
  }

  test('История • отказ источника, повтор и защита от подмены демо', async ({ page }) => {
    const log = observe(page)
    await start(page)
    let n = 0
    await page.route('**/api/v1/forecast', async (r) => {
      if (++n === 1) return r.fulfill({ status: 503, json: { error: { code: 'SOURCE_UNAVAILABLE' } } })
      const reply = await r.fetch()
      return r.fulfill({
        response: reply,
        json: { ...(await reply.json()), model_version: 'fixture-v1', mode: 'demo' },
      })
    })
    for (const action of [calculate(page), button(page, 'Повторить')]) {
      const response = page.waitForResponse((r) => new URL(r.url()).pathname === api + 'forecast')
      await action.click()
      await response
      await expect(page.getByRole('alert')).toContainText('недоступен')
      await checkPublicCopy(page)
      await expect(details(page)).toHaveCount(0)
      await expect(button(page, 'Повторить')).toBeEnabled()
    }
    expect(log.bodies('forecast')[0].request_id).toBe(log.bodies('forecast')[1].request_id)
    expect(log.events()).not.toContain('forecast_view')
  })
  for (const width of [360, 1280]) {
    test('Недавние • возврат к расчёту, меткам и дню без новых показов, ' + width, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 })
      const log = observe(page)
      await start(page)
      const recent = button(page, 'Недавние календари')
      await expect(recent).toHaveCount(0)
      const f = await result(page)
      await goMonth(page, 7)
      const day = page.locator('[data-date="2027-07-12"]')
      await day.click()
      if (width < 960) {
        await page.keyboard.press('Escape')
        await button(page, 'Метки').click()
      }
      const marker = page.getByRole('checkbox', { name: 'Стадии роста' })
      await marker.uncheck()
      await button(page, 'Изменить').click()
      await choose(page, 'crop', 'Перец')
      await choose(page, 'place', 'Казань')
      await submit(page).click()
      await expect(page.locator('.pair')).toContainText('Перец')
      await expect(page.locator('.jump-list')).toHaveCount(0)
      await goMonth(page, 9)
      await button(page, 'Мне нужен расчёт для этой культуры').click()
      await recent.press('Enter')
      const dialog = page.getByRole('dialog')
      await expect(dialog).toContainText('Истра · 12 июля')
      await page.keyboard.press('Escape')
      await expect(recent).toBeFocused()
      await recent.click()
      await dialog.getByRole('button', { name: /Картофель/ }).click()
      await expect(day).toHaveAttribute('aria-pressed', 'true')
      await expect(page.locator('.pair')).toContainText('Истра')
      await expect(page.locator('.jump-list')).toBeVisible()
      if (width < 960) await button(page, 'Метки').click()
      await expect(marker).not.toBeChecked()
      await expect(page.locator('.planner')).toHaveAttribute('data-restored', 'true')
      expect(log.forPath('forecast/' + f.forecast_id)).toHaveLength(1)
      await page.goBack()
      await expect(page.locator('.pair')).toContainText('Казань')
      await expectMonth(page, 9)
      await expect(page.locator('.reference-offer')).toContainText('Спасибо')
      await page.goForward()
      await expect(day).toHaveAttribute('aria-pressed', 'true')
      await expect(page.locator('.jump-list')).toBeVisible()
      await page.reload()
      await expect(day).toHaveAttribute('aria-pressed', 'true')
      await expect(page.locator('.jump-list')).toBeVisible()
      await recent.click()
      await expect(dialog.locator('.recent-choice')).toHaveCount(1)
      await expect(dialog).toContainText('Казань · 1 сентября')
      expect(log.forPath('forecast')).toHaveLength(1)
      const count = (name: string) =>
        new Set(
          log
            .bodies('events')
            .filter((e) => e.name === name)
            .map((e) => e.event_id),
        ).size
      for (const name of ['forecast_view', 'forecast_click', 'week_open', 'forecast_request_interest'])
        expect(count(name), name).toBe(1)
      for (const name of ['calendar_view', 'calendar_click', 'location_change', 'crop_change'])
        expect(count(name), name).toBe(2)
      await simpleCopy(page)
    })
  }

  test('Недавние • отмена и ошибка восстановления не меняют открытый участок', async ({ page }) => {
    const log = observe(page)
    await start(page)
    const f = await result(page)
    await change(page, 'place', 'Казань')
    const recent = button(page, 'Недавние календари')
    const saved = page.getByRole('dialog').getByRole('button', { name: /Истра/ })
    const path = '**' + api + 'forecast/' + f.forecast_id
    let finish!: () => void
    const hold = new Promise<void>((ok) => {
      finish = ok
    })
    await page.route(
      path,
      async (r) => {
        await hold
        await r.fulfill({ json: f })
      },
      { times: 1 },
    )
    await recent.click()
    const sent = page.waitForRequest(path)
    await saved.click()
    await sent
    await page.keyboard.press('Escape')
    await expect(recent).toBeFocused()
    finish()
    await expect(page.locator('.pair')).toContainText('Казань')
    await page.route(path, (r) => r.abort(), { times: 1 })
    await recent.click()
    await saved.click()
    await expect(page.getByRole('alert')).toContainText('Проверьте соединение')
    await expect(page.locator('.pair')).toContainText('Казань')
    await button(page, 'Повторить').click()
    await expect(page.locator('.pair')).toContainText('Истра')
    await expect(page.locator('.jump-list')).toBeVisible()
    expect(log.forPath('forecast')).toHaveLength(1)
  })
  test('Недавние • новый визит исключает старые результаты и сохранённый ответ', async ({
    page,
    context,
  }) => {
    const log = observe(page)
    await start(page)
    const f = await result(page)
    await button(page, 'Пока нет').click()
    await expect(page.locator('.interest')).toContainText('Ответ сохранён')
    await change(page, 'crop', 'Яблоня')
    await button(page, 'Недавние календари').click()
    await context.clearCookies()
    await page.request.get(api + 'crops')
    await button(page, /Картофель/).click()
    await expect(page.locator('.expiry')).toContainText('Культура и место сохранены')
    await expect(page.locator('.pair')).toContainText('Яблоня')
    await expect(button(page, 'Недавние календари')).toHaveCount(0)
    await expect(page.locator('.jump-list')).toHaveCount(0)
    expect(log.forPath('forecast/' + f.forecast_id)).toHaveLength(0)
    await result(page)
    await expect(button(page, 'Пока нет')).toBeVisible()
  })
  test('Клавиатура • фокус на границах года, переходы по месяцам и их последним дням', async ({ page }) => {
    const log = observe(page)
    await start(page)
    const previous = button(page, 'Назад')
    const next = button(page, 'Вперёд')
    await goMonth(page, 2)
    await previous.press('Enter')
    await expect(previous).toBeFocused()
    await expect(previous).toBeDisabled()
    await previous.press('Enter')
    await expectMonth(page, 1)
    const day = (md: string) => page.locator('[data-date="2027-' + md + '"]')
    await day('01-01').focus()
    for (const [key, md] of [
      ['PageUp', '01-01'],
      ['End', '01-31'],
      ['PageDown', '02-28'],
      ['Home', '02-01'],
      ['PageUp', '01-01'],
    ]) {
      await page.keyboard.press(key)
      await expect(day(md)).toBeFocused()
      await expect(day(md)).toHaveAttribute('aria-pressed', 'true')
    }
    await goMonth(page, 11)
    await next.press('Enter')
    await expect(next).toBeFocused()
    await expect(next).toBeDisabled()
    await next.press('Enter')
    await expectMonth(page, 12)
    await day('12-31').press('PageDown')
    await expect(day('12-31')).toBeFocused()
    expect(log.forPath('forecast')).toHaveLength(0)
    expect(log.events()).not.toContain('week_open')
  })
  test('Клавиатура • из даты сразу к неделе и обратно, без лишних открытий', async ({
    page,
    browserName,
  }) => {
    const log = observe(page)
    await page.setViewportSize({ width: 1024, height: 650 })
    await start(page, 'Яблоня')
    await result(page)
    await goMonth(page, 7)
    const day = page.locator('[data-date="2027-07-12"]')
    await day.press('Enter')
    const heading = details(page).locator('.period-title')
    await expect(heading).toBeFocused()
    await expect(heading).toBeInViewport({ ratio: 1 })
    // WebKit on macOS uses Option+Tab for the full keyboard traversal.
    await page.keyboard.press(browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab')
    await expect(button(page, 'Предыдущая неделя')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(day).toBeFocused()
    await expect(day).toBeInViewport({ ratio: 1 })
    const band = page.locator('[data-week="2027-07-19"]')
    await band.focus()
    // The full focus ring fits inside the button, leaving the date markers clear.
    const outside = await band.evaluate((el) => {
      const style = getComputedStyle(el)
      return parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth)
    })
    expect(outside).toBeLessThanOrEqual(0)
    await band.press('Space')
    await expect(heading).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-date="2027-07-19"]')).toBeFocused()
    await expect.poll(() => log.events().filter((name) => name === 'week_open').length).toBe(2)
    expect(log.forPath('forecast')).toHaveLength(1)
  })
  test('Недавние • сравнение районов удерживает дату и после расчёта', async ({ page }) => {
    const log = observe(page)
    await start(page)
    await result(page)
    await goMonth(page, 7)
    const day = page.locator('[data-date="2027-07-12"]')
    await day.click()
    await change(page, 'place', 'Коломна')
    for (const town of ['Истра', 'Коломна']) {
      await button(page, 'Недавние календари').click()
      const option = page.locator('.recent-choice').filter({ hasText: town })
      await expect(option.locator('.recent-forecast')).toHaveCount(town === 'Истра' ? 1 : 0)
      await option.click()
      await expect(page.locator('#current-place')).toContainText(town)
      await expect(day).toBeFocused()
      await expect(day).toBeInViewport({ ratio: 1 })
    }
    await result(page)
    await expect(day).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.next')).toBeVisible()
    expect(log.forPath('forecast')).toHaveLength(2)
  })
  test('Недавние • последняя строка длинного списка, сообщение об ошибке и повтор в пределах окна', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 640 })
    await start(page)
    const f = await result(page)
    for (const crop of ['Томат', 'Лук', 'Огурец', 'Яблоня', 'Слива', 'Кабачок', 'Тыква', 'Перец']) {
      await button(page, 'Изменить').click()
      await choose(page, 'crop', crop)
      await submit(page).click()
      await expect(page.locator('.pair h1')).toContainText(crop)
    }
    await page.route('**' + api + 'forecast/' + f.forecast_id, (r) => r.fulfill({ status: 503, json: {} }), {
      times: 1,
    })
    await button(page, 'Недавние календари').click()
    await page.locator('.recent-choice').last().click()
    const retry = button(page, 'Повторить')
    await expect(retry).toBeFocused()
    await expect(retry).toBeInViewport({ ratio: 1 })
    await expect(page.getByRole('alert')).toBeInViewport({ ratio: 1 })
    await expect(button(page, 'Закрыть')).toBeInViewport({ ratio: 1 })
    await retry.press('Enter')
    await expect(page.locator('.month-site')).toHaveText('Картофель · Истра')
    await expect(page.locator('.day[aria-pressed="true"]')).toBeInViewport({ ratio: 1 })
  })
  test('Наблюдения • рисунок и движение зависят от записи, даты остаются текстом', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await start(page, 'Яблоня')
    await goMonth(page, 6)
    await date(page, '06-12').click()
    const card = page.locator('dialog .reference-observation')
    await expect(card.locator('.watch-type')).toHaveText(['Болезнь', 'Вредитель'])
    await expect(card.locator('.watch-period')).toHaveText(['15 мая – 20 июня', '10 июня – 15 июля'])
    await expect(card.locator('.watch-art[aria-hidden="true"]')).toHaveCount(2)
    const wing = card.locator('[data-shape="moth"] .watch-wing').first()
    await expect(wing).toHaveCSS('animation-name', 'none')
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await expect(wing).toHaveCSS('animation-name', 'watch-flutter')
    await expect(card.locator('.watch-lens')).toHaveCSS('animation-name', 'watch-scan')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(wing).toHaveCSS('animation-name', 'none')
    await page.keyboard.press('Escape')
    await expect(date(page, '06-12')).toBeFocused()
  })

  test('Срок наблюдения • точные даты переходят через месяц, приближённые остаются на шкале', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const log = observe(page)
    await start(page, 'Томат')
    await goMonth(page, 7)
    await date(page, '07-22').press('Enter')
    const notes = page.locator('dialog .reference-observation .period-list > li')
    const rot = notes.first()
    const blight = notes.last()
    await rot.locator('.disclosure').press('Enter')
    await expect(rot.locator('.observation-months')).toBeVisible()
    await expect(rot.locator('.watch-calendar')).toHaveCount(0)
    await rot.locator('.disclosure').press('Enter')
    const trigger = blight.locator('.disclosure')
    await trigger.press('Enter')
    const calendar = blight.locator('.watch-calendar')
    await expect(calendar).toBeVisible()
    await expect(calendar).toHaveAttribute('aria-hidden', 'true')
    await expect(blight.locator('.observation-months')).toBeHidden()
    const pages = calendar.locator('.watch-page')
    await expect(calendar.locator('.watch-month')).toHaveText(['Июль', 'Август'])
    await expect(pages.first().locator('[data-in-range]')).toHaveText(
      Array.from({ length: 12 }, (_, i) => String(i + 20)),
    )
    await expect(pages.last().locator('[data-in-range]')).toHaveText(
      Array.from({ length: 15 }, (_, i) => String(i + 1)),
    )
    // 1 августа 2027 — воскресенье. Пустые ячейки перед ним не входят в период.
    await expect(pages.last().locator('.watch-week').nth(1).locator('span')).toHaveText([
      '', '', '', '', '', '', '1',
    ])
    await expect(pages.first()).toHaveCSS('animation-name', 'none')
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await expect(pages.first()).toHaveCSS('animation-name', 'unfold-calendar')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 320, height: 568 })
    await expect(calendar).toBeHidden()
    await expect(blight.locator('.observation-months')).toBeVisible()
    await expect(trigger).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(date(page, '07-22')).toBeFocused()
    expect(log.forPath('forecast')).toHaveLength(0)
  })

  test('За чем следить • два вида проблем со своей справкой в одном дне', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 480 })
    await page.goto('/')
    await choose(page, 'crop', 'Томат')
    await choose(page, 'place', 'Истра')
    await submit(page).click()
    await goMonth(page, 7)
    const plan = page.locator('.reference-observation')
    await expect(plan.locator('.watch-type')).toHaveText(['Нарушение развития', 'Болезнь'])
    await date(page, '07-22').click()
    const items = page.locator('dialog .reference-observation .period-list > li')
    await expect(items.locator('.watch-heading strong')).toHaveText(['Вершинная гниль', 'Фитофтороз'])
    await expect(items.locator('.period-jump')).toHaveCount(0)
    const rot = items.first()
    const blight = items.last()
    await blight.getByRole('button', { name: /О сроках наблюдения · Фитофтороз/ }).click()
    await expect(blight.locator('.material-copy')).toContainText('20 июля – 15 августа')
    await expect(blight.locator('.material-copy')).not.toContainText('Фитофтороз')
    await expect(blight.locator('.observation-months')).toBeVisible()
    const head = await page.locator('dialog .modal-head').boundingBox()
    await expect.poll(async () => (await blight.locator('.watch-heading strong').boundingBox())!.y)
      .toBeGreaterThanOrEqual(head!.y + head!.height)
    await expect(blight.locator('.material-copy p').first()).toBeInViewport({ ratio: 1 })
    await expect(rot.locator('.material-copy')).toHaveCount(0)
    await expect(rot.locator('.watch-heading')).toContainText('нехватка кальция')
  })

  test('Стадии роста • при возврате клавиатурой заголовок не закрывает фокус', async ({ page, browserName }) => {
    await page.setViewportSize({ width: 360, height: 460 })
    await page.goto('/')
    await choose(page, 'crop', 'Яблоня')
    await choose(page, 'place', 'Истра')
    await submit(page).click()
    await goMonth(page, 5)
    await date(page, '05-05').press('Enter')
    const sheet = page.locator('dialog.sheet')
    const toggle = sheet.locator('.phase-header button')
    await toggle.press('Enter')
    const tab = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab'
    const rows = sheet.locator('.phase-sequence button')
    await expect(rows).toHaveCount(5)
    for (let i = 0; i < 5; i++) await page.keyboard.press(tab)
    await expect(rows.last()).toBeFocused()
    for (let i = 4; i >= 0; i--) {
      await page.keyboard.press('Shift+' + tab)
      const target = i ? rows.nth(i - 1) : toggle
      await expect(target).toBeFocused()
      await expect.poll(() => target.evaluate((button) => {
        const head = button.closest('dialog')!.querySelector('.modal-head')!
        return button.getBoundingClientRect().top >= head.getBoundingClientRect().bottom
      })).toBe(true)
    }
  })

  for (const width of [360, 1280]) {
    test('Стадии роста • из дня в июнь, из плана месяца в сентябрь · ' + width, async ({ page }) => {
      const log = observe(page)
      await page.setViewportSize({ width, height: width === 360 ? 640 : 800 })
      await start(page)
      await goMonth(page, 7)
      await date(page, '07-05').press('Enter')
      const panel = page.locator(width < 960 ? 'dialog.sheet' : 'aside').locator('.reference-development')
      await expect(panel).toContainText('Цветение')
      await expect(panel.locator('.phase-art')).toBeVisible()
      await panel.getByRole('button', { name: /Все стадии/ }).press('Enter')
      const stages = panel.locator('.phase-sequence').getByRole('button')
      await expect(stages).toHaveCount(3)
      await expect(stages.nth(0)).toHaveAccessibleName(/Рост зелени и завязей.*июнь/)
      await expect(stages.nth(1)).toHaveAccessibleName(/Цветение.*июль/)
      await expect(stages.nth(2)).toHaveAccessibleName(/Подготовка к зиме.*сентябрь.*октябрь/)
      await stages.first().press('Enter')
      await expect(page.getByRole('dialog')).toHaveCount(0)
      const selected = page.locator('.day[aria-pressed=true]')
      await expect(selected).toHaveAttribute('data-date', '2027-06-01')
      await expect(selected).toBeFocused()
      await expect(selected).toBeInViewport({ ratio: 1 })

      const plan = page.locator('.reference-development')
      const expand = plan.getByRole('button', { name: /Все стадии/ })
      await expand.click()
      await expect(plan.getByRole('button', { name: /Свернуть/ })).toHaveAttribute('aria-expanded', 'true')
      await plan.getByRole('button', { name: /Свернуть/ }).click()
      await expect(expand).toHaveAttribute('aria-expanded', 'false')
      await expect(plan.locator('.phase-sequence')).toBeHidden()
      await expect(selected).toHaveAttribute('data-date', '2027-06-01')
      await expand.click()
      await plan.getByRole('button', { name: /Подготовка к зиме/ }).click()
      await expect(selected).toHaveAttribute('data-date', '2027-09-01')
      await expect(selected).toBeFocused()
      await expect(selected).toBeInViewport({ ratio: 1 })
      expect(log.forPath('forecast')).toHaveLength(0)
      expect(log.events()).not.toContain('week_open')
    })

    test(
      'План работ • календарь выше вопроса, переход из пустого месяца и дня · ' + width,
      async ({ page }) => {
        const log = observe(page)
        await page.setViewportSize({ width, height: width === 360 ? 640 : 800 })
        await page.goto('/')
        await choose(page, 'crop', 'Перец')
        await choose(page, 'place', 'Истра')
        await submit(page).click()
        const plan = page.locator('.reference').first()
        const day = (md: string) => page.locator('[data-date="2027-' + md + '"]')
        await expect(day('02-01')).toBeInViewport({ ratio: 1 })
        const box = (await plan.boundingBox())!
        expect((await page.locator('.reference-offer').boundingBox())!.y).toBeGreaterThan(box.y + box.height)
        expect((await page.locator('.interest').boundingBox())!.y).toBeGreaterThan(box.y + box.height)
        await goMonth(page, 1)
        const next = plan.locator('.work-link')
        await expect(next).toContainText('Посев на рассаду')
        await expect(next).toContainText('20 февраля – 10 марта')
        await expect(page.locator('.grid-card')).not.toContainText('Выберите дату, чтобы увидеть подробности')
        await day('01-03').press('Enter')
        const current = page.locator(width < 960 ? 'dialog .work-link' : 'aside .work-link')
        await current.click()
        await expect(day('02-20')).toBeFocused()
        await expect(day('02-20')).toBeInViewport({ ratio: 1 })
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await goMonth(page, 12)
        await expect(next).toContainText('Ранее в этом году')
        await next.click()
        await expect(page.locator('.day[aria-pressed=true] .date-markers')).toBeVisible()
        await goMonth(page, 8)
        await expect(plan.locator('.reference-harvest')).toContainText('конец июля – начало сентября')
        await plan.locator('.reference-harvest .period-jump').click()
        await expect(day('08-01')).toBeFocused()
        await goMonth(page, 2)
        if (width < 960) await button(page, 'Метки').click()
        await page.getByRole('checkbox', { name: 'Посев и посадка' }).uncheck()
        await page.getByRole('checkbox', { name: 'Сбор урожая' }).uncheck()
        await button(page, 'Показать метки этого месяца').click()
        await expect(page.getByRole('checkbox', { name: 'Посев и посадка' })).toBeChecked()
        await expect(page.getByRole('checkbox', { name: 'Сбор урожая' })).not.toBeChecked()
        await expect(day('02-20').locator('.planting')).toBeVisible()
        await plan.locator('.period-jump').first().press('Enter')
        await expect(day('02-20')).toBeFocused()
        expect(log.forPath('forecast')).toHaveLength(0)
        expect(log.events()).not.toContain('week_open')
        expect(log.events()).not.toContain('interest_click')
      },
    )
  }
  const lifetime = Number(process.env.DACHA_TTL_MINUTES)
  if (lifetime === 1 || lifetime === 30) {
    test('Недавние • реальный срок двух вкладок с разной активностью', async ({ browser, baseURL }) => {
      const ttl = lifetime * 60_000
      test.setTimeout(ttl + 110_000)
      // Independent cookies, server-side time. Neither page polls for activity.
      const pages = await Promise.all(
        [0, 1].map(() =>
          browser.newPage({ baseURL, viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' }),
        ),
      )
      try {
        const logs = await Promise.all(
          pages.map(async (p) => {
            await p.route(/^https:/, (r) => r.abort())
            const log = observe(p)
            await start(p)
            await result(p)
            await button(p, 'Пока нет').click()
            await expect(p.locator('.interest')).toContainText('Ответ сохранён')
            await change(p, 'crop', 'Яблоня')
            await goMonth(p, 8)
            await expect(button(p, 'Недавние календари')).toBeVisible()
            return log
          }),
        )
        const [idle, active] = pages
        const at = Date.now()
        const waitUntil = (offset: number) =>
          new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, at + offset - Date.now())))
        console.log('Два визита с сохранённым расчётом. Ждём по часам сервера.')
        await waitUntil(ttl * 0.6)
        await goMonth(active, 9)
        await waitUntil(ttl + (lifetime === 1 ? 6000 : 60_000))
        console.log(
          Math.round((Date.now() - at) / 1000),
          'с. Проверка календарей по истечении времени бездействия.',
        )
        await Promise.all(pages.map((p) => p.reload()))
        await expect(idle.locator('.expiry')).toBeVisible()
        await expect(button(idle, 'Недавние календари')).toHaveCount(0)
        await expect(idle.locator('.interest,.jump-list')).toHaveCount(0)
        await expect(active.locator('.expiry')).toHaveCount(0)
        await expectMonth(active, 9)
        await button(active, 'Недавние календари').click()
        await active.locator('.recent-choice').click()
        await expect(active.locator('.interest')).toContainText('Пока нет')
        await expect(active.locator('.jump-list')).toBeVisible()
        for (const log of logs) {
          expect(log.forPath('forecast')).toHaveLength(1)
          expect(log.forPath('interest')).toHaveLength(1)
        }
      } finally {
        await Promise.all(pages.map((p) => p.close()))
      }
    })
  }
  for (const width of [390, 1280]) {
    test(
      'Восстановление • временный отказ чтения оставляет календарь и дату, повтор без пересчёта · ' + width,
      async ({ page }) => {
        const log = observe(page)
        await page.setViewportSize({ width, height: 844 })
        await start(page)
        const f = await result(page)
        const path = api + 'forecast/' + f.forecast_id
        await page.route('**' + path, (r) => r.fulfill({ status: 503, json: {} }), { times: 2 })
        await page.reload()
        const retry = button(page, 'Загрузить ещё раз')
        await expect(retry).toBeVisible()
        await expect(page.locator('.get-risk')).toContainText('Календарём можно пользоваться')
        await expect(page.locator('.interest,.jump-list,.inspection,.band')).toHaveCount(0)
        await goMonth(page, 8)
        if (width < 960) await button(page, 'Метки').click()
        const layer = page.getByRole('checkbox', { name: 'Стадии роста' })
        await layer.uncheck()
        await page.reload()
        await expectMonth(page, 8)
        await retry.press('Enter')
        await expect(page.locator('.jump-list')).toBeVisible()
        if (width < 960) await button(page, 'Метки').click()
        await expect(layer).not.toBeChecked()
        await expect(page.locator('[data-date="2027-08-01"]')).toHaveAttribute('aria-pressed', 'true')
        expect(log.forPath('forecast/' + f.forecast_id)).toHaveLength(3)
        expect(log.forPath('forecast')).toHaveLength(1)
        for (const name of ['calendar_view', 'forecast_click', 'forecast_view'])
          expect(
            log.events().filter((n) => n === name),
            name,
          ).toHaveLength(1)
        expect(log.events()).not.toContain('week_open')
      },
    )
  }
  test('Восстановление • подмена ID результата при той же паре не попадает в календарь', async ({ page }) => {
    const log = observe(page)
    await start(page)
    const f = await result(page)
    const path = api + 'forecast/' + f.forecast_id
    await page.route('**' + path, (r) =>
      r.fulfill({ json: { ...f, forecast_id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' } }),
    )
    await page.reload()
    await expect(calculate(page)).toBeEnabled()
    await expect(page.locator('.get-risk')).toContainText('Прежний расчёт недоступен')
    await expect(page.locator('.interest,.jump-list,.inspection,.band')).toHaveCount(0)
    expect(log.forPath('forecast')).toHaveLength(1)
    await result(page)
    expect(log.forPath('forecast')).toHaveLength(2)
  })
  test('Восстановление • запоздалый результат не заменяет календарь другой культуры', async ({ page }) => {
    const log = observe(page)
    await start(page)
    const f = await result(page)
    const path = '**' + api + 'forecast/' + f.forecast_id
    await page.route(path, (r) => r.abort(), { times: 1 })
    await page.reload()
    await expect(button(page, 'Загрузить ещё раз')).toBeVisible()
    let release!: () => void
    const hold = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.route(path, async (r) => {
      await hold
      await r.fulfill({ json: f })
    })
    const sent = page.waitForRequest(path)
    await button(page, 'Загрузить ещё раз').click()
    await sent
    await expect(button(page, 'Новый расчёт')).toBeDisabled()
    try {
      await change(page, 'crop', 'Яблоня')
    } finally {
      release()
    }
    await expect(page.locator('.pair h1')).toHaveText('Яблоня')
    await expect(calculate(page)).toBeEnabled()
    await expect(page.locator('.interest,.jump-list,.band')).toHaveCount(0)
    expect(log.forPath('forecast')).toHaveLength(1)
    await page.reload()
    await expect(page.locator('.pair h1')).toHaveText('Яблоня')
    await expect(page.locator('.interest,.jump-list,.band')).toHaveCount(0)
  })
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [667, 375],
    [1280, 800],
  ]) {
    test('Выбор месяца • обзор года, фильтры, клавиатура и возврат · ' + width, async ({ page }) => {
      const log = observe(page)
      await page.setViewportSize({ width, height })
      await page.goto('/')
      await choose(page, 'crop', 'Перец')
      await choose(page, 'place', 'Истра')
      await submit(page).click()
      const trigger = button(page, /Выбрать месяц/)
      await trigger.press('Enter')
      const dialog = page.getByRole('dialog', { name: 'Выберите месяц' })
      const tile = (n: number) => dialog.locator('[data-month="' + n + '"]')
      await expect(dialog.locator('[data-month]')).toHaveCount(12)
      await expect(dialog.locator('.month-stamp[aria-hidden="true"]')).toHaveCount(12)
      await expect(dialog.locator('.month-stamp:visible')).toHaveCount(height <= 620 ? 0 : 12)
      await expect(tile(2)).toBeFocused()
      await expect(tile(2)).toHaveAttribute('aria-pressed', 'true')
      await expect(tile(2)).toHaveAccessibleDescription(/Посев и посадка/)
      await expect(tile(1).locator('i')).toHaveCount(0)
      await expect(tile(2).locator('.planting')).toHaveCount(1)
      await expect(dialog.locator('small')).toHaveCount(0)
      await expect(dialog.locator('.month-tiles')).toBeVisible()
      expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
      await page.keyboard.press('End')
      await expect(tile(12)).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(trigger).toBeFocused()
      await expectMonth(page, 2)
      await trigger.click()
      await page.keyboard.press('ArrowDown')
      const down = height === 375 ? 6 : 5
      await expect(tile(down)).toBeFocused()
      await page.keyboard.press('Enter')
      await expectMonth(page, down)
      await expect(trigger).toBeFocused()
      if (width < 960) await button(page, 'Метки').click()
      await page.getByRole('checkbox', { name: 'Посев и посадка' }).uncheck()
      await trigger.click()
      await expect(tile(2).locator('i')).toHaveCount(0)
      await expect(tile(8).locator('.harvest')).toHaveCount(1)
      await page.keyboard.press('Escape')
      await goMonth(page, 1)
      await expect(page.locator('[data-date="2027-01-01"]')).toHaveAttribute('aria-pressed', 'true')
      await simpleCopy(page)
      expect(log.forPath('forecast')).toHaveLength(0)
      expect(log.events()).not.toContain('week_open')
    })
  }
  test('Выбор месяца • сигналы после расчёта учитывают границы и выключение слоя', async ({ page }) => {
    const log = observe(page)
    await start(page)
    await result(page)
    const trigger = button(page, /Выбрать месяц/)
    await trigger.click()
    const tile = (n: number) => page.locator('.month-tiles [data-month="' + n + '"]')
    await expect(tile(4)).toContainText('Вне расчёта')
    await expect(tile(7)).toContainText('Есть сигнал')
    await expect(tile(7)).toHaveAccessibleName('Июль Есть сигнал')
    await expect(tile(10)).toContainText('Вне расчёта')
    await tile(7).click()
    await page.getByRole('checkbox', { name: 'Полосы риска' }).uncheck()
    await trigger.click()
    await expect(page.locator('.month-tiles small')).toHaveCount(0)
    await expect(page.locator('.month-guide')).toContainText('Посадка')
    await page.keyboard.press('Escape')
    await expectMonth(page, 7)
    expect(log.forPath('forecast')).toHaveLength(1)
    expect(log.events()).not.toContain('week_open')
  })
  for (const width of [320, 390, 1440]) {
    test('Подсветка работ за год сохраняет дату, метки и сигналы · ' + width, async ({ page }) => {
      const log = observe(page)
      await page.setViewportSize({ width, height: width === 320 ? 568 : 844 })
      await start(page)
      await result(page)
      const chosen = page.locator('.day[aria-pressed=true]')
      const date = await chosen.getAttribute('data-date')
      const trigger = button(page, /Выбрать месяц/)
      await trigger.press('Enter')
      const match = page.locator('.month-tiles [data-match]')
      const selected = page.locator('.month-tiles [aria-pressed=true]')
      const harvest = page.locator('.month-guide button.harvest')
      const weather = page.locator('.month-tiles small')
      const statuses = await weather.allTextContents()
      const expected = await page.locator('.month-tiles button:has(i.harvest) .sr').allTextContents()
      expect(expected.length).toBeGreaterThan(1)
      await expect(selected).toBeFocused()
      await expect(selected.locator('.selected-month')).toHaveCount(1)
      const active = await selected.getAttribute('data-month')
      await harvest.press('Space')
      await expect(harvest).toHaveAttribute('aria-pressed', 'true')
      await expect(match.locator('.sr')).toHaveText(expected)
      await expect(match.locator('i.harvest[data-lit]')).toHaveCount(expected.length)
      const spans = await match.locator('.month-range').evaluateAll((scales) =>
        scales.map((scale) => scale.getAttribute('data-span')),
      )
      expect(spans).toEqual(['15–31', '20–31', '1–15'])
      await expect(match.first()).toHaveAccessibleDescription(/Ранний · 15–31 июля/)
      await expect(match.last()).toHaveAccessibleDescription(/Основной · 1–15 сентября/)
      await expect(page.locator('.month-guide [role=status]')).toContainText(expected.join(', '))
      await expect(selected).toHaveAttribute('data-month', active!)
      await expect(weather).toHaveText(statuses)
      await harvest.click()
      await expect(match).toHaveCount(0)
      await expect(page.locator('.month-tiles .month-range')).toHaveCount(0)
      await page.locator('.month-guide button.development').click()
      await expect(match.first()).toBeVisible()
      await expect(match.locator('.month-range')).toHaveCount(0)
      await page.locator('.month-guide button.planting').click()
      await expect(match.first().locator('[data-lit]')).toHaveClass('planting')
      await page.keyboard.press('Escape')
      await expect(trigger).toBeFocused()
      await expect(chosen).toHaveAttribute('data-date', date!)
      await trigger.click()
      await expect(selected).toBeFocused()
      await expect(match).toHaveCount(0)
      await expect(weather).toHaveText(statuses)
      await page.keyboard.press('Escape')
      expect(log.forPath('forecast')).toHaveLength(1)
      expect(log.events()).not.toContain('week_open')
    })
  }

  test('Выбор месяца • в мае два окна с перерывом, в июне перекрытие сроков', async ({
    page,
    browserName,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await start(page, 'Яблоня')
    await button(page, /Выбрать месяц/).click()
    const tiles = page.locator('.month-tiles button')
    const sizes = () => tiles.evaluateAll((buttons) => buttons.map((b) => b.getBoundingClientRect().height))
    const before = await sizes()
    await page.locator('.month-guide button.observation').click()
    const may = tiles.nth(4)
    const june = tiles.nth(5)
    await expect(may).toHaveAccessibleDescription(/Цветоед.*1–10 мая.*Парша.*15–31 мая/)
    await expect(june).toHaveAccessibleDescription(/Парша.*1–20 июня.*Плодожорка.*10–30 июня/)
    const bars = (index: number) => tiles.nth(index).locator('.month-range > span > span')
    await expect(bars(4)).toHaveCount(2)
    await expect(bars(5)).toHaveCount(2)
    await expect(bars(4).first()).toHaveCSS('animation-name', 'draw-period')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(bars(4).first()).toHaveCSS('animation-name', 'none')
    const positions = (index: number) =>
      bars(index).evaluateAll((elements) => elements.map((el) => el.getBoundingClientRect().toJSON()))
    const [first, second] = await positions(4)
    expect(first.right).toBeLessThan(second.left)
    const [upper, lower] = await positions(5)
    expect(upper.right).toBeGreaterThan(lower.left)
    expect(upper.bottom).toBeLessThan(lower.top)
    const after = await sizes()
    expect(after).toHaveLength(before.length)
    after.forEach((height, index) => expect(height).toBeCloseTo(before[index], 2))
    if (browserName === 'chromium') {
      await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' })
      await expect(bars(4).first()).toBeVisible()
      await expect(bars(5).last()).toBeVisible()
      const scale = tiles.nth(3).locator('.month-range')
      await expect(scale).toBeVisible()
      expect(await scale.evaluate((el) => getComputedStyle(el, '::before').content)).toContain('25–30')
    }
  })

  test('Быстрый переход по году сохраняет фокус и положение выбранного месяца', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await start(page)
    const rail = page.locator('.year-rail')
    const months = rail.getByRole('button')
    await months.nth(6).click()
    await months.nth(6).press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await expect(months.nth(8)).toBeFocused()
    await expect(months.nth(8)).toHaveAttribute('aria-pressed', 'true')
    await expectMonth(page, 9)
    const aligned = () =>
      rail.evaluate((el) => {
        const before = getComputedStyle(el, '::before')
        const left = el.getBoundingClientRect().left + new DOMMatrix(before.transform).m41
        return Math.abs(el.querySelector('[aria-pressed=true]')!.getBoundingClientRect().left - left)
      })
    await expect.poll(aligned).toBeLessThan(1)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.keyboard.press('ArrowLeft')
    await expectMonth(page, 8)
    await expect(months.nth(7)).toBeFocused()
    expect(await aligned()).toBeLessThan(1)
  })

  if (process.env.PW_ENGINE === 'firefox') {
    test('Срок наблюдения • при увеличении шрифта числа и дни недели не делятся пополам', async ({ baseURL }) => {
      for (const [size, width] of [[16, 390], [26, 768]]) {
        const browser = await firefox.launch({
          firefoxUserPrefs: { 'font.minimum-size.x-western': size, 'font.minimum-size.x-cyrillic': size },
        })
        try {
          const page = await browser.newPage({
            baseURL, locale: 'ru-RU', reducedMotion: 'reduce', viewport: { width, height: 980 },
          })
          await start(page)
          await goMonth(page, 7)
          await date(page, '07-22').press('Enter')
          const card = page.locator('dialog .reference-observation')
          await card.locator('.disclosure').press('Enter')
          const calendar = card.locator('.watch-calendar')
          await expect(calendar).toBeAttached()
          if (width === 390) {
            await expect(calendar).toBeHidden()
            await expect(card.locator('.observation-months')).toBeVisible()
          } else {
            await expect(calendar).toBeVisible()
            // Wrapped digits do not cause horizontal overflow. Check line boxes too.
            const broken = await calendar.locator('.watch-week span').evaluateAll((cells) =>
              cells.filter((cell) => {
                const range = document.createRange()
                range.selectNodeContents(cell)
                return range.getClientRects().length > 1 || cell.scrollWidth > cell.clientWidth + 1
              }).map((cell) => cell.textContent),
            )
            expect(broken).toEqual([])
          }
        } finally {
          await browser.close()
        }
      }
    })

    test('Карточка ухода • состав полностью виден при минимальном шрифте 20 px', async ({ baseURL }) => {
      const browser = await firefox.launch({
        firefoxUserPrefs: { 'font.minimum-size.x-western': 20, 'font.minimum-size.x-cyrillic': 20 },
      })
      try {
        const page = await browser.newPage({
          baseURL, locale: 'ru-RU', reducedMotion: 'reduce', viewport: { width: 320, height: 568 },
        })
        await start(page)
        await result(page)
        await goMonth(page, 6)
        await page.locator('[data-date="2027-06-03"]').press('Enter')
        const care = page.locator('dialog .care-info')
        await care.locator('.disclosure').press('Enter')
        await expect(care.locator('.care-nutrient')).toHaveText(['азот', 'фосфор', 'калий'])
        await expect(care.locator('dd')).toBeInViewport({ ratio: 1 })
        await expect(care.locator('.disclosure')).toBeFocused()
      } finally {
        await browser.close()
      }
    })

    test('Выбор месяца • полная кнопка в фокусе и ответ под легендой при шрифте 20 px', async ({ baseURL }) => {
      const browser = await firefox.launch({
        firefoxUserPrefs: { 'font.minimum-size.x-western': 20, 'font.minimum-size.x-cyrillic': 20 },
      })
      try {
        const page = await browser.newPage({ baseURL, locale: 'ru-RU', reducedMotion: 'reduce' })
        await start(page)
        await result(page)
        const trigger = button(page, /Выбрать месяц/)
        for (const [width, height] of [
          [320, 568],
          [360, 640],
          [667, 375],
        ]) {
          await page.setViewportSize({ width, height })
          await goMonth(page, 7)
          await expect(page.locator('.band-count').first()).toBeVisible()
          expect(
            await page.locator('.band').evaluateAll((bands) =>
              bands.filter((band) => band.scrollWidth > band.clientWidth + 1).map((band) => band.textContent),
            ),
          ).toEqual([])
          await trigger.press('Enter')
          const names = page.locator('.month-tiles strong:visible')
          await expect(names).toHaveCount(12)
          expect(
            await names.evaluateAll((items) =>
              items
                .filter((el) => el.clientHeight > parseFloat(getComputedStyle(el).lineHeight) * 1.1)
                .map((el) => el.textContent),
            ),
          ).toEqual([])
          for (const [key, number] of [
            ['End', 12],
            ['Home', 1],
          ] as const) {
            await page.keyboard.press(key)
            const tile = page.locator('.month-tiles [data-month="' + number + '"]')
            await expect(tile).toBeFocused()
            await expect(tile).toBeInViewport({ ratio: 0.99 })
            await expect
              .poll(() =>
                tile.evaluate((el) => {
                  const { left, top, bottom, width } = el.getBoundingClientRect()
                  return [top + 3, bottom - 3].every((y) =>
                    el.contains(document.elementFromPoint(left + width / 2, y)),
                  )
                }),
              )
              .toBe(true)
          }
          await page.locator('.month-guide button.planting').click()
          const matches = page.locator('.month-guide [role=status]')
          await expect(matches).toContainText('Май')
          await expect(matches).toBeInViewport({ ratio: 0.99 })
          await page.keyboard.press('Escape')
          await expect(trigger).toBeFocused()
        }
      } finally {
        await browser.close()
      }
    })
  }
  // An opt-in cross-check against the dates rendered in each of 168 months.
  if (process.env.DACHA_YEAR_MATRIX === '1') {
    test('Год и сетка • 14 культур × 12 месяцев, сохранение выбора и границы расчёта', async ({ page }) => {
      test.setTimeout(300_000)
      const log = observe(page)
      await page.goto('/')
      await page.setViewportSize({ width: 390, height: 844 })
      const crops: { title: string; forecast_available: boolean }[] = await (
        await page.request.get(api + 'crops')
      ).json()
      expect(crops).toHaveLength(14)
      for (const [index, c] of crops.entries()) {
        if (index) await button(page, 'Изменить').click()
        await choose(page, 'crop', c.title)
        if (!index) await choose(page, 'place', 'Истра')
        await submit(page).click()
        await expect(page.locator('.pair h1')).toHaveText(c.title)
        let forecast: Forecast | undefined
        if (c.forecast_available) {
          const response = page.waitForResponse((r) => new URL(r.url()).pathname === api + 'forecast')
          await calculate(page).click()
          forecast = await (await response).json()
          await expect(page.locator('.jump-list')).toBeVisible()
        }
        for (let n = 1; n <= 12; n++) {
          await button(page, /Выбрать месяц/).click()
          const option = page.locator('.month-tiles [data-month="' + n + '"]')
          const year = await option.evaluate((el) => ({
            marks: [...el.querySelectorAll('i')].map((i) => i.className).sort(),
            weather: el.querySelector('small')?.textContent || '',
          }))
          await option.click()
          await expectMonth(page, n)
          const rendered = await page.locator('.dates').evaluate((el) => ({
            marks: [...new Set([...el.querySelectorAll('.date-markers i')].map((i) => i.className))].sort(),
            days: el.querySelectorAll('[data-date]').length,
            signal: !!el.querySelector('.band.frequent,.band.recurring,.band.rare'),
            missing: !!el.querySelector('.band.insufficient'),
            available: !!el.querySelector('.band'),
            bands: [...el.querySelectorAll('.band')].map((band) => ({
              start: band.getAttribute('data-week'),
              count: band.querySelectorAll('.band-years i').length,
              hits: band.querySelectorAll('.band-years .yes').length,
              fits: band.scrollWidth <= band.clientWidth + 1,
            })),
          }))
          const label = c.title + ' ' + n
          expect(rendered.days, label).toBe(new Date(2027, n, 0).getDate())
          for (const band of rendered.bands) {
            const week = forecast!.weeks.find((w) => w.start === band.start)!
            const missing = week.level === 'insufficient'
            expect(band.fits, label).toBe(true)
            expect(band.count, label).toBe(missing ? 0 : week.valid)
            expect(band.hits, label).toBe(missing ? 0 : week.hits)
          }
          expect(year.marks, label).toEqual(rendered.marks)
          const weather = !c.forecast_available
            ? ''
            : rendered.signal
              ? 'Есть сигнал'
              : rendered.missing
                ? 'Мало данных'
                : rendered.available
                  ? 'Без сигнала'
                  : 'Вне расчёта'
          expect(year.weather, label).toBe(weather)
        }
      }
      expect(log.forPath('forecast')).toHaveLength(6)
      expect(log.events()).not.toContain('week_open')
    })
  }

  test('Восстановление • ошибка не теряет фокус и не уводит от календаря', async ({ page }) => {
    const log = observe(page)
    await page.setViewportSize({ width: 360, height: 640 })
    await start(page)
    const f = await result(page)
    let calls = 0
    let finish!: () => void
    const hold = new Promise<void>((ok) => {
      finish = ok
    })
    await page.route('**' + api + 'forecast/' + f.forecast_id, async (r) => {
      const n = ++calls
      if (n === 3) await hold
      return r.fulfill({ status: n === 4 ? 404 : 503, json: {} })
    })
    await page.reload()
    const retry = button(page, 'Загрузить ещё раз')
    await retry.press('Enter')
    await expect.poll(() => calls).toBe(2)
    await expect(retry).toBeEnabled()
    await expect(retry).toBeFocused()
    await retry.press('Enter')
    await expect(retry).toBeDisabled()
    await page.keyboard.press('Enter')
    const month = button(page, /Выбрать месяц/)
    await month.focus()
    finish()
    await expect(retry).toBeEnabled()
    await expect(month).toBeFocused()
    await retry.press('Enter')
    await expect(retry).toHaveCount(0)
    await expect(calculate(page)).toBeFocused()
    expect(calls).toBe(4)
    expect(log.forPath('forecast')).toHaveLength(1)
  })
  test('Выбор месяца • крупный текст и первая неделя на коротком экране', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 })
    await start(page)
    await page.addStyleTag({ content: '.month-tiles button{font-size:17.5px!important}' })
    const trigger = button(page, /Выбрать месяц/)
    await trigger.click()
    const september = button(page, 'Сентябрь')
    await expect(september).toHaveAccessibleName('Сентябрь')
    const lines = await page
      .locator('.month-tiles strong:visible')
      .evaluateAll((elements) =>
        elements.map((el) => el.clientHeight / parseFloat(getComputedStyle(el).lineHeight)),
      )
    expect(lines).toHaveLength(12)
    expect(Math.max(...lines)).toBeLessThan(1.1)
    await september.click()
    await expectMonth(page, 9)
    await expect(trigger).toBeFocused()
    await expect(page.locator('[data-date="2027-09-01"]')).toBeInViewport({ ratio: 1 })
  })

  for (const width of [360, 1280]) {
    test(
      'Повтор расчёта • потеря ответа после сохранения и отказ до отправки · ' + width,
      async ({ page }) => {
        const log = observe(page)
        await page.setViewportSize({ width, height: 720 })
        await start(page)
        let saved = ''
        await page.route(
          '**' + api + 'forecast',
          async (r) => {
            const reply = await r.fetch()
            saved = (await reply.json()).forecast_id
            return r.abort('connectionreset')
          },
          { times: 1 },
        )
        await calculate(page).press('Enter')
        const retry = button(page, 'Повторить')
        await expect(retry).toBeFocused()
        await expect(retry).toBeInViewport({ ratio: 1 })
        await expect(page.getByRole('alert')).toBeInViewport({ ratio: 1 })
        await expect(page.locator('.get-risk button')).toHaveCount(1)
        await retry.press('Enter')
        await expect(page.locator('.jump-list')).toBeVisible()
        expect(saved).toBeTruthy()
        await expect.poll(() => page.evaluate(() => sessionStorage.dacha)).toContain(saved)
        const before = log.forPath('crops').length
        await page.route('**' + api + 'crops', (r) => r.fulfill({ status: 503, json: {} }), { times: 1 })
        await button(page, 'Пересчитать').press('Enter')
        await expect(retry).toBeFocused()
        await expect(page.getByRole('alert')).toContainText('предыдущий расчёт')
        await expect(page.getByRole('alert')).toBeInViewport({ ratio: 1 })
        await expect(retry).toBeInViewport({ ratio: 1 })
        expect(log.forPath('forecast')).toHaveLength(2)
        const response = page.waitForResponse('**' + api + 'forecast')
        await retry.press('Enter')
        const after = (await (await response).json()).forecast_id
        expect(after).not.toBe(saved)
        await expect.poll(() => page.evaluate(() => sessionStorage.dacha)).toContain(after)
        expect(log.forPath('crops')).toHaveLength(before + 2)
        const bodies = log.bodies('forecast')
        expect(bodies).toHaveLength(3)
        expect(bodies[0]).toEqual(bodies[1])
        expect(bodies[1].request_id).not.toEqual(bodies[2].request_id)
        for (const event of ['forecast_click', 'forecast_view'])
          await expect.poll(() => log.events().filter((n) => n === event)).toHaveLength(2)
      },
    )
  }

  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [667, 375],
    [768, 980],
  ]) {
    test(
      'Нижняя навигация • возврат к дате и смена культуры с тем же участком · ' + width,
      async ({ page }) => {
        const log = observe(page)
        await page.setViewportSize({ width, height })
        await start(page)
        await result(page)
        await goMonth(page, 7)
        const day = page.locator('[data-date="2027-07-31"]')
        await day.click()
        await page.keyboard.press('Escape')
        const nav = page.getByRole('navigation', { name: 'Навигация по календарю' })
        const back = nav.getByRole('button', { name: 'К календарю' })
        const edit = nav.getByRole('button', { name: 'Культура и место' })
        await expect(nav).toHaveCSS('position', 'static')
        await back.scrollIntoViewIfNeeded()
        await expect(nav).toBeInViewport({ ratio: 1 })
        expect(Math.abs((await back.boundingBox())!.y - (await edit.boundingBox())!.y)).toBeLessThan(3)
        await back.press('Enter')
        await expect(day).toBeFocused()
        await expect(day).toBeInViewport({ ratio: 1 })
        await edit.press('Enter')
        await page.keyboard.press('Escape')
        await expect(edit).toBeFocused()
        await edit.click()
        await choose(page, 'crop', 'Перец')
        await submit(page).click()
        await expect(page.locator('.pair')).toContainText('Перец')
        await expect(page.locator('.pair')).toContainText('Истра')
        await expect(page.locator('.jump-list')).toHaveCount(0)
        await expect(back).toBeVisible()
        await back.click()
        const current = page.locator('.day[aria-pressed=true]')
        await expect(current).toBeFocused()
        await expect(current).toBeInViewport({ ratio: 1 })
        expect(log.forPath('forecast')).toHaveLength(1)
        expect(log.events().filter((n) => n === 'week_open')).toHaveLength(1)
        expect(log.events().filter((n) => n === 'crop_change')).toHaveLength(1)
        expect(log.events()).not.toContain('location_change')
      },
    )
  }

  for (const status of [503, 200]) {
    test(
      'Медленный пересчёт • сохраняет более поздний выбор месяца и фокус · ' + status,
      async ({ page }) => {
        const log = observe(page)
        await page.setViewportSize({ width: 360, height: 640 })
        await start(page)
        await result(page)
        await goMonth(page, 7)
        let finish!: () => void
        const hold = new Promise<void>((ok) => {
          finish = ok
        })
        await page.route('**' + api + 'forecast', async (r) => {
          await hold
          if (status === 503) return r.fulfill({ status, json: {} })
          return r.continue()
        })
        const recalc = button(page, 'Пересчитать')
        await recalc.click()
        await expect(recalc).toBeDisabled()
        const back = button(page, 'К календарю')
        await back.click()
        await goMonth(page, 8)
        const day = page.locator('[data-date="2027-08-01"]')
        await back.click()
        await expect(day).toBeFocused()
        await expect(day).toBeInViewport({ ratio: 1 })
        finish()
        if (status === 503) await expect(page.getByRole('alert')).toContainText('предыдущий расчёт')
        else await expect(recalc).toBeEnabled()
        await expectMonth(page, 8)
        await expect(day).toBeFocused()
        await expect(day).toHaveAttribute('aria-pressed', 'true')
        await expect(day).toBeInViewport({ ratio: 1 })
        expect(log.forPath('forecast')).toHaveLength(2)
        expect(log.events()).not.toContain('week_open')
      },
    )
  }

  async function reference(page: Page, title = 'Перец') {
    await page.goto('/')
    await choose(page, 'crop', title)
    await choose(page, 'place', 'Истра')
    await submit(page).click()
    await expect(page.locator('.pair h1')).toHaveText(title)
  }
  async function anotherReference(page: Page, title: string) {
    await button(page, 'Изменить').click()
    await choose(page, 'crop', title)
    await submit(page).click()
    await expect(page.locator('.pair h1')).toHaveText(title)
  }
  test('При открытии календаря листья не меняют размер акварели на значке культуры', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await reference(page)
    const plant = page.locator('.pair .botanical.illustrated')
    await expect(plant.locator('.crop-leaves')).toHaveCount(1)
    const check = () =>
      plant.evaluate((item) => {
        const paint = getComputedStyle(item, '::after')
        return paint.backgroundImage.includes('botanical-orchard') && parseFloat(paint.width) > item.clientWidth * 0.9
      })
    expect(await check()).toBe(true)
    await page.reload()
    await expect(plant).toBeVisible()
    expect(await check()).toBe(true)
  })

  const interested = 'Хочу попробовать в сезоне'
  const later = 'Пока нет'
  const answer = (p: Page) => p.locator('.interest').filter({ hasText: 'Ответ сохранён' })
  test('Квитанция выбора • смена культуры и недавние берут последний ответ другой вкладки', async ({
    page,
  }) => {
    const log = observe(page)
    await reference(page)
    await button(page, later).click()
    await expect(answer(page)).toContainText(later)
    const other = await page.context().newPage()
    await reference(other, 'Кабачок')
    await button(other, 'Изменить ответ').click()
    await button(other, interested).click()
    await expect(answer(other)).toContainText(interested)
    await anotherReference(page, 'Слива')
    await expect(answer(page)).toContainText(interested)
    await button(other, 'Изменить ответ').click()
    await button(other, later).click()
    await expect(answer(other)).toContainText(later)
    await other.close()
    await button(page, 'Недавние календари').click()
    await page.locator('.recent-choice').click()
    await expect(page.locator('.pair h1')).toHaveText('Перец')
    await expect(answer(page)).toContainText(later)
    await button(page, 'Изменить ответ').click()
    await button(page, interested).click()
    await expect(answer(page)).toContainText(interested)
    expect(log.bodies('interest').map((body) => body.expected_version)).toEqual([0, 3])
  })
  test('Квитанция выбора • новая сессия в соседней вкладке не наследует старый ответ', async ({ page }) => {
    const log = observe(page)
    await page.route('**' + api + 'events', (r) => r.abort())
    await reference(page)
    await button(page, later).click()
    await expect(answer(page)).toContainText(later)
    await page.context().clearCookies()
    const other = await page.context().newPage()
    await reference(other, 'Кабачок')
    await expect(button(other, later)).toBeEnabled()
    await other.close()
    await anotherReference(page, 'Груша')
    await expect(button(page, later)).toBeEnabled()
    await expect(answer(page)).toHaveCount(0)
    await expect(button(page, 'Недавние календари')).toHaveCount(0)
    expect(log.forPath('interest')).toHaveLength(1)
  })
  test('Квитанция выбора • конфликт двух вкладок объясняется без перезаписи', async ({ page }) => {
    const log = observe(page)
    await reference(page)
    const other = await page.context().newPage()
    await reference(other, 'Кабачок')
    await button(other, interested).click()
    await expect(answer(other)).toContainText(interested)
    await other.close()
    await button(page, later).click()
    await expect(answer(page)).toContainText(interested)
    await expect(answer(page)).toContainText('из другой вкладки')
    await button(page, 'Изменить ответ').click()
    await button(page, later).click()
    await expect(answer(page)).toContainText(later)
    await expect(answer(page)).not.toContainText('из другой вкладки')
    expect(log.bodies('interest').map((body) => body.expected_version)).toEqual([0, 1])
  })

  // Independent of the fixture in serve_pilot. Opt in only on a local,
  // isolated server with the four fixed source files in PROVIDERS.md.
  if (process.env.DACHA_ARCHIVE_CHECK === '1') {
    const nodes = [
      {
        place: 'Истра',
        era: 'f327540a4f65ac144cc20424e002c4af5caa623fc09421083b18a04eaa04b52b',
        power: '9600868c91d963e213b83f807ef2e1fad3086d7d57be054ed04a3303acc59d91',
      },
      {
        place: 'Казань',
        era: 'bb6998ea4d0a0ee2f40ab90cc335fb833f418d24ac7a8c48031697b3ad4ed264',
        power: 'd68042fa042540fcc952a7d6681d267109880053b0d31254063f793bc68f06f9',
      },
    ]
    for (const [title, counts] of [
      [
        'Картофель',
        [
          [12, 4, 14],
          [9, 7, 14],
        ],
      ],
      [
        'Яблоня',
        [
          [18, 6, 6],
          [19, 5, 6],
        ],
      ],
      [
        'Огурец',
        [
          [30, 0, 0],
          [28, 2, 0],
        ],
      ],
      [
        'Лук',
        [
          [26, 4, 0],
          [13, 17, 0],
        ],
      ],
      [
        'Земляника садовая',
        [
          [24, 6, 0],
          [23, 7, 0],
        ],
      ],
      [
        'Томат',
        [
          [18, 12, 0],
          [17, 13, 0],
        ],
      ],
    ] as const) {
      test('Контроль архива • ' + title + ' • обе сетки по 30 недель', async ({ page }) => {
        test.setTimeout(80000)
        const log = observe(page)
        const width = Number(process.env.DACHA_ARCHIVE_WIDTH || 390)
        await page.setViewportSize({ width, height: 844 })
        await start(page, title)
        for (const [i, node] of nodes.entries()) {
          if (i) await change(page, 'place', node.place)
          await expect(page.locator('.pair')).toContainText(node.place)
          const reply = page.waitForResponse('**' + api + 'forecast')
          await calculate(page).click()
          const raw = await reply
          expect(raw.status()).toBe(200)
          const f: Forecast = await raw.json()
          expect(f.mode).toBe('historical')
          expect(f.data_version).toBe(
            title === 'Яблоня' ? 'power-ag-utc-v1:' + node.power : 'era5-msk-v1:' + node.era,
          )
          expect(f.weeks).toHaveLength(30)
          expect([
            f.weeks.filter((w) => w.hits > 0 && w.valid >= 3).length,
            f.weeks.filter((w) => w.level === 'none').length,
            f.weeks.filter((w) => w.level === 'insufficient').length,
          ]).toEqual(counts[i])
          await expect(page.locator('.jump-list')).toBeVisible()
          await simpleCopy(page)
          // A week crossing a month boundary can appear twice, always with
          // the same counts. No band may extend past the supported dates.
          const seen = new Set<string>()
          for (let month = 4; month <= 10; month++) {
            await goMonth(page, month)
            const displayed = await page.locator('.band').evaluateAll((rows) =>
              rows.map((el) => ({
                key: el.getAttribute('data-week')!,
                level: [...el.classList].filter((c) => c !== 'band')[0],
                count: el.querySelector('b')?.innerText ?? '',
              })),
            )
            const date = '2027-' + String(month).padStart(2, '0')
            const last = date + '-' + new Date(2027, month, 0).getDate()
            const expected = f.weeks.filter(
              (w) =>
                w.start <= last &&
                w.end >= date + '-01' &&
                w.end >= f.coverage!.start &&
                w.start <= f.coverage!.end &&
                f.coverage!.start <= last &&
                f.coverage!.end >= date + '-01',
            )
            expect(displayed).toEqual(
              expected.map((w) => ({
                key: w.start,
                level: w.level,
                count: w.level === 'insufficient' ? '' : w.hits + ' из ' + w.valid + ' сезонов',
              })),
            )
            displayed.forEach((b) => seen.add(b.key))
          }
          expect(seen.size).toBe(
            f.weeks.filter((w) => w.end >= f.coverage!.start && w.start <= f.coverage!.end).length,
          )
          await goMonth(page, 7)
          await page.reload()
          await expectMonth(page, 7)
          await expect(page.locator('.jump-list')).toBeVisible()
        }
        expect(log.forPath('forecast')).toHaveLength(2)
        expect(log.events()).not.toContain('week_open')
      })
    }
  }

  for (const status of [200, 503]) {
    test(
      'Прокрутка во время пересчёта • не возвращает к кнопке и не меняет день · ' + status,
      async ({ page }) => {
        await page.setViewportSize({ width: 1000, height: 620 })
        await start(page, 'Яблоня')
        await result(page)
        await goMonth(page, 8)
        const day = page.locator('[data-date="2027-08-31"]')
        await day.click()
        let finish!: () => void
        const hold = new Promise<void>((ok) => {
          finish = ok
        })
        await page.route('**' + api + 'forecast', async (r) => {
          await hold
          if (status === 503) return r.fulfill({ status, json: {} })
          return r.continue()
        })
        const recalc = button(page, 'Пересчитать')
        try {
          await recalc.click()
          await expect(recalc).toBeDisabled()
          await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(50)
          await page.mouse.move(350, 310)
          await page.mouse.wheel(0, -4000)
          await expect.poll(() => page.evaluate(() => scrollY)).toBe(0)
        } finally {
          finish()
        }
        if (status === 200) await expect(recalc).toBeEnabled()
        else await expect(page.getByRole('alert')).toContainText('предыдущий расчёт')
        await expect(day).toHaveAttribute('aria-pressed', 'true')
        await expect(page.locator('.planner h1')).toBeInViewport({ ratio: 1 })
        expect(await page.evaluate(() => scrollY)).toBeLessThan(3)
      },
    )
  }
  test('Карточка недели • район виден при сравнении и возврате к прежнему расчёту', async ({ page }) => {
    const log = observe(page)
    await page.setViewportSize({ width: 320, height: 640 })
    await start(page)
    await result(page)
    await goMonth(page, 7)
    const day = page.locator('[data-date="2027-07-12"]')
    const sheet = page.locator('dialog.sheet')
    async function check(town: string) {
      await day.click()
      const place = sheet.locator('.week-site.ym-hide-content')
      await expect(place).toHaveText(town)
      await expect(place).toBeInViewport({ ratio: 1 })
      await expect(sheet).toContainText('Фитофтороз картофеля')
      expect(await sheet.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
      await page.keyboard.press('Escape')
      await expect(day).toBeFocused()
    }
    await check('Истра')
    await change(page, 'place', 'Казань')
    await result(page)
    await check('Казань')
    await button(page, 'Недавние календари').click()
    await page.locator('.recent-choice').click()
    await expect(page.locator('#current-place')).toContainText('Истра')
    await check('Истра')
    expect(log.forPath('forecast')).toHaveLength(2)
  })
}
