import { expect, type Page, type Request } from '@playwright/test'

export const api = '/api/v1/'
// Текст интерфейса, подсказки при наведении и названия для экранных дикторов.
// Не проверяем технические значения атрибутов class, href, data-* и идентификаторы.
export async function checkPublicCopy(p: Page) {
  const copy = await p.evaluate(() => {
    const attrs = ['title', 'placeholder', 'aria-label', 'aria-description', 'alt']
    const nodes = [...document.querySelectorAll(attrs.map((a) => '[' + a + ']').join(','))]
    return [
      document.title,
      document.body.textContent,
      ...nodes.flatMap((node) => attrs.map((name) => node.getAttribute(name))),
    ].join('\n')
  })
  expect(copy).not.toMatch(
    /демо(?:нстрац|[\s·-]|$)|тестов(?:ый|ые|ая|ого|ых)|\[тест\]|учебн(?:ый|ые)|условные (?:сигналы|данные)|пример для Подмосковья|архив|\b(?:demo|mock|fixture|test_only|MVP|undefined|null|NaN)\b/i,
  )
}
// In Firefox use the same narrow viewport with touch, without the unsupported isMobile override.
export const mobileViewport = process.env.PW_ENGINE !== 'firefox'
export const crop = (p: Page) => p.getByRole('combobox', { name: /Что выращиваете/ })
export const place = (p: Page) => p.getByRole('combobox', { name: /Где находится участок/ })
export const month = (p: Page) => p.getByRole('combobox', { name: 'Месяц' })
const monthNames = 'Январь Февраль Март Апрель Май Июнь Июль Август Сентябрь Октябрь Ноябрь Декабрь'.split(
  ' ',
)
export async function goMonth(p: Page, n: number) {
  const box = p.locator('.pick-month')
  await box.waitFor()
  if (await box.locator('select').count()) return void (await month(p).selectOption(String(n)))
  await box.getByRole('button').click()
  await p
    .getByRole('dialog', { name: 'Выберите месяц' })
    .getByRole('button', { name: new RegExp('^' + monthNames[n - 1] + '(?:\\s|$)') })
    .click()
  await expectMonth(p, n)
}
export async function expectMonth(p: Page, n: number) {
  await expect(p.locator('.pick-month h2')).toHaveText(monthNames[n - 1])
}

export const button = (p: Page, name: string | RegExp) =>
  p.getByRole('button', { name, exact: typeof name === 'string' })
export const layer = (p: Page, name: string) => p.getByRole('checkbox', { name, exact: true })
export const date = (p: Page, md: string) => p.locator(`[data-date="2027-${md}"]`)
export const band = (p: Page, md: string) => p.locator(`[data-week="2027-${md}"]`)
export const details = (p: Page) => p.getByTestId('details')
export const option = (p: Page, name: string) => p.getByRole('option', { name: new RegExp(name, 'i') })
export const submit = (p: Page) => button(p, /Показать календарь|Сохранить изменения|^Сохранить$/)
export const calculate = (p: Page) => button(p, /Рассчитать риск/i)
export const advice = (p: Page) => button(p, /Показать профилактику/i)

export async function choose(p: Page, field: 'crop' | 'place', name: string, query = name) {
  const input = field === 'crop' ? crop(p) : place(p)
  await input.click()
  await input.fill(query)
  await option(p, name).click()
}

export async function start(p: Page, culture = 'Картофель') {
  await p.goto('/')
  await choose(p, 'crop', culture)
  await choose(p, 'place', 'Истра', 'Ист')
  await submit(p).click()
  await expect(p).toHaveURL(/\/calendar$/)
  await expect(calculate(p)).toBeEnabled()
}

export async function change(p: Page, field: 'crop' | 'place', name: string) {
  await button(p, 'Изменить').click()
  await choose(p, field, name)
  await submit(p).click()
  await expect(crop(p)).not.toBeVisible()
  await expect(calculate(p)).toBeEnabled()
}

export async function expectInlineResult(p: Page) {
  await expect(p.locator('.open-week')).toBeVisible()
  await expect(p.locator('dialog[open]')).toHaveCount(0)
  await expect(p.locator('.interest')).toBeVisible()
  await expect(p.locator('[data-date][aria-pressed="true"]')).toBeFocused()
}

export async function potatoResult(p: Page, { waitForView = false } = {}) {
  await start(p)
  // Expiry tests revoke the cookie only after the last event of the
  // preceding interaction. Otherwise that event can itself detect expiry.
  const shown = waitForView
    ? p.waitForResponse(
        (r) =>
          r.url().endsWith(api + 'events') &&
          r.status() === 204 &&
          r.request().postDataJSON()?.name === 'forecast_view',
      )
    : undefined
  await calculate(p).click()
  if (await p.evaluate(() => matchMedia('(max-width: 959px)').matches)) {
    await expectInlineResult(p)
    await expect(band(p, '07-12')).toContainText('4 из 5')
  } else await expect(details(p)).toContainText(/Сигнал в 4 из 5 сезонов/i)
  await shown
}

export function observe(p: Page) {
  const requests: Request[] = []
  p.on('request', (r) => requests.push(r))
  const forPath = (path: string) => requests.filter((r) => new URL(r.url()).pathname === api + path)
  const bodies = (path: string) => forPath(path).map((r) => r.postDataJSON())
  const events = () => bodies('events').map((e) => e.name)
  return { requests, forPath, bodies, events }
}
