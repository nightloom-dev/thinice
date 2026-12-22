import { afterEach, expect, test, vi } from 'vitest';
import type { Store } from '../../lib/cache.ts';
import type { SuiReader } from '../../src/contracts/sui.ts';
import { newHolderState, publishHolders, scanHolders, type HolderState } from '../../tools/holders.ts';

vi.mock('../../lib/rights.ts', () => ({ readRights: async () => ({ token: { supply: '1000' } }) }));
afterEach(() => vi.useRealTimers());

const coin = (address: string | null, balance: number) => ({
  owner: address ? { address: { address } } : {}, asMoveObject: { contents: { json: { balance: String(balance) } } },
});
const PAGES = [
  [coin('0xa', 100), coin('0xb', 150), coin(null, 500)],
  [coin('0xa', 100), coin('0xc', 10)],
  [coin('0xc', 5)],
];
// totalBalance: у 0xc есть address balance, которого нет в объектах.
const TOTALS: Record<string, number> = { '0xa': 200, '0xb': 150, '0xc': 400 };

function reader(broken: () => boolean = () => false): SuiReader {
  return {
    async query<T>(document: string, variables?: Record<string, unknown>) {
      if (!document.includes('objects')) return { checkpoint: { sequenceNumber: 8, timestamp: '2026-12-22T00:00:00Z' } } as T;
      const i = Number(variables?.a ?? 0);
      if (i > 0 && broken()) throw new Error('обрыв');
      return { objects: { pageInfo: { hasNextPage: i < PAGES.length - 1, endCursor: String(i + 1) }, nodes: PAGES[i] } } as T;
    },
    async batch<I, T>(items: I[], fragment: (item: I) => string) {
      return items.map((item) => ({ balance: { totalBalance: String(TOTALS[/"(0x\w+)"/.exec(fragment(item))![1]!]) } }) as T);
    },
    simulate: () => Promise.reject(new Error('not used')),
  };
}

const io = (save: (s: HolderState) => void = () => {}) => ({ sleep: async () => {}, save, gapMs: 0 });

test('балансы складываются по страницам, объект без адреса не считается, порядок — по totalBalance', async () => {
  const state = newHolderState('0x1::a::A');
  const result = await scanHolders(reader(), state, io());
  expect(state.balances).toEqual({ '0xa': '200', '0xb': '150', '0xc': '15' });
  expect(result.objects).toBe(6);
  expect(result.top.map((h) => [h.address, h.tokens, h.supplyPct])).toEqual([['0xc', '400', 40], ['0xa', '200', 20], ['0xb', '150', 15]]);
  expect(result.stamp).toEqual({ source: 'Sui GraphQL', at: '2026-12-22T00:00:00Z', checkpoint: 8 });
});

test('после 20 отказов подряд прогресс сохранён, повторный запуск даёт тот же результат', async () => {
  let saved = '';
  const save = (s: HolderState) => { saved = JSON.stringify(s); };
  let attempts = 0;
  await expect(scanHolders(reader(() => ++attempts > 0), newHolderState('0x1::a::A'), io(save))).rejects.toThrow('20 отказов');
  expect(attempts).toBe(20);
  const resumed = await scanHolders(reader(), JSON.parse(saved) as HolderState, io(save));
  expect(resumed).toEqual(await scanHolders(reader(), newHolderState('0x1::a::A'), io()));
});

// Курсор как у ноды: u64 LE чекпоинта первой страницы и позиция; старше oldest — отказ.
function aging(oldest: () => number): SuiReader {
  const base = reader();
  return {
    ...base,
    async query<T>(document: string, variables?: Record<string, unknown>) {
      if (!document.includes('objects')) return base.query<T>(document);
      const cursor = variables?.a ? Buffer.from(String(variables.a), 'base64') : null;
      const at = cursor ? Number(cursor.readBigUInt64LE()) : 7;
      if (at < oldest()) throw new Error('Sui GraphQL error: Request is outside consistent range');
      const page = await base.query<{ objects: { pageInfo: { endCursor: string | null } } }>(document, { a: cursor?.[8] ?? 0 });
      const next = Buffer.alloc(9);
      next.writeBigUInt64LE(BigInt(at));
      next[8] = Number(page.objects.pageInfo.endCursor);
      page.objects.pageInfo.endCursor = next.toString('base64');
      return page as T;
    },
  };
}

test('курсор старше окна ноды переносится на свежий чекпоинт, и обход доходит до конца', async () => {
  let calls = 0;
  // Чекпоинт 7 выпадает из окна после первой страницы.
  const state = newHolderState('0x1::a::A');
  const result = await scanHolders(aging(() => (++calls > 1 ? 7.5 : 0)), { ...state }, io());
  expect(result).toEqual(await scanHolders(reader(), newHolderState('0x1::a::A'), io()));
});

test('перенос не помог — ошибка сразу, с советом --fresh', async () => {
  let saved = '';
  let calls = 0;
  const rejected = aging(() => (++calls > 1 ? Infinity : 0));
  await expect(scanHolders(rejected, newHolderState('0x1::a::A'), io((s) => { saved = JSON.stringify(s); }))).rejects.toThrow('--fresh');
  expect(calls).toBe(3);
  expect((JSON.parse(saved) as HolderState).objects).toBe(3);
});

test('отказ реже 20 раз подряд обход не останавливает', async () => {
  let attempts = 0;
  const result = await scanHolders(reader(() => ++attempts < 20), newHolderState('0x1::a::A'), io());
  expect(result.objects).toBe(6);
});

test('страницы запрашиваются не чаще заданного промежутка', async () => {
  vi.useFakeTimers();
  const pauses: number[] = [];
  await scanHolders(reader(), newHolderState('0x1::a::A'), { sleep: async (ms) => { pauses.push(ms); }, save: () => {}, gapMs: 300 });
  expect(pauses).toEqual([300, 300]);
});

test('без Redis не пишем и говорим об этом; с Redis — ключ holders:<coinType> на 60 дней', async () => {
  const result = { top: [], objects: 0, stamp: { source: 'Sui GraphQL', at: '2026-12-22T00:00:00Z' } };
  expect(await publishHolders(null, '0x1::a::A', result)).toContain('в Redis не записано');
  const set = vi.fn(async () => {});
  await publishHolders({ set } as unknown as Store, '0x1::a::A', result);
  expect(set).toHaveBeenCalledWith('holders:0x1::a::A', JSON.stringify(result), 5_184_000);
});
