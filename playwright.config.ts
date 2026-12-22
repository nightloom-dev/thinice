import { defineConfig } from '@playwright/test';

// Один файл e2e/ac-<n>.spec.ts на сценарий из docs/spec/ACCEPTANCE.md.
// Порт свой у каждой worktree (воркеры гоняют e2e параллельно): $PORT или из пути — та же формула, что в
// `scripts/hydrate worker`. Сервер — `next start` на сборке шага build.
const port = Number(process.env.PORT) || 4000 + [...process.cwd()].reduce((h, c) => (h * 31 + (c.codePointAt(0) ?? 0)) % 1000, 7);

export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.spec.ts',
  retries: process.env.CI ? 1 : 0,
  use: { baseURL: process.env.E2E_BASE_URL ?? `http://localhost:${port}` },
  // port, не url: Playwright не считает ответ 404 на / готовностью сервера.
  webServer: { command: 'npm run start', port, env: { PORT: String(port) }, reuseExistingServer: !process.env.CI },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
    { name: 'phone', use: { viewport: { width: 375, height: 812 }, hasTouch: true } },
  ],
});
