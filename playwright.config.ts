import { defineConfig } from '@playwright/test';

// The port is derived from the path, so two checkouts can run at the same time. The server is `next start`: build first.
const port = Number(process.env.PORT) || 4000 + [...process.cwd()].reduce((h, c) => (h * 31 + (c.codePointAt(0) ?? 0)) % 1000, 7);

export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.spec.ts',
  retries: process.env.CI ? 1 : 0,
  use: { baseURL: process.env.E2E_BASE_URL ?? `http://localhost:${port}` },
  // port, not url: Playwright doesn't take a 404 on / as a ready server.
  webServer: { command: 'npm run start', port, env: { PORT: String(port) }, reuseExistingServer: !process.env.CI },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
    { name: 'phone', use: { viewport: { width: 375, height: 812 }, hasTouch: true } },
  ],
});
