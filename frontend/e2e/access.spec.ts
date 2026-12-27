import { expect, firefox, test, type Locator, type Page } from '@playwright/test'
import {
  api,
  mobileViewport,
  band,
  button,
  calculate,
  choose,
  crop,
  date,
  details,
  expectInlineResult,
  observe,
  option,
  place,
  potatoResult,
  start,
  submit,
} from './garden'

// Элемент в DOM может быть недоступен при открытом модальном окне. Проверяем
// опубликованный текст именно внутри активной live-области в дереве Chromium.
async function liveMessages(page: Page) {
  const client = await page.context().newCDPSession(page)
  try {
    const { nodes } = await client.send('Accessibility.getFullAXTree')
    const byId = new Map(nodes.map((n) => [n.nodeId, n]))
    function read(id: string): string {
      const node = byId.get(id)
      if (!node || node.ignored) return ''
      if (node.role?.value === 'StaticText') return String(node.name?.value ?? '')
      return (node.childIds ?? []).map(read).join(' ')
    }
    return nodes
      .filter((n) => n.properties?.some((p) => p.name === 'live' && p.value?.value === 'polite'))
      .map((n) => read(n.nodeId))
      .join('\n')
  } finally {
    await client.detach()
  }
}

test('A12 • Escape из справки возвращает фокус на «Как это работает»', async ({ page }) => {
  await page.goto('/')
  await expect(crop(page)).toBeVisible()
  const trigger = button(page, 'Как это работает')
  await trigger.press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(trigger).toBeFocused()
})

test('A12 • отмена редактирования возвращает фокус на «Изменить»', async ({ page }) => {
  await start(page)
  const trigger = button(page, 'Изменить')
  await trigger.press('Enter')
  await expect(crop(page)).toBeVisible()
  await button(page, 'Отмена').press('Enter')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(trigger).toBeFocused()
})

for (const editing of [false, true]) {
  const source = editing ? 'культуры в окне изменения' : 'места на главной'
  test('A12 • повтор после отправки из поля ' + source + ' доступен с клавиатуры', async ({
    page,
    browserName,
  }) => {
    if (editing) {
      await start(page)
      await button(page, 'Изменить').press('Enter')
      await crop(page).fill('Яблоня')
    } else {
      await page.goto('/')
      await choose(page, 'crop', 'Картофель')
      await place(page).fill('Истра')
    }
    await page.keyboard.press('Enter')
    await expect(editing ? crop(page) : place(page)).toBeFocused()
    await expect(submit(page)).toBeEnabled()
    const log = observe(page)
    await page.route('**' + api + 'calendar?*', (r) => r.fulfill({ status: 503, json: {} }), { times: 1 })
    await page.keyboard.press('Enter')
    const retry = button(page, 'Повторить')
    await expect(retry).toBeFocused()
    await expectUncovered(retry)

    // Пройти в обратную сторону до места и подтвердить прежний выбор.
    const macWebKit = browserName === 'webkit' && process.platform === 'darwin'
    const back = macWebKit ? 'Alt+Shift+Tab' : 'Shift+Tab'
    const next = macWebKit ? 'Alt+Tab' : 'Tab'
    const map = button(page, 'На карте')
    for (const control of [submit(page), map, place(page)]) {
      await page.keyboard.press(back)
      await expect(control).toBeFocused()
      await expect(retry).toBeVisible()
    }
    await page.keyboard.press('Enter')
    await expect(place(page)).toHaveValue('Истра')
    for (const control of [map, submit(page), retry]) {
      await page.keyboard.press(next)
      await expect(control).toBeFocused()
    }
    expect(log.forPath('calendar')).toHaveLength(1)
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: editing ? 'Яблоня' : 'Картофель' })).toBeVisible()
    await expect(retry).toHaveCount(0)
    const attempts = log.forPath('calendar').map((r) => r.url())
    expect(attempts).toHaveLength(2)
    expect(attempts[1]).toBe(attempts[0])
  })
}

test('A12 • отмена карты сохраняет ошибку, смена места начинает новую попытку', async ({ page }) => {
  const log = observe(page)
  await page.route('https://tile.openstreetmap.org/**', (r) => r.abort())
  await page.route('**' + api + 'calendar?*', (r) => r.fulfill({ status: 503, json: {} }), { times: 1 })
  await page.goto('/')
  await choose(page, 'crop', 'Картофель')
  await choose(page, 'place', 'Истра')
  await submit(page).press('Enter')
  const retry = button(page, 'Повторить')
  await expect(retry).toBeFocused()
  const map = button(page, 'На карте')
  await map.press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(map).toBeFocused()
  await expect(retry).toBeVisible()
  await place(page).press('ArrowDown')
  await expect(retry).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(place(page)).not.toHaveValue('Истра')
  await expect(retry).toHaveCount(0)
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/calendar$/)
  const flows = log.forPath('calendar').map((r) => new URL(r.url()).searchParams.get('flow_id'))
  expect(flows).toHaveLength(2)
  expect(flows[1]).not.toBe(flows[0])
  const choices = log.bodies('events').filter((e) => e.name === 'location_selected')
  expect(choices.map((e) => e.flow_id)).toEqual(flows)
})

for (const width of [360, 1440]) {
  test.describe('Доступность карточки ' + width + ' px', () => {
    const mobile = width === 360
    test.use({
      viewport: { width, height: mobile ? 740 : 900 },
      isMobile: mobile && mobileViewport,
      hasTouch: mobile,
    })

    test('A12 • завершение расчёта доступно в активной live-области', async ({ page, browserName }) => {
      await potatoResult(page)
      const scope = page.getByRole('main')
      const message = scope.getByRole('status').filter({ hasText: 'Расчёт готов' })
      await expect(message).toHaveAttribute('aria-live', 'polite')
      await expect(message).toHaveAttribute('aria-atomic', 'true')
      await expect(message).toContainText(/Расчёт готов[\s\S]*Сигнал в 4 из 5/)
      // CDP also verifies that Chromium placed this node in its native AX tree.
      if (browserName === 'chromium')
        await expect.poll(() => liveMessages(page)).toMatch(/Расчёт готов[\s\S]*Сигнал в 4 из 5/)
    })

    test('A12 • загрузка описания болезни сохраняет фокус в раскрытом разделе', async ({ page }) => {
      await potatoResult(page)
      if (mobile) await page.locator('.open-week').press('Enter')
      await button(page, 'О болезни').press('Enter')
      await expect(details(page)).toContainText('Иллюстрация')
      await expect
        .poll(() =>
          details(page)
            .locator('.disease')
            .evaluate((el) => el.contains(document.activeElement)),
        )
        .toBe(true)
    })
  })
}

test.describe('Вложенная справка на телефоне', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: mobileViewport, hasTouch: true })
  test('A12 • Escape закрывает только справку о демо, второй Escape — карточку', async ({ page }) => {
    await potatoResult(page)
    await page.locator('.open-week').press('Enter')
    const sheet = page.getByRole('dialog', { name: /12–18 июля/ })
    const badge = sheet.getByRole('button', { name: /Демо.*условные данные/ })
    await badge.press('Enter')
    const help = page.getByRole('dialog', { name: /Демонстрационный календарь/ })
    await expect(help).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(help).toHaveCount(0)
    await expect(sheet).toBeVisible()
    await expect(badge).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)
    await expect(date(page, '07-12')).toBeFocused()
  })
})

test.describe('Изменение доступной высоты окна', () => {
  test.use({ viewport: { width: 360, height: 740 }, isMobile: mobileViewport, hasTouch: true })
  test('A12 • при уменьшении высоты поля поиска и варианты остаются доступны', async ({ page }) => {
    await page.goto('/')
    await choose(page, 'crop', 'Картофель')
    await place(page).tap()
    await expect(option(page, 'Истра')).toBeVisible()
    // Моделируем уменьшение высоты окна при появлении экранной клавиатуры.
    await page.setViewportSize({ width: 360, height: 380 })
    await expect(place(page)).toBeInViewport({ ratio: 1 })
    await expect(place(page)).toBeFocused()
    await expect(place(page)).toHaveAttribute('aria-expanded', 'true')
    await expect(option(page, 'Истра')).toBeInViewport({ ratio: 1 })
    await page.keyboard.insertText('Ист')
    await expect(option(page, 'Истра')).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('Enter')
    await expect(place(page)).toHaveValue('Истра')
    await expect(submit(page)).toBeEnabled()
  })
})

// При position:sticky геометрия элемента может целиком лежать во viewport,
// а над его текстом фактически оказывается другой элемент.
async function expectUncovered(control: Locator) {
  await expect(control).toBeInViewport({ ratio: 1 })
  await expect
    .poll(() =>
      control.evaluate((el) => {
        const box = el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
      }),
    )
    .toBe(true)
}

test('A12 • при 320×200 обратный обход оставляет ответ видимым под шапкой', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 320, height: 200 })
  await potatoResult(page)
  // The survey is in the page flow, immediately before the season overview.
  await button(page, 'Пересчитать').focus()
  const previous = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Shift+Tab' : 'Shift+Tab'
  const later = button(page, 'Пока нет')
  for (let step = 0; step < 8; step++) {
    if (await later.evaluate((el) => el === document.activeElement)) break
    await page.keyboard.press(previous)
  }
  await expect(later).toBeFocused()
  await page.keyboard.press(previous)
  const interested = button(page, 'Хочу попробовать в сезоне')
  await expect(interested).toBeFocused()
  await expectUncovered(interested)
})

if (process.env.PW_ENGINE === 'firefox') {
  for (const size of [18, 20]) {
    test('A12 • минимальный шрифт Firefox ' + size + ' px, узкое окно и навигация', async ({ baseURL }) => {
      const browser = await firefox.launch({
        firefoxUserPrefs: { 'font.minimum-size.x-western': size, 'font.minimum-size.x-cyrillic': size },
      })
      try {
        const page = await browser.newPage({
          baseURL,
          viewport: { width: 360, height: 740 },
          locale: 'ru-RU',
          reducedMotion: 'reduce',
          serviceWorkers: 'block',
        })
        await page.goto('/')
        if (size === 20) await button(page, 'Вечерняя тема').click()
        await choose(page, 'crop', 'Картофель')
        await choose(page, 'place', 'Коломна')
        await submit(page).click()
        await expect(calculate(page)).toBeVisible()
        await page.evaluate(() => document.fonts.ready)
        const sizes = [
          { width: 320, height: 740 },
          { width: 360, height: 740 },
          { width: 390, height: 844 },
        ]
        for (const viewport of sizes) {
          await page.setViewportSize(viewport)
          const city = page.getByText('Коломна', { exact: true })
          const badge = page.locator('.context .badge')
          await expectUncovered(city)
          await expectUncovered(badge)
          const a = (await city.boundingBox())!
          const b = (await badge.boundingBox())!
          expect(a.x + a.width <= b.x || a.y + a.height <= b.y, viewport.width + ' px').toBe(true)
        }
        await calculate(page).click()
        await expectInlineResult(page)
        await page.locator('.open-week').press('Enter')
        await expect(page.getByRole('dialog')).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toHaveCount(0)
        for (const viewport of sizes) {
          await page.setViewportSize(viewport)
          await date(page, '07-26').evaluate((el) => el.scrollIntoView({ block: 'center' }))
          await expect(page.locator('.month-name .badge')).toBeVisible()
          await expectUncovered(button(page, 'Вперёд'))
          await date(page, '07-26').focus()
          await date(page, '07-26').evaluate((el) => el.scrollIntoView({ block: 'start' }))
          await page.keyboard.press('ArrowUp')
          await expect(date(page, '07-19')).toBeFocused()
          await expectUncovered(date(page, '07-19'))
          const recalculate = button(page, 'Пересчитать')
          await recalculate.evaluate((el) => el.scrollIntoView({ block: 'center' }))
          await expectUncovered(recalculate)
          await recalculate.focus()
          await page.keyboard.press('Tab')
          const firstMonth = page.locator('.season-chart button').first()
          await expect(firstMonth).toBeFocused()
          await expectUncovered(firstMonth)
          const overflow = await page
            .locator('.season-chart button, .season-key > span')
            .evaluateAll((items) =>
              items
                .filter((item) => {
                  const text = document.createRange()
                  text.selectNodeContents(item.lastChild!)
                  const label = text.getBoundingClientRect()
                  const box = item.getBoundingClientRect()
                  const parent = item.parentElement!.getBoundingClientRect()
                  return (
                    label.left < box.left - 1 ||
                    label.right > box.right + 1 ||
                    box.left < parent.left - 1 ||
                    box.right > parent.right + 1 ||
                    item.scrollWidth > item.clientWidth + 1
                  )
                })
                .map((item) => item.textContent),
            )
          expect(overflow, 'Подписи обзора сезона при ширине ' + viewport.width).toEqual([])
          const links = page.locator('.jump-list .links button')
          await links.last().focus()
          await links.last().evaluate((el) => el.scrollIntoView({ block: 'start' }))
          await page.keyboard.press('Shift+Tab')
          await expect(links.nth(1)).toBeFocused()
          await expectUncovered(links.nth(1))
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
            viewport.width + 1,
          )
        }
        // При первом закрытии карточки шапка месяца получает метку демо.
        // В Firefox с крупным шрифтом она может занять ещё несколько строк.
        await page.setViewportSize({ width: 320, height: 740 })
        await potatoResult(page)
        await expectUncovered(page.locator('.layer.prevention'))
        await page.locator('.open-week').press('Enter')
        await page.keyboard.press('Escape')
        await expect(date(page, '07-12')).toBeFocused()
        await page.keyboard.press('Tab')
        const current = band(page, '07-12')
        await expect(current).toBeFocused()
        await expect(page.locator('.month-name .badge')).toBeVisible()
        await expectUncovered(current)
        // Кнопка открытия недели находится под сеткой. При крупном шрифте
        // сначала проверяем видимость полосы, затем возвращаемся к меткам.
        // Отключённая «Профилактика» не получает фокус сама.
        await page.locator('.layer.risk input').focus()
        await expectUncovered(page.locator('.layer.risk'))
        await expectUncovered(page.locator('.layer.prevention'))
        await expect(page.locator('.layer.prevention input')).toBeDisabled()
        await expect(page.locator('.layer.prevention span')).toHaveText('Профилактика')
        const overflow = await page
          .locator('.layers, .layer span, .week .band')
          .evaluateAll((items) =>
            items.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent),
          )
        expect(overflow).toEqual([])
      } finally {
        await browser.close()
      }
    })
  }
}
