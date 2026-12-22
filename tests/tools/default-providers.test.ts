import { afterEach, expect, test, vi } from 'vitest';
import { withDefaultProviders } from '../../tools/default-providers.ts';

afterEach(() => vi.unstubAllGlobals());

const network = () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response());
  vi.stubGlobal('fetch', fetch);
  return fetch;
};

test('removes providers from find_routes and restores the previous fetch', async () => {
  const fetch = network();
  await withDefaultProviders(() => globalThis.fetch('https://router.test/v3/find_routes?from=a&providers=CETUS'));
  expect(String(fetch.mock.calls[0]?.[0])).toBe('https://router.test/v3/find_routes?from=a');
  expect(globalThis.fetch).toBe(fetch);
});

test.each([
  ['another path', 'https://router.test/v3/routes?providers=CETUS'],
  ['providers not in the URL (POST)', 'https://router.test/v3/find_routes'],
])('the interception did not work (%s): an error', async (_, url) => {
  const fetch = network();
  await expect(withDefaultProviders(() => globalThis.fetch(url, { method: 'POST' }))).rejects.toThrow('interception failed');
  expect(globalThis.fetch).toBe(fetch);
});
