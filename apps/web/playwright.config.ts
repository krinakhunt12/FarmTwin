import { defineConfig } from '@playwright/test';

/** Starts the API on an in-memory MongoDB (demo seed included) and the Vite dev server. */
export default defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  workers: 1,
  use: { baseURL: 'http://localhost:5173', viewport: { width: 1440, height: 900 }, trace: 'retain-on-failure' },
  webServer: [
    {
      command: 'npm run dev -w @farmtwin/api',
      cwd: '../..',
      url: 'http://localhost:5000/api/v1/crops',
      env: { USE_MEMORY_DB: 'true', NODE_ENV: 'development', API_RATE_LIMIT: '5000' },
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
    },
    { command: 'npm run dev', url: 'http://localhost:5173', reuseExistingServer: !process.env.CI, timeout: 60_000 },
    // The service worker only exists in the production build.
    { command: 'npm run build && npm run preview -- --port 4173 --strictPort', url: 'http://localhost:4173', reuseExistingServer: false, timeout: 180_000 },
  ],
});
