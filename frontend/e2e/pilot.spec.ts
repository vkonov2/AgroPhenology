import { expect, test, type Locator } from '@playwright/test'
import {
  api,
  button,
  calculate,
  checkPublicCopy,
  choose,
  crop,
  goMonth,
  expectMonth,
  observe,
  place,
  start,
  submit,
} from './garden'

test.beforeEach(async ({ context, baseURL }) => {
  const u = new URL(baseURL!)
  if (!['localhost', '127.0.0.1'].includes(u.hostname) || !u.port || u.port === '8080')
    throw new Error('Нужен изолированный стенд пилота')
  await context.route(/^https:/, (r) => r.abort())
})

test('Поиск и отмена карты без координат в журнале', async ({ page }) => {
  const log = observe(page)
  await page.goto('/?utm_source=telegram&utm_medium=secret%40example.org')
  await crop(page).fill('приватный запрос')
  await expect.poll(log.events).toContain('crop_search_empty')
  await crop(page).fill('приватный запрос2')
  await crop(page).fill('Озимый-  чеснок')
  await crop(page).press('Enter')
  await expect(crop(page)).toHaveValue('Чеснок озимый')
  await button(page, 'На карте').click()
  const coords = page.getByLabel('Координаты', { exact: true })
  await coords.fill('55.79, 49.11')
  await button(page, 'Закрыть').click()
  await expect.poll(log.events).toContain('map_cancel')
  expect(log.events()).not.toContain('location_selected')
  expect(log.events()).not.toContain('calendar_view')
  expect(log.events().filter((x) => x === 'crop_search_empty')).toHaveLength(1)
  expect(JSON.stringify(log.bodies('events'))).not.toMatch(/приватный|55\.79|49\.11|example.org|cell_id/)
  const headers = log.forPath('crops')[0].headers()
  expect(headers['x-utm-source']).toBe('telegram')
  expect(headers['x-utm-medium']).toBe('other')
})

test('Возврат к форме восстанавливает только подтверждённые значения и не дублирует выбор', async ({
  page,
}) => {
  const log = observe(page)
  await page.goto('/')
  await choose(page, 'crop', 'Перец')
  await button(page, 'На карте').click()
  await page.getByLabel('Координаты', { exact: true }).fill('55.79435, 49.11149')
  await button(page, 'Выбрать место').click()
  await expect(place(page)).toHaveValue('Казань')
  await place(page).click()
  await expect(button(page, 'Очистить населённый пункт')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect.poll(() => log.events()).toContain('location_selected')
  await page.reload()
  await expect(place(page)).toHaveValue('Казань')
  await expect(crop(page)).toHaveValue('Перец')
  await expect(submit(page)).toBeEnabled()
  await submit(page).click()
  await expect(page.locator('.pair')).toContainText('Перец')
  await page.goBack()
  await expect(place(page)).toHaveValue('Казань')
  await expect(crop(page)).toHaveValue('Перец')
  await place(page).fill('секретный поиск')
  const state = await page.evaluate(() => JSON.stringify([history.state, sessionStorage]))
  expect(state).not.toMatch(/секретный поиск|55\.79435|49\.11149/)
  await page.reload()
  await expect(place(page)).toHaveValue('')
  await expect(crop(page)).toHaveValue('Перец')
  for (const name of ['crop_selected', 'location_selected', 'calendar_click'])
    expect(
      new Set(
        log
          .bodies('events')
          .filter((e) => e.name === name)
          .map((e) => e.event_id),
      ).size,
    ).toBe(1)
  expect(log.forPath('forecast')).toHaveLength(0)
})

test('Назад и вперёд открывают именно свой календарь с выбранным днём', async ({ page }) => {
  const log = observe(page)
  await page.goto('/')
  await choose(page, 'crop', 'Перец')
  await choose(page, 'place', 'Истра')
  await submit(page).click()
  await goMonth(page, 8)
  await page.locator('[data-date="2027-08-22"]').click()
  await page.locator('.brand').click()
  await choose(page, 'crop', 'Слива')
  await choose(page, 'place', 'Казань')
  await submit(page).click()
  await goMonth(page, 9)
  await page.goBack()
  await expect(crop(page)).toHaveValue('Слива')
  await page.goBack()
  await expect(page.locator('.pair')).toContainText('Перец')
  await expect(page.locator('.pair')).toContainText('Истра')
  await expect(page.locator('[data-date="2027-08-22"]')).toHaveAttribute('aria-pressed', 'true')
  await page.goForward()
  await expect(crop(page)).toHaveValue('Слива')
  await page.goForward()
  await expect(page.locator('.pair')).toContainText('Слива')
  await expect(page.locator('.pair')).toContainText('Казань')
  await expectMonth(page, 9)
  expect(log.forPath('forecast')).toHaveLength(0)
})

if (process.env.DACHA_HISTORICAL === '1') {
  async function visibleFocus(control: Locator) {
    await expect(control).toBeFocused()
    await expect(control).toBeInViewport({ ratio: 1 })
    expect(await control.evaluate((node) => node.matches(':focus-visible'))).toBe(true)
  }

  for (const width of [360, 1440]) {
    test.describe('Вопрос о сезоне с клавиатуры · ' + width, () => {
      test.beforeEach(async ({ page }) => {
        await page.setViewportSize({ width, height: width === 360 ? 640 : 900 })
        await start(page)
        await calculate(page).press('Enter')
        await page.locator('.interest').scrollIntoViewIfNeeded()
      })

      test('Подтверждение и возврат к выбранному ответу', async ({ page }) => {
        const later = button(page, 'Пока нет')
        await later.press('Enter')
        await visibleFocus(button(page, 'Изменить ответ'))
        await expect(page.locator('.interest-answer')).not.toHaveAttribute('data-bloom')
        await page.keyboard.press('Enter')
        await visibleFocus(later)
      })

      test('При прокрутке к кнопке вопрос и подтверждение остаются внутри карточки', async ({ page }) => {
        const answer = button(page, 'Хочу попробовать в сезоне')
        const card = page.locator('.interest')
        const checkTitle = async () => {
          const top = await card.evaluate((box) => {
            const title = box.querySelector('h3')!
            return title.getBoundingClientRect().top - box.getBoundingClientRect().top
          })
          expect(top).toBeGreaterThan(0)
        }
        await answer.evaluate((b) => b.scrollIntoView({ block: 'center', behavior: 'instant' }))
        await checkTitle()
        await answer.click()
        await expect(button(page, 'Изменить ответ')).toBeVisible()
        await checkTitle()
      })

      test('Цветок раскрывается один раз после сохранения ответа', async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        const opens: string[] = []
        await page.exposeFunction('opened', () => opens.push('open'))
        function watchFlower() {
          document.addEventListener('animationstart', (event) => {
            if (event.animationName === 'answer-open') Reflect.get(window, 'opened')()
          })
        }
        await page.addInitScript(watchFlower)
        await page.evaluate(watchFlower)
        const flower = page.locator('.interest .answer-flower')
        await expect(flower).toHaveCount(0)
        await button(page, 'Пока нет').press('Enter')
        await expect(flower).toBeVisible()
        await expect.poll(() => opens.length).toBe(1)
        await expect(page.locator('.interest-answer')).not.toHaveAttribute('data-bloom')
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        await page.reload()
        await expect(flower).toBeVisible()
        await expect(page.locator('.interest-answer')).not.toHaveAttribute('data-bloom')
        expect(opens).toHaveLength(1)
      })

      test('Ошибка, повтор и подтверждение', async ({ page }) => {
        await page.route('**' + api + 'interest', (route) => route.abort('timedout'), { times: 1 })
        await button(page, 'Хочу попробовать в сезоне').press('Enter')
        await visibleFocus(button(page, 'Повторить'))
        await page.keyboard.press('Enter')
        await visibleFocus(button(page, 'Изменить ответ'))
      })

      test('Индикатор сохраняет место ответа, повтор полностью виден после сбоя', async ({ page }) => {
        let resume!: () => void
        const paused = new Promise<void>((resolve) => {
          resume = resolve
        })
        await page.route('**' + api + 'interest', async (route) => {
          await paused
          await route.abort()
        })
        const later = button(page, 'Пока нет')
        await page.evaluate(() => document.fonts.ready)
        const layout = () => later.evaluate((el) => {
          const button = el as HTMLButtonElement
          return [button.offsetLeft, button.offsetTop, button.offsetWidth, button.offsetHeight]
        })
        const initial = await layout()
        try {
          await later.click()
          await expect(later).toBeDisabled()
          await expect(later.locator('.spin')).toBeVisible()
          await expect(page.locator('.interest .answer-flower')).toHaveCount(0)
          expect(await layout()).toEqual(initial)
        } finally {
          resume()
        }
        await expect(page.locator('.interest .failure')).toBeInViewport({ ratio: 1 })
        await expect(button(page, 'Повторить')).toBeInViewport({ ratio: 1 })
      })

      test('Запоздалый ответ не забирает фокус из календаря', async ({ page }) => {
        let resume!: () => void
        const paused = new Promise<void>((resolve) => {
          resume = resolve
        })
        await page.route('**' + api + 'interest', async (route) => {
          await paused
          await route.continue()
        })
        const sent = page.waitForRequest('**' + api + 'interest')
        const outside = button(page, 'Изменить')
        try {
          await button(page, 'Пока нет').press('Enter')
          await sent
          await outside.focus()
          await expect(outside).toBeFocused()
        } finally {
          resume()
        }
        await expect(button(page, 'Изменить ответ')).toBeVisible()
        await expect(outside).toBeFocused()
      })
    })
  }

  const countActions = (log: ReturnType<typeof observe>, name: string) => {
    // Невручённая запись при уходе со страницы повторяется с прежним ID.
    const actions = log.bodies('events').filter((event) => event.name === name)
    return new Set(actions.map((event) => event.event_id)).size
  }

  for (const path of ['/', '/calendar']) {
    test(
      'История окна • новая вкладка не наследует недавние календари родителя · ' + path,
      async ({ page }) => {
        await page.goto('/')
        await choose(page, 'crop', 'Перец')
        await choose(page, 'place', 'Истра')
        await submit(page).click()
        await button(page, 'Изменить').click()
        await choose(page, 'crop', 'Кабачок')
        await submit(page).click()
        await expect(button(page, 'Недавние календари')).toBeVisible()
        const opening = page.waitForEvent('popup')
        await page.evaluate((path) => {
          window.open(path)
        }, path)
        const other = await opening
        await expect(other).toHaveURL(/\/$/)
        await expect(crop(other)).toHaveValue('')
        await expect(place(other)).toHaveValue('')
        await choose(other, 'crop', 'Слива')
        await choose(other, 'place', 'Казань')
        await submit(other).click()
        await expect(other.locator('.pair')).toContainText('Слива')
        await expect(button(other, 'Недавние календари')).toHaveCount(0)
        await other.reload()
        await expect(other.locator('.pair')).toContainText('Казань')
        await other.close()
        await expect(page.locator('.pair')).toContainText('Кабачок')
        await button(page, 'Недавние календари').click()
        await expect(page.locator('.recent-choice')).toHaveCount(1)
        await expect(page.locator('.recent-choice')).toContainText('Перец')
      },
    )
  }

  test('История окна • прямой адрес в той же вкладке сохраняет день и отдельный шаг Назад', async ({
    page,
  }) => {
    const log = observe(page)
    const pair = page.locator('.pair')
    const day = page.locator('[data-date="2027-08-22"]')
    await page.goto('/')
    await choose(page, 'crop', 'Перец')
    await choose(page, 'place', 'Истра')
    await submit(page).click()
    await goMonth(page, 8)
    await day.click()
    await page.locator('.brand').click()
    await expect(crop(page)).toBeVisible()
    await page.goto('/calendar')
    await expect(day).toHaveAttribute('aria-pressed', 'true')
    await button(page, 'Изменить').click()
    await choose(page, 'crop', 'Слива')
    await submit(page).click()
    await expect(pair).toContainText('Слива')
    await page.goBack()
    await expect(pair).toContainText('Перец')
    await expect(day).toHaveAttribute('aria-pressed', 'true')
    await page.goForward()
    await expect(pair).toContainText('Слива')
    await page.reload()
    await expect(pair).toContainText('Слива')
    expect(countActions(log, 'calendar_view')).toBe(2)
    expect(log.forPath('forecast')).toHaveLength(0)
  })

  test('История одного календаря • последняя проверенная версия расчёта при разных днях и слоях', async ({
    page,
  }) => {
    test.setTimeout(60_000)
    const log = observe(page)
    const layer = page.getByRole('checkbox', { name: 'Стадии роста' })
    const pair = page.locator('.pair')
    const saved = () => page.evaluate(() => JSON.parse(sessionStorage.dacha))
    const chooseDay = async (month: number, iso: string) => {
      await goMonth(page, month)
      await page.locator('[data-date="' + iso + '"]').click()
    }
    await page.goto('/')
    await choose(page, 'crop', 'Картофель')
    await choose(page, 'place', 'Истра')
    await submit(page).click()
    await chooseDay(8, '2027-08-22')
    await layer.uncheck()
    const first = await saved()
    await button(page, 'Изменить').click()
    await choose(page, 'place', 'Казань')
    await submit(page).click()
    await button(page, 'Недавние календари').click()
    await page.locator('.recent-choice').filter({ hasText: 'Истра' }).click()
    await expect(pair).toContainText('Истра')
    const run = async (label: string | RegExp) => {
      const response = page.waitForResponse('**' + api + 'forecast')
      await button(page, label).click()
      const id = (await (await response).json()).forecast_id
      await expect.poll(async () => (await saved()).forecast_id).toBe(id)
      return id
    }
    const initial = await run(/Рассчитать риск/)
    const latest = await run('Пересчитать')
    expect(latest).not.toBe(initial)
    await chooseDay(9, '2027-09-10')
    await layer.check()

    await page.goBack()
    await expect(pair).toContainText('Казань', { timeout: 10000 })
    await expect(calculate(page)).toBeEnabled()
    await page.goBack()
    await expect(pair).toContainText('Истра')
    await expect(page.locator('[data-date="2027-08-22"]')).toHaveAttribute('aria-pressed', 'true')
    await expect(layer).not.toBeChecked()
    expect(await saved()).toMatchObject({ calendar_id: first.calendar_id, forecast_id: latest })
    await expect(button(page, 'Пересчитать')).toBeVisible()
    await page.goForward()
    await expect(pair).toContainText('Казань', { timeout: 10000 })
    await page.goForward()
    await expect(page.locator('[data-date="2027-09-10"]')).toHaveAttribute('aria-pressed', 'true')
    await expect(layer).toBeChecked()
    expect(log.forPath('forecast/' + initial)).toHaveLength(0)
    expect(log.forPath('forecast/' + latest)).toHaveLength(2)
    expect(log.forPath('forecast')).toHaveLength(2)
    for (const name of ['forecast_click', 'forecast_view']) expect(countActions(log, name)).toBe(2)
    expect(await page.evaluate(() => JSON.stringify(sessionStorage))).not.toMatch(/weather_cell|hit_years/)
  })

  test('История одного календаря • запрос расчёта сохраняется только до конца визита', async ({
    page,
    context,
  }) => {
    const log = observe(page)
    const request = button(page, 'Мне нужен расчёт для этой культуры')
    await page.goto('/')
    await choose(page, 'crop', 'Перец')
    await choose(page, 'place', 'Истра')
    await submit(page).click()
    await button(page, 'Изменить').click()
    await choose(page, 'crop', 'Кабачок')
    await submit(page).click()
    await button(page, 'Недавние календари').click()
    await page.locator('.recent-choice').filter({ hasText: 'Перец' }).click()
    await expect(page.locator('.pair')).toContainText('Перец')
    await request.click()
    await expect(page.locator('.reference-offer')).toContainText('Спасибо')
    await page.goBack()
    await expect(page.locator('.pair')).toContainText('Кабачок')
    await expect(request).toBeVisible()
    await page.goBack()
    await expect(page.locator('.pair')).toContainText('Перец')
    await expect(request).toHaveCount(0)
    await expect(page.locator('.reference-offer')).toContainText('Спасибо')
    await context.clearCookies()
    await page.reload()
    await expect(request).toBeVisible()
    await expect(button(page, 'Недавние календари')).toHaveCount(0)
    expect(countActions(log, 'forecast_request_interest')).toBe(1)
  })
}

test('У нового растения нет запроса погоды, ответ сохраняется и меняется без пересчёта', async ({ page }) => {
  const log = observe(page)
  await page.goto('/')
  await choose(page, 'crop', 'Перец')
  await choose(page, 'place', 'Москва')
  await submit(page).click()
  await expect(calculate(page)).toHaveCount(0)
  await button(page, 'Мне нужен расчёт для этой культуры').click()
  await button(page, 'Хочу попробовать в сезоне').click()
  await expect(page.locator('.interest')).toContainText('Ответ сохранён')
  await button(page, 'Изменить ответ').click()
  await button(page, 'Пока нет').click()
  await expect(page.locator('.interest')).toContainText('Ответ сохранён')
  await page.reload()
  await expect(page.locator('.interest')).toContainText('Пока нет')
  expect(log.forPath('forecast')).toHaveLength(0)
  const bodies = log.bodies('interest')
  expect(bodies).toHaveLength(2)
  expect(bodies[0].calendar_id).toBe(bodies[1].calendar_id)
  expect(bodies[0].answer_context).toBe('calendar_only')
  expect(bodies[0].forecast_id).toBeUndefined()
  expect(bodies[1].expected_version).toBe(bodies[0].expected_version + 1)
  const events = log.bodies('events')
  expect(events.filter((e) => e.name === 'interest_view')).toHaveLength(1)
  expect(events.filter((e) => e.name === 'calendar_view')).toHaveLength(1)
  expect(events.find((e) => e.name === 'interest_click').answer_request_id).toBe(bodies[0].answer_request_id)
  expect(events.map((e) => e.name)).not.toContain('interest_saved')
  expect(events.find((e) => e.name === 'forecast_unavailable_view').seq).toBeLessThan(
    events.find((e) => e.name === 'forecast_request_interest').seq,
  )
  const restores = log.forPath('calendar')
  expect(new URL(restores[1].url()).searchParams.get('calendar_id')).toBe(bodies[0].calendar_id)
})

test('Журнал повторяет 429 с тем же телом и не повторяет 422', async ({ page }) => {
  const log = observe(page)
  const dropped = new Set<string>()
  await page.route('**' + api + 'events', (r) => {
    const name = r.request().postDataJSON().name
    if ((name === 'crop_selected' || name === 'landing_view') && !dropped.has(name)) {
      dropped.add(name)
      return r.fulfill({ status: name === 'crop_selected' ? 429 : 422 })
    }
    return r.continue()
  })
  await page.goto('/')
  await choose(page, 'crop', 'Томат', 'помидор')
  await choose(page, 'place', 'Москва')
  await submit(page).click()
  await expect(calculate(page)).toBeEnabled()
  const sent = (name: string) => log.bodies('events').filter((e) => e.name === name)
  await expect.poll(() => sent('crop_selected').length).toBe(2)
  expect(sent('landing_view')).toHaveLength(1)
  expect(sent('crop_selected')[0]).toEqual(sent('crop_selected')[1])
  expect(log.events()).not.toContain('error_view')
})
for (const width of [360, 768, 1440]) {
  test('Периоды через границу года, синонимы и клавиатура · ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/')
    await choose(page, 'crop', 'Чеснок озимый', 'озимый   чеснок')
    await choose(page, 'place', 'Москва')
    await submit(page).press('Enter')
    await expect(page.locator('.season-plan')).toContainText('2026 года, за 3–4 недели до морозов')
    await expect(page.locator('.season-plan')).toContainText('К урожаю 2028 года')
    await page.locator('.season-item.planting button').press('Enter')
    await expect(page.locator('[data-date="2027-09-25"]')).toBeFocused()
    await expect(page.locator('[data-date="2027-09-25"] .date-markers .planting')).toHaveCount(1)
    if (width < 960) await button(page, 'Метки').press('Enter')
    const box = page.getByRole('checkbox', { name: 'Посев и посадка' })
    await box.press('Space')
    await expect(box).not.toBeChecked()
    await expect(page.locator('.date-markers .planting')).toHaveCount(0)
    await button(page, 'Изменить').click()
    await choose(page, 'crop', 'Перец')
    await submit(page).press('Enter')
    await expect(page.locator('.season-plan')).toContainText('20 февраля – 10 марта')
    await expect(page.locator('.pair')).toContainText('Москва')
    await expectMonth(page, 2)
    await page.locator('[data-date="2027-02-20"]').press('Enter')
    await expect(page.locator(width < 960 ? 'dialog .reference' : '.reference')).toContainText(
      'Посев на рассаду',
    )
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  })
}

test('Потерянный ответ календаря не привязывает другую пару к прежней попытке', async ({ page }) => {
  const log = observe(page)
  await page.route(
    '**' + api + 'calendar?*',
    async (route) => {
      const response = await route.fetch()
      expect(response.status()).toBe(200)
      await route.abort()
    },
    { times: 1 },
  )
  await page.goto('/')
  await choose(page, 'crop', 'Перец')
  await choose(page, 'place', 'Москва')
  await submit(page).click()
  await expect(button(page, 'Повторить')).toBeVisible()
  await choose(page, 'crop', 'Слива')
  await submit(page).click()
  await expect(page.getByRole('heading', { name: 'Слива' })).toBeVisible()
  const attempts = log.bodies('events').filter((e) => e.name === 'calendar_click')
  expect(attempts).toHaveLength(2)
  expect(attempts[0].flow_id).not.toBe(attempts[1].flow_id)
  expect(log.events().filter((name) => name === 'landing_view')).toHaveLength(1)
})

test('Одна видимость вопроса после прокрутки, сохранение при отказе журнала и повтор операции', async ({
  page,
}) => {
  const log = observe(page)
  await page.setViewportSize({ width: 360, height: 640 })
  await page.goto('/')
  await choose(page, 'crop', 'Перец')
  await choose(page, 'place', 'Истра')
  await submit(page).click()
  const question = page.locator('.interest')
  await expect(question).not.toBeInViewport()
  await page.waitForTimeout(1200)
  expect(log.events()).not.toContain('interest_view')
  await question.scrollIntoViewIfNeeded()
  const views = () => log.events().filter((name) => name === 'interest_view')
  await expect.poll(() => views().length).toBe(1)
  await page.evaluate(() => window.scrollTo(0, 0))
  await question.scrollIntoViewIfNeeded()
  await page.waitForTimeout(1200)
  expect(views()).toHaveLength(1)
  await page.route('**' + api + 'events', (route) => route.fulfill({ status: 503 }))
  await page.route(
    '**' + api + 'interest',
    async (route) => {
      const response = await route.fetch()
      expect(response.ok()).toBeTruthy()
      await route.abort('timedout')
    },
    { times: 1 },
  )
  await button(page, 'Пока нет').click()
  await button(page, 'Повторить').click()
  await expect(question).toContainText('Ответ сохранён')
  const writes = log.bodies('interest')
  expect(writes).toHaveLength(2)
  expect(writes[1]).toEqual(writes[0])
  await button(page, 'Изменить ответ').click()
  await button(page, 'Хочу попробовать в сезоне').click()
  await expect(question).toContainText('Ответ сохранён')
  await page.reload()
  await expect(question).toContainText('Хочу попробовать в сезоне')
  expect(
    new Set(
      log
        .bodies('events')
        .filter((e) => e.name === 'interest_click')
        .map((e) => e.event_id),
    ).size,
  ).toBe(2)
})

test('Повтор после потери квитанции показывает более новый выбор из второй вкладки', async ({ page }) => {
  const log = observe(page)
  await page.goto('/')
  await choose(page, 'crop', 'Перец')
  await choose(page, 'place', 'Истра')
  await submit(page).click()
  await page.route(
    '**' + api + 'interest',
    async (route) => {
      expect((await route.fetch()).ok()).toBeTruthy()
      await route.abort('timedout')
    },
    { times: 1 },
  )
  await button(page, 'Пока нет').click()
  await expect(button(page, 'Повторить')).toBeVisible()
  const other = await page.context().newPage()
  await other.goto('/')
  await choose(other, 'crop', 'Груша')
  await choose(other, 'place', 'Истра')
  await submit(other).click()
  await expect(other.locator('.interest')).toContainText('Пока нет')
  await button(other, 'Изменить ответ').click()
  await button(other, 'Хочу попробовать в сезоне').click()
  await expect(other.locator('.interest')).toContainText('Ответ сохранён')
  await other.close()
  await button(page, 'Повторить').click()
  const receipt = page.locator('.interest').filter({ hasText: 'Ответ сохранён' })
  await expect(receipt).toContainText('Хочу попробовать в сезоне')
  const writes = log.bodies('interest')
  expect(writes).toHaveLength(2)
  expect(writes[1]).toEqual(writes[0])
  await button(page, 'Изменить ответ').click()
  await button(page, 'Пока нет').click()
  await expect(receipt).toContainText('Пока нет')
  expect(log.bodies('interest')[2].expected_version).toBe(2)
})

test('Ручной выбор, без смены внутри ячейки, новая культура и район одной операцией', async ({ page }) => {
  const log = observe(page)
  const point = async (text: string) => {
    await button(page, 'На карте').click()
    await page.getByLabel('Координаты', { exact: true }).fill(text)
    await button(page, 'Выбрать место').click()
    await submit(page).click()
  }
  await page.goto('/')
  await choose(page, 'crop', 'Слива')
  await point('55.79, 49.11')
  await expect(page.getByRole('heading', { name: 'Слива' })).toBeVisible()
  await button(page, 'Изменить').click()
  await point('55.791, 49.111')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(log.events()).not.toContain('location_change')
  await button(page, 'Изменить').click()
  await choose(page, 'crop', 'Тыква')
  await point('55.80, 37.65')
  await expect(page.getByRole('heading', { name: 'Тыква' })).toBeVisible()
  await expect.poll(log.events).toContain('location_change')
  await expect.poll(log.events).toContain('crop_change')
  const events = log.bodies('events')
  const changes = events.filter((e) => e.name.endsWith('_change'))
  expect(changes).toHaveLength(2)
  expect(changes[0].calendar_id).toBe(changes[1].calendar_id)
  expect(changes[0].flow_id).toBe(changes[1].flow_id)
  expect(events.filter((e) => e.name === 'location_selected' && e.method === 'manual')).toHaveLength(3)
  expect(events.filter((e) => e.name === 'landing_view')).toHaveLength(1)
  expect(JSON.stringify(events)).not.toMatch(/49\.11|37\.65|cell_id/)
})

test('Поиск и смена культуры • полное название на узком экране', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto('/')
  const field = crop(page)
  const title = 'Лук на репку из севка'
  const choices = page.getByRole('option')
  await field.fill('кЛуБнИкА')
  await expect(choices).toHaveAccessibleName('Земляника садовая')
  await expect(choices.locator('mark')).toHaveCount(0)
  await field.fill('РеПкУ')
  await expect(choices).toHaveAccessibleName(title)
  await expect(choices.locator('mark')).toHaveText('репку')
  await field.press('Enter')
  await expect(field).toHaveValue(title)
  const city = 'Переславль-Залесский'
  await choose(page, 'place', city)
  await page.evaluate(() => document.fonts.ready)
  const checkSelected = async () => {
    await expect(field).toHaveValue(title)
    await expect(place(page)).toHaveValue(city)
    for (const [width, height] of [
      [320, 568],
      [342, 640],
      [568, 320],
      [780, 360],
      [844, 390],
      [390, 844],
    ]) {
      await page.setViewportSize({ width, height })
      await expect(submit(page)).toBeInViewport({ ratio: 0.99 })
      for (const input of [field, place(page)])
        expect(await input.evaluate((el) => el.scrollWidth <= el.clientWidth), width + '×' + height).toBe(
          true,
        )
    }
  }
  await checkSelected()
  await submit(page).click()
  await button(page, 'Изменить').click()
  await checkSelected()
  await field.click()
  const selected = page
    .getByRole('listbox', { name: /Что выращиваете/ })
    .getByRole('option', { selected: true })
  await expect(selected).toHaveText(title)
  await expect(selected.locator('small, > svg')).toHaveCount(0)
  await expect(selected).toBeInViewport({ ratio: 0.99 })
  await field.press('ArrowDown')
  await field.press('Enter')
  await expect(field).toHaveValue('Земляника садовая')
})

test('Все 14 культур, поиск по синонимам и ровно шесть запросов по кнопке', async ({ page }) => {
  test.setTimeout(60_000)
  const log = observe(page)
  await page.goto('/')
  const names = [
    'Картофель',
    'Яблоня',
    'Огурец',
    'Лук на репку из севка',
    'Земляника садовая',
    'Томат',
    'Чеснок озимый',
    'Кабачок',
    'Тыква',
    'Перец',
    'Крыжовник',
    'Смородина',
    'Слива',
    'Груша',
  ]
  const aliases: Record<string, string> = {
    'Лук на репку из севка': ' СЕВОК ',
    'Земляника садовая': ' Клубника ',
    Томат: ' поМидОр ',
    'Чеснок озимый': ' Озимый  чеснок ',
  }
  for (const [index, name] of names.entries()) {
    if (index) await button(page, 'Изменить').click()
    await choose(page, 'crop', name, aliases[name])
    if (!index) await choose(page, 'place', 'Истра')
    await submit(page).click()
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
    await expect(page.locator('.reference')).toBeVisible()
    if (process.env.DACHA_HISTORICAL === '1') await checkPublicCopy(page)
    if (index < 6) {
      await expect(calculate(page)).toBeEnabled()
      await calculate(page).click()
      await expect(page.locator('[data-week]').first()).toBeVisible()
      if (process.env.DACHA_HISTORICAL === '1') await checkPublicCopy(page)
    } else {
      await expect(calculate(page)).toHaveCount(0)
      await expect(page.locator('[data-week]')).toHaveCount(0)
      await expect(page.locator('.reference-offer')).toContainText('только справочный календарь')
    }
    expect(log.forPath('forecast')).toHaveLength(Math.min(index + 1, 6))
  }
  expect(log.events().filter((e) => e === 'calendar_view')).toHaveLength(14)
  expect(log.events().filter((e) => e === 'forecast_click')).toHaveLength(6)
  expect(log.events().filter((e) => e === 'location_change')).toHaveLength(0)
  expect(log.events().filter((e) => e === 'crop_change')).toHaveLength(13)
})
