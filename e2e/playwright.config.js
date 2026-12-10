import { defineConfig, devices } from '@playwright/test';

// Own ports so a running dev server (5500 / 5573) is never touched.
const API_PORT = Number(process.env.E2E_API_PORT || 5610);
const WEB_PORT = Number(process.env.E2E_WEB_PORT || 5583);
export const API = `http://127.0.0.1:${API_PORT}/api`;
const WEB = `http://127.0.0.1:${WEB_PORT}`;

export default defineConfig({
  testDir: './tests',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
  globalSetup: './global-setup.js',
  use: {
    baseURL: WEB,
    storageState: '.auth.json',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    viewport: { width: 1366, height: 860 },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 860 } } }],
  webServer: [
    {
      command: 'node src/server.js',
      cwd: '../backend',
      env: { PORT: String(API_PORT), HOST: '127.0.0.1', CLIENT_URL: WEB },
      url: `${API}/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      command: `npx vite --host 127.0.0.1 --port ${WEB_PORT} --strictPort`,
      cwd: '../frontend',
      env: { API_TARGET: `http://127.0.0.1:${API_PORT}` },
      url: WEB,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
});
