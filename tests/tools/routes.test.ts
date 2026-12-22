import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { timeRoutes } from '../../tools/routes.ts';

beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'performance'] }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// The network is replaced: every route answers with its status after the given time.
async function run(routes: Record<string, [ms: number, status?: number]>) {
  vi.stubGlobal('fetch', (url: URL) => {
    const [ms, status = 200] = routes[url.pathname.replace('/api/', '')]!;
    return new Promise((resolve) => setTimeout(() => resolve(new Response('{}', { status })), ms));
  });
  const result = timeRoutes('https://check.test', '0x2::sui::SUI');
  await vi.advanceTimersByTimeAsync(20_000);
  return result;
}

test('all three in time: green, clusters may take longer than the main figure', async () => {
  const { ok, report } = await run({ token: [1_000], curve: [5_000], clusters: [12_000] });
  expect(ok).toBe(true);
  expect(report).toContain('curve     5.0 s of 5  ok');
  expect(report).toContain('clusters  12.0 s of 12  ok');
});

test.each([
  ['curve', 5_100],
  ['clusters', 12_100],
])('%s over the limit: red', async (route, ms) => {
  const { ok, report } = await run({ token: [1], curve: [1], clusters: [1], [route]: [ms] });
  expect(ok).toBe(false);
  expect(report).toMatch(new RegExp(`${route} .*SLOW`));
});

test('a fast failure of a route is not a success', async () => {
  const { ok, report } = await run({ token: [1], curve: [1, 502], clusters: [1] });
  expect(ok).toBe(false);
  expect(report).toMatch(/curve .*HTTP 502/);
});
