import { expect, test } from '@playwright/test'

// Отдельный локальный стенд с шестью визитами из test_report_metrics.py --seed.
if (process.env.DACHA_PORTAL_TEST === '1') {
  test.use({ ignoreHTTPSErrors: true })
  for (const width of [360, 1440]) {
    test('Кабинет · вход, динамика, фильтры, выгрузка и выход · ' + width, async ({ page, baseURL }) => {
      const url = new URL(baseURL!)
      if (url.protocol !== 'https:' || url.hostname !== '127.0.0.1' || !url.port)
        throw new Error('Для проверки кабинета нужен изолированный локальный адрес HTTPS')
      const password = process.env.DACHA_PORTAL_TEST_PASSWORD
      if (!password) throw new Error('Нужен пароль локального стенда')
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
      await page.setViewportSize({ width, height: 800 })
      const endpoint = '/api/v1/analytics/report'
      expect((await page.request.get(endpoint)).status()).toBe(401)
      await page.goto('/')
      await page.getByLabel('Логин').fill('team')
      await page.getByLabel('Пароль').fill(password)
      await page.getByLabel('Пароль').press('Enter')
      await page.getByRole('link', { name: 'Пилот', exact: true }).click()
      const current = page.locator('#v2')
      const control = current.locator('button[data-key="forecasts"]')
      await expect(control.locator('b')).toHaveText('3')
      await control.click()
      await expect(current.getByLabel('Показатель динамики')).toHaveValue('forecasts')
      await expect(current.locator('.plot')).toContainText('Расчёты')
      await page.locator('.filter summary').click()
      await page.locator('select[name="crop_id"]').selectOption('potato')
      await page.getByRole('button', { name: 'Применить' }).click()
      await expect(control.locator('b')).toHaveText('2')
      await expect(page.locator('.filter select[name="crop_id"]')).toHaveValue('potato')
      const link = async (label: string) => {
        const path = await page.getByRole('link', { name: label, exact: true }).getAttribute('href')
        return page.request.get(path!)
      }
      const result = await (await link('JSON')).json()
      expect(result.filters.crop_id).toBe('potato')
      expect(result.counts.visits).toBe(2)
      expect(result.counts.forecasts).toBe(2)
      expect(await (await link('CSV')).text()).toContain('forecasts')
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      await page.getByRole('button', { name: 'Выйти' }).click()
      await expect(page.getByLabel('Логин')).toBeVisible()
      expect((await page.request.get(endpoint)).status()).toBe(401)
      expect(errors).toEqual([])
    })
  }
}
