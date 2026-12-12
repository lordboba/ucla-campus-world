import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.js',
  timeout: 25_000,
  workers: 3,
  use: {
    baseURL: 'http://127.0.0.1:4173',
    launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined },
    reducedMotion: 'reduce',
  },
  projects: [
    {
      name: 'desktop',
      use: { viewport: { width: 1440, height: 900 }, timezoneId: 'America/Los_Angeles' },
    },
    {
      name: 'phone',
      use: {
        viewport: { width: 390, height: 844 },
        timezoneId: 'Asia/Tokyo',
        isMobile: true,
        hasTouch: true,
      },
    },
    {
      name: 'small',
      use: {
        viewport: { width: 320, height: 568 },
        timezoneId: 'Europe/London',
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  webServer: {
    command: 'npm run build && npm start',
    env: { PORT: '4173' },
    url: 'http://127.0.0.1:4173/',
  },
})
