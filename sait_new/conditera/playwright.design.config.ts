// Конфиг guard-проверок дизайна (ТЗ §5.4): геометрия, overflow, фокус, снимки.
// Запуск: npm run guard:visual / npm run guard:visual:base (обновление эталонов осознанно).
import { defineConfig } from '@playwright/test';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';

export default defineConfig({
  testDir: './tests/design',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  retries: 0,
  reporter: [['list']],
  outputDir: 'runtime/logs/design-test-output',
  use: {
    baseURL: BASE,
    trace: 'retain-on-failure',
    locale: 'ru-RU',
    viewport: { width: 1280, height: 900 },
  },
  projects: [{ name: 'design', use: { browserName: 'chromium' } }],
});
