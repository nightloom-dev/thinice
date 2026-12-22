import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { entryTiming } from '../../lib/liquidity.ts';
import { UpstreamError } from '../../lib/market/retry.ts';
import { createSuiReader } from '../../lib/sui.ts';
import { readTrade } from '../../lib/wallet.ts';
import type { Candle, MarketData, Quoter } from '../../src/contracts/market.ts';
import fixture from '../fixtures/geckoterminal/pools.json' with { type: 'json' };
import recorded from '../fixtures/sui/wallet/trade.json' with { type: 'json' };

// A LOFI buy for 712 SUI that moved the pool by 5.08%.
const BUY = 'Ebj7KS2cqgf5xjUp3dQci7qKVmoFxnvHCmX32ft1ekMk';
const NOT_SWAP = 'HuBRzBL8c25EdSEpy7X319afFGrtkRsVeQL9v5wwDurQ';

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse(recorded.recordedAt) });
  vi.stubGlobal('fetch', async (_url: unknown, init: { body: string }) => {
    const { query, variables } = JSON.parse(init.body);
    const hit = recorded.responses.find((r) => r.query === query && JSON.stringify(r.variables) === JSON.stringify(variables));
    if (!hit) throw new Error(`not recorded: ${query.slice(0, 80)}`);
    return Response.json({ data: hit.data });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** All coins cost $2 and the candles are flat: no peak and no pools to overpay for. */
const market: MarketData = {
  candles: async (_pool: string, o: { before?: string; limit: number }) => {
    const end = Math.floor((Date.parse(o.before!) - 1) / 3_600_000) * 3_600_000;
    return Array.from({ length: o.limit }, (_, i): Candle =>
      ({ at: new Date(end - (o.limit - 1 - i) * 3_600_000).toISOString(), open: 2, high: 2, low: 2, close: 2 }));
  },
  pools: async () => [],
  priceUsd: async () => ({}),
} as unknown as MarketData;

const read = (digest: string, source = market) => readTrade({
  sui: createSuiReader({ url: 'http://sui.test' }),
  market: source,
  quoter: {} as Quoter,
  entryTiming,
}, digest);

test("a trade with a diagnosis: only its own diagnoses, the sender's history ends with it", async () => {
  const report = (await read(BUY))!;
  expect(report).toMatchObject({
    digest: BUY,
    sender: '0xee7a42f79ca4156425974e46de28eea033f653d9697000ba144ab33a0776148b',
    at: '2026-10-21T21:14:08.466Z',
    swap: { symbol: 'LOFI', side: 'buy' },
    unchecked: ['overpaid_pool'], // the source knows no pools, so there is nothing to compare the fee with
  });
  expect(report.swap!.usd).toBeCloseTo((712_007_602_100 / 1e9) * 2, 6);
  expect(report.diagnoses.map((d) => [d.kind, d.digest])).toEqual([['thin_ice', BUY]]);
  expect(report.stamp.checkpoint).toBeGreaterThan(0);
});

test('the trade is less than a day old: FOMO is not checked, thin ice is computed', async () => {
  vi.setSystemTime(Date.parse('2026-10-22T01:00:00Z'));
  const report = (await read(BUY))!;
  expect(report.diagnoses.map((d) => d.kind)).toEqual(['thin_ice']);
  expect(report.unchecked).toEqual(['fomo', 'overpaid_pool']);
});

test("no candles: the diagnoses are in unchecked, not 'no mistakes'", async () => {
  const report = (await read(BUY, { ...market, candles: async () => [] } as MarketData))!;
  expect(report).toMatchObject({ swap: { usd: null }, diagnoses: [] });
  expect(report.unchecked).toEqual(expect.arrayContaining(['thin_ice', 'fomo']));
});

test('a trade without a diagnosis', async () => {
  const report = (await read(recorded.quiet))!;
  expect(report).toMatchObject({ swap: { symbol: 'DEEP', side: 'sell' }, diagnoses: [], unchecked: ['overpaid_pool'] });
  expect(report.swap!.usd).toBeGreaterThan(0);
});

test('not a swap: swap is null, the price source is not asked', async () => {
  const report = await read(NOT_SWAP, {} as MarketData);
  expect(report).toMatchObject({ digest: NOT_SWAP, swap: null, diagnoses: [], unchecked: [] });
});

test('a digest that does not exist gives null', async () => {
  expect(await read('11111111111111111111111111111111', {} as MarketData)).toBeNull();
});

test("the source failed and there is nothing to show: an error, not 'no diagnoses'", async () => {
  const fail = () => Promise.reject(new UpstreamError('429'));
  await expect(read(recorded.quiet, { ...market, pools: fail })).rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' });
});

// Candles only before the trade: the entry at the peak is visible, what happened to the price later is not.
test('entry at the peak without candles after the trade: FOMO is not checked', async () => {
  const candles = async (_pool: string, o: { coinType: string }) => Array.from({ length: 30 }, (_, i): Candle => {
    // Before the trade LOFI cost almost nothing, so the trade price is the peak; SUI is exactly $2.
    const price = o.coinType.endsWith('::LOFI') ? 1e-9 : 2;
    return { at: new Date(Date.parse('2026-10-21T20:00:00Z') - (29 - i) * 3_600_000).toISOString(), open: price, high: price, low: price, close: price };
  });
  const report = (await read(BUY, { ...market, candles } as MarketData))!;
  expect(report.diagnoses.map((d) => d.kind)).not.toContain('fomo');
  expect(report.unchecked).toContain('fomo');
});

test('the fee of a noticeable pool of the pair is unknown: overpaying is not checked', async () => {
  // The fee is the tail of the name, as in GeckoTerminal; the main pool LOFI / SUI (Turbos) has no tail.
  const pools = async () => fixture.data.map(({ attributes: a }) => {
    const fee = / ([\d.]+)%$/.exec(a.name);
    return { address: a.address, pair: a.name.replace(/ [\d.]+%$/, ''), tvlUsd: Number(a.reserve_in_usd), feePct: fee ? Number(fee[1]) : null };
  });
  const report = (await read(BUY, { ...market, pools } as unknown as MarketData))!;
  expect(report.unchecked).toContain('overpaid_pool');
});

/** A source that counts candle requests for the coin of the trade (not for the SUI rate). */
function counting(candles = market.candles) {
  const asked: string[] = [];
  const source = { ...market, candles: (pool: string, o: Parameters<MarketData['candles']>[1]) => {
    if (!o.coinType.endsWith('::sui::SUI')) asked.push(pool);
    return candles(pool, o);
  } };
  return { asked, source };
}
const T = Date.parse('2026-10-21T21:14:08.466Z');

test('detail of a buy on Cetus: price, upward move and candles on both sides of the trade', async () => {
  const { asked, source } = counting();
  const { detail, swap } = (await read(BUY, source))!;
  expect(detail!.movedPct).toBeGreaterThan(5);
  expect(detail!.tokens * detail!.priceUsd).toBeCloseTo(swap!.usd!, -1);
  expect(detail!.poolFeePct).toBeNull(); // the source knows no pools
  const times = detail!.candles.map((c) => Date.parse(c.at));
  expect(times).toEqual([...times].sort((a, b) => a - b));
  expect(times[0]).toBeLessThan(T - 23 * 3_600_000);
  expect(times[0]).toBeGreaterThanOrEqual(T - 24 * 3_600_000);
  expect(times.at(-1)).toBeGreaterThan(T + 23 * 3_600_000);
  expect(times.at(-1)).toBeLessThanOrEqual(T + 24 * 3_600_000);
  expect(asked).toHaveLength(1); // the same candles as for FOMO
});

test('detail of a sale and of a fresh buy: the candles of the coin take one request', async () => {
  const sale = counting();
  const sold = (await read(recorded.quiet, sale.source))!;
  expect(sold.detail!.movedPct).toBeLessThan(0);
  expect(sold.detail!.candles.length).toBeGreaterThan(0);
  expect(sale.asked).toHaveLength(1);

  vi.setSystemTime(Date.parse('2026-10-22T01:00:00Z'));
  const fresh = counting();
  expect((await read(BUY, fresh.source))!.detail!.candles.length).toBeGreaterThan(0);
  expect(fresh.asked).toHaveLength(1);
});

test('no candles for the coin: candles is empty, the breakdown is present', async () => {
  const { source } = counting(async () => { throw new UpstreamError('429'); });
  const sui = { ...source, candles: (pool: string, o: Parameters<MarketData['candles']>[1]) =>
    o.coinType.endsWith('::sui::SUI') ? market.candles(pool, o) : source.candles(pool, o) };
  const report = (await read(recorded.quiet, sui))!;
  expect(report.detail).toMatchObject({ candles: [] });
  expect(report.swap!.usd).toBeGreaterThan(0);
});

test('not a swap and price unknown: no detail', async () => {
  expect(await read(NOT_SWAP, {} as MarketData)).not.toHaveProperty('detail');
  expect(await read(BUY, { ...market, candles: async () => [] } as MarketData)).not.toHaveProperty('detail');
});
