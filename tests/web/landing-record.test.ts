// Скрипт записи кошелька для «You’re rich, on paper»: настоящий record.mjs, поддельные только сеть, пауза и диск.
import { readFileSync, writeFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

vi.mock('node:fs', async (original) => ({ ...(await original<typeof import('node:fs')>()), writeFileSync: vi.fn() }));

/** Кривая: 100 монет — $100, 200 — $150, 300 — $175, дальше сетки нет. Знаков у монет два. */
const sell = [{ tokens: 100, usd: 100 }, { tokens: 200, usd: 150 }, { tokens: 300, usd: 175 }];
const coins = (n: number) => String(n * 100);
interface Coin { hand: number; paper?: number; groups?: number[]; kind?: 'linked' | 'creator'; tvlUsd?: number; decimals?: number | null; sell?: typeof sell; unknown?: string }
let asked: { route: string; coin: string; at: number }[] = [];

/** Запускает скрипт на кошельке из этих монет, в каждой позиции по 100 монет. Возвращает записанное. */
async function record(wallet: Record<string, Coin>) {
  const list = Object.entries(wallet).map(([symbol, coin]) => ({ coinType: `0x1::a::${symbol}`, symbol, amount: coins(100), paperUsd: coin.paper ?? 100, handUsd: coin.hand, note: null }));
  const sum = (of: 'paperUsd' | 'handUsd') => list.reduce((total, coin) => total + coin[of], 0);
  vi.stubGlobal('fetch', async (url: URL) => {
    const route = url.pathname.replace('/api/', ''), coin = url.searchParams.get('type')?.split('::')[2] ?? '';
    asked.push({ route, coin, at: Date.now() });
    if (route === 'wallet') return Response.json({ address: url.searchParams.get('address'), paperUsd: sum('paperUsd'), handUsd: sum('handUsd'), positions: list, unpriced: [{}, {}], trades: [{}], stamp: { source: 's', at: 'now' } });
    const { groups = [], kind = 'creator', tvlUsd = 100, decimals = 2, unknown, ...own } = wallet[coin]!;
    return Response.json({
      clusters: { check: { status: unknown ? 'unknown' : 'ok', detail: unknown ?? '' }, clusters: groups.map((n) => ({ kind, tokens: coins(n) })) },
      token: { rights: { token: { decimals } }, liquidity: { tvlUsd, feeCheck: { status: 'unknown', detail: 'GeckoTerminal is unavailable' } } },
      curve: { buy: [], sell: own.sell ?? sell },
    }[route]);
  });
  vi.resetModules();
  let done = false;
  const run = import('../../components/landing/record.mjs').finally(() => { done = true; });
  run.catch(() => {});
  while (!done) {
    await vi.advanceTimersByTimeAsync(1000);
    await new Promise(setImmediate);
  }
  await run;
  const [[file, body]] = vi.mocked(writeFileSync).mock.calls as [[URL, string]];
  expect(file.pathname).toMatch(/components\/landing\/wallet\.json$/);
  return JSON.parse(body) as { handUsd: number; lastUsd: number; atMost: boolean; unpriced: number; positions: { symbol: string; lastUsd?: number; atMost?: boolean }[] };
}
const last = ({ positions }: Awaited<ReturnType<typeof record>>) => Object.fromEntries(positions.map(({ symbol, lastUsd, atMost }) => [symbol, [lastUsd, atMost]]));
const routes = (coin: string) => asked.filter((request) => request.coin === coin).map(({ route }) => route);

const argv = process.argv;
beforeEach(() => {
  asked = [];
  vi.mocked(writeFileSync).mockClear();
  vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] });
  process.argv = ['node', 'record.mjs', 'http://localhost:1'];
});
afterEach(() => {
  process.argv = argv;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('вторая сумма — после самой тяжёлой группы: по кривой, а за её сеткой — предел, и тогда итог тоже предел', async () => {
  // IN: S(100 + 100) − S(100) = 50. OUT: 10,000 монет в сетку не входят, все пулы дадут за них не больше 175 + 100, на сотню — 2.75.
  const written = await record({ IN: { hand: 90, groups: [100, 7] }, OUT: { hand: 80, groups: [10_000] } });
  expect(last(written)).toEqual({ IN: [50, undefined], OUT: [3, true] });
  expect(written).toMatchObject({ handUsd: 170, lastUsd: 53, atMost: true, unpriced: 2 });
  expect(routes('IN')).toEqual(['clusters', 'token', 'curve']);
});

test('предела нет ни у одной монеты — итог точный', async () => {
  expect(await record({ IN: { hand: 90, groups: [100] } })).toMatchObject({ lastUsd: 50, atMost: false });
});

test('связанные кошельки проверены не до конца — сумма за найденными становится пределом; у создателя и при полной проверке — точная', async () => {
  const unknown = 'Only a part of the early buyers was checked';
  const written = await record({
    PART: { hand: 90, groups: [100], kind: 'linked', unknown }, FULL: { hand: 90, groups: [100], kind: 'linked' }, TEAM: { hand: 90, groups: [100], unknown },
  });
  expect(last(written)).toEqual({ PART: [51, true], FULL: [50, undefined], TEAM: [50, undefined] });
  expect(written).toMatchObject({ lastUsd: 151, atMost: true });
});

test('групп нет, в них 0 монет или это лаунчпад — сумма прежняя, кривую и пулы не спрашиваем', async () => {
  const launchpad = readFileSync('lib/clusters.ts', 'utf8').match(/data\.launchpad\) return empty\('(.*?)'/)![1]!;
  const written = await record({ NONE: { hand: 90 }, EMPTY: { hand: 80, groups: [0, 0] }, PAD: { hand: 70, unknown: launchpad } });
  expect(last(written)).toEqual({ NONE: [90, undefined], EMPTY: [80, undefined], PAD: [70, undefined] });
  expect(written).toMatchObject({ lastUsd: 240, atMost: false });
  for (const coin of ['NONE', 'EMPTY', 'PAD']) expect(routes(coin)).toEqual(['clusters']);
});

test('берём меньшее: кривая дала больше котировки или не ответила — остаётся сумма «first»', async () => {
  const written = await record({ MORE: { hand: 40, groups: [100] }, BLANK: { hand: 60, groups: [100], sell: [] } });
  expect(last(written)).toEqual({ MORE: [40, undefined], BLANK: [60, undefined] });
});

test('монета тоньше 1% полосы: о ней не спрашиваем, второй суммы в записи нет, в итог идёт первая', async () => {
  const written = await record({ BIG: { hand: 900, paper: 1000, groups: [100] }, THIN: { hand: 5, paper: 9, groups: [100] } });
  expect(last(written)).toEqual({ BIG: [50, undefined], THIN: [undefined, undefined] });
  expect(written.lastUsd).toBe(55);
  expect(routes('THIN')).toEqual([]);
});

test('монеты — по одной, между ними 15 с', async () => {
  await record({ A: { hand: 90, groups: [100] }, B: { hand: 90, groups: [100] } });
  expect(asked.map(({ route, coin }) => route + coin)).toEqual(['wallet', 'clustersA', 'tokenA', 'curveA', 'clustersB', 'tokenB', 'curveB']);
  const at = (i: number) => asked[i]!.at;
  expect(at(1) - at(0)).toBeGreaterThanOrEqual(15_000);
  expect(at(4) - at(3)).toBeGreaterThanOrEqual(15_000);
});

test.each<[string, Coin, RegExp]>([
  ['денег в пулах 0', { hand: 90, groups: [10_000], tvlUsd: 0 }, /BAD: no money in the pools: GeckoTerminal is unavailable\. Not written/],
  ['число знаков не пришло', { hand: 90, groups: [100], decimals: null }, /BAD: decimals are not read\. Not written/],
  ['группы не искали: пулы не прочитались', { hand: 90, unknown: 'The first pool of the coin is unknown' }, /BAD: The first pool of the coin is unknown\. Not written/],
])('источник отказал — скрипт падает и файл не пишет: %s', async (_, bad, says) => {
  await expect(record({ GOOD: { hand: 90, groups: [100] }, BAD: bad })).rejects.toThrow(says);
  expect(writeFileSync).not.toHaveBeenCalled();
});
