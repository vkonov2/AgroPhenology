import { expect, test } from '@playwright/test'
import { api, band, calculate, date, details, month, observe, start } from './garden'

if (process.env.DACHA_MATERIALS === '1') {
  test.beforeEach(async ({ page, context, baseURL }) => {
    const u = new URL(baseURL!)
    if (!['127.0.0.1', 'localhost'].includes(u.hostname) || !u.port || u.port === '8080')
      throw new Error('Только изолированный стенд с тестовыми материалами')
    await context.route('https://**', (r) =>
      new URL(r.request().url()).hostname.endsWith('.invalid')
        ? r.fulfill({ body: '[ТЕСТ]', contentType: 'text/html' })
        : r.abort(),
    )
    expect(await (await page.request.get(api + 'config')).json()).toMatchObject({ mode: 'historical' })
  })

  for (const width of [360, 1440]) {
    test('Проверенная тестовая карточка и отметка осмотра · ' + width, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 })
      const log = observe(page)
      const failed: string[] = []
      page.on('response', (r) => {
        if (r.url().endsWith(api + 'events') && r.status() !== 204)
          failed.push(r.request().postDataJSON().name + ' / ' + r.status())
      })
      await start(page)
      await calculate(page).click()
      await expect(page.locator('.interest')).toBeVisible()
      await month(page).selectOption('7')
      await band(page, '07-12').click()
      const panel = details(page)
      const advice = panel.getByRole('button', { name: 'Показать профилактику' })
      await expect(advice).toBeVisible()
      expect(log.forPath('recommendations')).toHaveLength(0)
      await advice.click()
      await expect(panel).toContainText('Что проверить')
      await expect(panel).toContainText('Что можно сделать без препаратов')
      await expect(panel).toContainText('Действующие вещества')
      const listing = panel.getByRole('button', { name: 'Проверенные препараты для ЛПХ' })
      await listing.click()
      const product = panel.locator('.product button').first()
      await expect(product).toContainText('[ТЕСТ]')
      await product.click()
      const description = panel.locator('.product-copy')
      await expect(description).toContainText('Проверено')
      await expect(description).toContainText('Запись в реестре')
      await expect(panel.locator('.product-copy li').first()).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      const instruction = description.getByRole('link', { name: 'Инструкция' })
      const url = await instruction.getAttribute('href')
      expect(new URL(url!).hostname.endsWith('.invalid')).toBeTruthy()
      await expect(instruction).toHaveAttribute('target', '_blank')
      await expect(instruction).toHaveAttribute('rel', /noreferrer/)
      // Перехватываем переход до создания новой вкладки. Chrome может начать
      // первую навигацию popup раньше, чем подключится перехватчик запросов.
      await instruction.evaluate((link) =>
        link.addEventListener(
          'click',
          (e) => {
            if (link instanceof HTMLAnchorElement && new URL(link.href).hostname.endsWith('.invalid')) {
              e.preventDefault()
              link.dataset.intercepted = link.href
            }
          },
          { once: true },
        ),
      )
      await instruction.click()
      await expect(instruction).toHaveAttribute('data-intercepted', url!)
      await expect.poll(log.events).toContain('instruction_click')
      const historical = log.bodies('events').filter((e) => e.context === 'historical')
      expect(historical.map((e) => e.name)).toEqual(
        expect.arrayContaining([
          'advice_available_view',
          'advice_click',
          'advice_open',
          'product_list_view',
          'product_item_view',
          'product_open',
          'instruction_click',
        ]),
      )
      for (const e of historical) {
        expect(e.week_start).toBe('2027-07-12')
        expect(e.forecast_id).toBeTruthy()
      }
      expect(JSON.stringify(historical)).not.toMatch(/ТЕСТ|\.invalid|cell_id/)
      await expect(date(page, '07-12').locator('.inspection')).toHaveCount(1)
      await panel.getByRole('button', { name: 'Скрыть профилактику' }).click()
      await advice.click()
      await expect(panel).toContainText('Что проверить')
      await expect(date(page, '07-12').locator('.inspection')).toHaveCount(1)
      expect(log.forPath('recommendations')).toHaveLength(2)
      await page.reload()
      await expect(date(page, '07-12').locator('.inspection')).toHaveCount(1)
      expect(log.forPath('recommendations')).toHaveLength(2)
      expect(log.events().filter((name) => name === 'forecast_view')).toHaveLength(1)
      expect(failed).toEqual([])
    })
  }
  test('Справочная карточка до расчёта без привязки к неделе и препарату', async ({ page }) => {
    const log = observe(page)
    await start(page)
    await month(page).selectOption('7')
    const ref = page.locator('.reference')
    await ref.getByRole('button', { name: /О проблеме · Фитофтороз/i }).click()
    await expect(ref.locator('.material-copy')).toContainText('[ТЕСТ]')
    await ref.getByRole('button', { name: 'Показать профилактику' }).click()
    await expect(ref).toContainText('Что проверить')
    await expect(ref).toContainText('пока нет проверенных препаратов')
    await expect(ref.locator('.product')).toHaveCount(0)
    await expect.poll(log.events).toContain('advice_open')
    const events = log.bodies('events').filter((e) => e.context === 'reference')
    expect(events.map((e) => e.name)).toEqual(
      expect.arrayContaining(['disease_open', 'advice_click', 'advice_open']),
    )
    expect(events.every((e) => !e.forecast_id && !e.week_start && e.calendar_id)).toBeTruthy()
    expect(log.forPath('forecast')).toHaveLength(0)
    expect(log.forPath('recommendations')).toHaveLength(0)
  })
}
