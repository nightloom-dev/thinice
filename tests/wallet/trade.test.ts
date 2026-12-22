import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { entryTiming } from '../../lib/liquidity.ts';
import { UpstreamError } from '../../lib/market/retry.ts';
import { createSuiReader } from '../../lib/sui.ts';
import { readTrade } from '../../lib/wallet.ts';
import type { Candle, MarketData, Quoter } from '../../src/contracts/market.ts';
import recorded from '../fixtures/sui/wallet/trade.json' with { type: 'json' };

// Покупка LOFI за 712 SUI, сдвинувшая пул на 5.08%.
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

/** Все монеты по $2, свечи ровные: ни пика, ни пулов для переплаты. */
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

test('сделка с диагнозом: только её диагнозы, история отправителя кончается ею', async () => {
  const report = (await read(BUY))!;
  expect(report).toMatchObject({
    digest: BUY,
    sender: '0xee7a42f79ca4156425974e46de28eea033f653d9697000ba144ab33a0776148b',
    at: '2026-10-21T21:14:08.466Z',
    swap: { symbol: 'LOFI', side: 'buy' },
    thinIceMeasured: true,
  });
  expect(report.swap!.usd).toBeCloseTo((712_007_602_100 / 1e9) * 2, 6);
  expect(report.diagnoses.map((d) => [d.kind, d.digest])).toEqual([['thin_ice', BUY]]);
  expect(report.stamp.checkpoint).toBeGreaterThan(0);
});

test('сделка без диагноза', async () => {
  const report = (await read(recorded.quiet))!;
  expect(report).toMatchObject({ swap: { symbol: 'DEEP', side: 'sell' }, diagnoses: [], thinIceMeasured: true });
  expect(report.swap!.usd).toBeGreaterThan(0);
});

test('не обмен: swap null, источник цен не спрашиваем', async () => {
  const report = await read(NOT_SWAP, {} as MarketData);
  expect(report).toMatchObject({ digest: NOT_SWAP, swap: null, diagnoses: [], thinIceMeasured: false });
});

test('несуществующий digest — null', async () => {
  expect(await read('11111111111111111111111111111111', {} as MarketData)).toBeNull();
});

test('источник отказал и показать нечего — ошибка, а не «диагнозов нет»', async () => {
  const fail = () => Promise.reject(new UpstreamError('429'));
  await expect(read(recorded.quiet, { ...market, pools: fail })).rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' });
});
