import { defineConfig } from '@playwright/test'

const engine = process.env.PW_ENGINE || 'chromium'
if (engine !== 'chromium' && engine !== 'webkit' && engine !== 'firefox')
  throw new Error('Неизвестный движок Playwright')

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  retries: 0,
  timeout: 35_000,
  reporter: 'list',
  use: {
    // The regular demo lives on 8080. Keep test visits in a separate Compose project.
    baseURL: process.env.BASE_URL || 'http://127.0.0.1:8083',
    browserName: engine,
    channel: engine === 'chromium' ? process.env.PW_CHANNEL || 'chrome' : undefined,
    locale: 'ru-RU',
    // Дата без времени должна оставаться той же и за пределами Москвы.
    timezoneId: 'America/Los_Angeles',
    viewport: { width: 1440, height: 1000 },
    serviceWorkers: 'block',
    screenshot: 'only-on-failure',
    reducedMotion: 'reduce',
  },
})
