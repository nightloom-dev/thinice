import { afterEach, expect, test, vi } from 'vitest';
import { withDefaultProviders } from '../../tools/default-providers.ts';

afterEach(() => vi.unstubAllGlobals());

const network = () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response());
  vi.stubGlobal('fetch', fetch);
  return fetch;
};

test('убирает providers из find_routes и возвращает прежний fetch', async () => {
  const fetch = network();
  await withDefaultProviders(() => globalThis.fetch('https://router.test/v3/find_routes?from=a&providers=CETUS'));
  expect(String(fetch.mock.calls[0]?.[0])).toBe('https://router.test/v3/find_routes?from=a');
  expect(globalThis.fetch).toBe(fetch);
});

test.each([
  ['другой путь', 'https://router.test/v3/routes?providers=CETUS'],
  ['providers не в адресе (POST)', 'https://router.test/v3/find_routes'],
])('перехват не сработал (%s) — ошибка', async (_, url) => {
  const fetch = network();
  await expect(withDefaultProviders(() => globalThis.fetch(url, { method: 'POST' }))).rejects.toThrow('перехват не сработал');
  expect(globalThis.fetch).toBe(fetch);
});
