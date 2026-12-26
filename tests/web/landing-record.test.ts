// The recording script of the wallet for "You’re rich, on paper": the real record.mjs, only the network, the pause
// and the disk are fake.
import { readFileSync, writeFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

vi.mock('node:fs', async (original) => ({ ...(await original<typeof import('node:fs')>()), writeFileSync: vi.fn() }));

/** Curve: 100 coins are $100, 200 are $150, 300 are $175, nothing beyond that. The coins have two decimals. */
const sell = [{ tokens: 100, usd: 100 }, { tokens: 200, usd: 150 }, { tokens: 300, usd: 175 }];
const coins = (n: number) => String(n * 100);
interface Coin { hand: number; paper?: number; groups?: number[]; kind?: 'linked' | 'creator'; tvlUsd?: number; decimals?: number | null; sell?: typeof sell; unknown?: string }
let asked: { route: string; coin: string; at: number }[] = [];

/** Runs the script on a wallet of these coins, 100 coins in every position. Returns what was written. */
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

test('the second amount comes after the heaviest group: from the curve, and beyond its grid it is a bound, which makes the total a bound too', async () => {
  // IN: S(100 + 100) − S(100) = 50. OUT: 10,000 coins do not fit the grid, all pools give at most 175 + 100 for them,
  // which is 2.75 per hundred.
  const written = await record({ IN: { hand: 90, groups: [100, 7] }, OUT: { hand: 80, groups: [10_000] } });
  expect(last(written)).toEqual({ IN: [50, undefined], OUT: [3, true] });
  expect(written).toMatchObject({ handUsd: 170, lastUsd: 53, atMost: true, unpriced: 2 });
  expect(routes('IN')).toEqual(['clusters', 'token', 'curve']);
});

test('no coin has a bound: the total is exact', async () => {
  expect(await record({ IN: { hand: 90, groups: [100] } })).toMatchObject({ lastUsd: 50, atMost: false });
});

test('linked wallets are not fully checked: the amount behind the found ones becomes a bound; for the creator and for a complete check it is exact', async () => {
  const unknown = 'Only a part of the early buyers was checked';
  const written = await record({
    PART: { hand: 90, groups: [100], kind: 'linked', unknown }, FULL: { hand: 90, groups: [100], kind: 'linked' }, TEAM: { hand: 90, groups: [100], unknown },
  });
  expect(last(written)).toEqual({ PART: [51, true], FULL: [50, undefined], TEAM: [50, undefined] });
  expect(written).toMatchObject({ lastUsd: 151, atMost: true });
});

test('no groups, groups with 0 coins or a launchpad: the amount is unchanged, the curve and the pools are not requested', async () => {
  const launchpad = readFileSync('lib/clusters.ts', 'utf8').match(/data\.launchpad\) return empty\('(.*?)'/)![1]!;
  const written = await record({ NONE: { hand: 90 }, EMPTY: { hand: 80, groups: [0, 0] }, PAD: { hand: 70, unknown: launchpad } });
  expect(last(written)).toEqual({ NONE: [90, undefined], EMPTY: [80, undefined], PAD: [70, undefined] });
  expect(written).toMatchObject({ lastUsd: 240, atMost: false });
  for (const coin of ['NONE', 'EMPTY', 'PAD']) expect(routes(coin)).toEqual(['clusters']);
});

test("the smaller one is used: when the curve gave more than the quote or did not answer, the 'first' amount stays", async () => {
  const written = await record({ MORE: { hand: 40, groups: [100] }, BLANK: { hand: 60, groups: [100], sell: [] } });
  expect(last(written)).toEqual({ MORE: [40, undefined], BLANK: [60, undefined] });
});

test('a coin thinner than 1% of the bar is not asked about, has no second amount in the recording, and the first one goes into the total', async () => {
  const written = await record({ BIG: { hand: 900, paper: 1000, groups: [100] }, THIN: { hand: 5, paper: 9, groups: [100] } });
  expect(last(written)).toEqual({ BIG: [50, undefined], THIN: [undefined, undefined] });
  expect(written.lastUsd).toBe(55);
  expect(routes('THIN')).toEqual([]);
});

test('coins go one at a time, 15 s apart', async () => {
  await record({ A: { hand: 90, groups: [100] }, B: { hand: 90, groups: [100] } });
  expect(asked.map(({ route, coin }) => route + coin)).toEqual(['wallet', 'clustersA', 'tokenA', 'curveA', 'clustersB', 'tokenB', 'curveB']);
  const at = (i: number) => asked[i]!.at;
  expect(at(1) - at(0)).toBeGreaterThanOrEqual(15_000);
  expect(at(4) - at(3)).toBeGreaterThanOrEqual(15_000);
});

test.each<[string, Coin, RegExp]>([
  ['$0 in the pools', { hand: 90, groups: [10_000], tvlUsd: 0 }, /BAD: no money in the pools: GeckoTerminal is unavailable\. Not written/],
  ['decimals did not arrive', { hand: 90, groups: [100], decimals: null }, /BAD: decimals are not read\. Not written/],
  ['groups were not searched: pools were not read', { hand: 90, unknown: 'The first pool of the coin is unknown' }, /BAD: The first pool of the coin is unknown\. Not written/],
])('the source failed: the script crashes and writes no file: %s', async (_, bad, says) => {
  await expect(record({ GOOD: { hand: 90, groups: [100] }, BAD: bad })).rejects.toThrow(says);
  expect(writeFileSync).not.toHaveBeenCalled();
});
