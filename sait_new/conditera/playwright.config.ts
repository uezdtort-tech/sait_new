// Playwright E2E Conditera (ТЗ §12): реальный браузер, реальный API, реальная БД.
// Запуск: npm run test:e2e:pw (требует запущенное приложение на BASE_URL и БД conditera).
// Полный покупательский сценарий — tests/purchase-path.spec.ts.
import { defineConfig, devices } from '@playwright/test';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';

export default defineConfig({
  testDir: './tests',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false, // сценарий пишет данные в общую БД — только последовательно
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: BASE,
    trace: 'retain-on-failure',
    locale: 'ru-RU',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
});
