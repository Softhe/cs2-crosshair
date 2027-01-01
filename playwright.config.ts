import { availableParallelism } from 'node:os';
import { defineConfig } from '@playwright/test';

const port = Number(process.env.PLAYWRIGHT_PORT ?? 4180);
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw Error('PLAYWRIGHT_PORT must be an integer from 1024 to 65535.');
const url = `http://127.0.0.1:${port}`;
const browser = process.env.PLAYWRIGHT_BROWSER ?? 'chromium';
if (browser !== 'chromium' && browser !== 'firefox' && browser !== 'webkit')
  throw Error('PLAYWRIGHT_BROWSER must be chromium, firefox or webkit.');
// Each worker has its own browser, and headless Chromium keeps the clipboard inside that browser, so workers cannot
// see each other's copies. A visible window or another engine may use the system clipboard: those runs stay serial.
const visible =
  process.argv.some((arg) => ['--headed', '--debug', '--ui'].includes(arg)) || !!process.env.PWDEBUG;
const workers = browser === 'chromium' && !visible ? Math.min(8, availableParallelism()) : 1;
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  workers,
  use: { baseURL: url, browserName: browser },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 1000 } } },
    { name: 'mobile', use: { viewport: { width: 390, height: 844 } } },
  ],
  webServer: {
    command: `npm run build && npm exec vite preview -- --host 127.0.0.1 --port ${port} --strictPort`,
    url,
    reuseExistingServer: !process.env.CI,
  },
});
