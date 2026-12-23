import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { entryTiming } from '../../lib/liquidity.ts';
import { UpstreamError } from '../../lib/market/retry.ts';
import { createSuiReader } from '../../lib/sui.ts';
import { readTrade } from '../../lib/wallet.ts';
import type { Candle, MarketData, Quoter } from '../../src/contracts/market.ts';
import fixture from '../fixtures/geckoterminal/pools.json' with { type: 'json' };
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
    unchecked: ['overpaid_pool'], // пулов источник не знает: сравнить комиссию не с чем
  });
  expect(report.swap!.usd).toBeCloseTo((712_007_602_100 / 1e9) * 2, 6);
  expect(report.diagnoses.map((d) => [d.kind, d.digest])).toEqual([['thin_ice', BUY]]);
  expect(report.stamp.checkpoint).toBeGreaterThan(0);
});

test('сделке меньше суток: FOMO не проверен, thin ice посчитан', async () => {
  vi.setSystemTime(Date.parse('2026-10-22T01:00:00Z'));
  const report = (await read(BUY))!;
  expect(report.diagnoses.map((d) => d.kind)).toEqual(['thin_ice']);
  expect(report.unchecked).toEqual(['fomo', 'overpaid_pool']);
});

test('свечей нет: диагнозы в unchecked, а не «ошибок нет»', async () => {
  const report = (await read(BUY, { ...market, candles: async () => [] } as MarketData))!;
  expect(report).toMatchObject({ swap: { usd: null }, diagnoses: [] });
  expect(report.unchecked).toEqual(expect.arrayContaining(['thin_ice', 'fomo']));
});

test('сделка без диагноза', async () => {
  const report = (await read(recorded.quiet))!;
  expect(report).toMatchObject({ swap: { symbol: 'DEEP', side: 'sell' }, diagnoses: [], unchecked: ['overpaid_pool'] });
  expect(report.swap!.usd).toBeGreaterThan(0);
});

test('не обмен: swap null, источник цен не спрашиваем', async () => {
  const report = await read(NOT_SWAP, {} as MarketData);
  expect(report).toMatchObject({ digest: NOT_SWAP, swap: null, diagnoses: [], unchecked: [] });
});

test('несуществующий digest — null', async () => {
  expect(await read('11111111111111111111111111111111', {} as MarketData)).toBeNull();
});

test('источник отказал и показать нечего — ошибка, а не «диагнозов нет»', async () => {
  const fail = () => Promise.reject(new UpstreamError('429'));
  await expect(read(recorded.quiet, { ...market, pools: fail })).rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' });
});

// Свечи только до сделки: вход на пике виден, а что стало с ценой дальше — нет.
test('вход на пике без свечей после сделки: FOMO не проверен', async () => {
  const candles = async (_pool: string, o: { coinType: string }) => Array.from({ length: 30 }, (_, i): Candle => {
    // LOFI до сделки стоил почти ноль, так что цена сделки — пик; SUI ровно по $2.
    const price = o.coinType.endsWith('::LOFI') ? 1e-9 : 2;
    return { at: new Date(Date.parse('2026-10-21T20:00:00Z') - (29 - i) * 3_600_000).toISOString(), open: price, high: price, low: price, close: price };
  });
  const report = (await read(BUY, { ...market, candles } as MarketData))!;
  expect(report.diagnoses.map((d) => d.kind)).not.toContain('fomo');
  expect(report.unchecked).toContain('fomo');
});

test('у заметного пула пары комиссия неизвестна: переплата не проверена', async () => {
  // Комиссия — хвост имени, как у GeckoTerminal; у главного пула LOFI / SUI (Turbos) хвоста нет.
  const pools = async () => fixture.data.map(({ attributes: a }) => {
    const fee = / ([\d.]+)%$/.exec(a.name);
    return { address: a.address, pair: a.name.replace(/ [\d.]+%$/, ''), tvlUsd: Number(a.reserve_in_usd), feePct: fee ? Number(fee[1]) : null };
  });
  const report = (await read(BUY, { ...market, pools } as unknown as MarketData))!;
  expect(report.unchecked).toContain('overpaid_pool');
});

/** Источник, считающий запросы свечей монеты сделки (не курса SUI). */
function counting(candles = market.candles) {
  const asked: string[] = [];
  const source = { ...market, candles: (pool: string, o: Parameters<MarketData['candles']>[1]) => {
    if (!o.coinType.endsWith('::sui::SUI')) asked.push(pool);
    return candles(pool, o);
  } };
  return { asked, source };
}
const T = Date.parse('2026-10-21T21:14:08.466Z');

test('detail покупки в Cetus: цена, сдвиг вверх и свечи по обе стороны сделки', async () => {
  const { asked, source } = counting();
  const { detail, swap } = (await read(BUY, source))!;
  expect(detail!.movedPct).toBeGreaterThan(5);
  expect(detail!.tokens * detail!.priceUsd).toBeCloseTo(swap!.usd!, -1);
  expect(detail!.poolFeePct).toBeNull(); // пулов источник не знает
  const times = detail!.candles.map((c) => Date.parse(c.at));
  expect(times).toEqual([...times].sort((a, b) => a - b));
  expect(times[0]).toBeLessThan(T - 23 * 3_600_000);
  expect(times[0]).toBeGreaterThanOrEqual(T - 24 * 3_600_000);
  expect(times.at(-1)).toBeGreaterThan(T + 23 * 3_600_000);
  expect(times.at(-1)).toBeLessThanOrEqual(T + 24 * 3_600_000);
  expect(asked).toHaveLength(1); // те же свечи, что для FOMO
});

test('detail продажи и свежей покупки: свечи монеты одним запросом', async () => {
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

test('свечи монеты не отдали: candles пуст, разбор есть', async () => {
  const { source } = counting(async () => { throw new UpstreamError('429'); });
  const sui = { ...source, candles: (pool: string, o: Parameters<MarketData['candles']>[1]) =>
    o.coinType.endsWith('::sui::SUI') ? market.candles(pool, o) : source.candles(pool, o) };
  const report = (await read(recorded.quiet, sui))!;
  expect(report.detail).toMatchObject({ candles: [] });
  expect(report.swap!.usd).toBeGreaterThan(0);
});

test('не обмен и цена неизвестна: detail нет', async () => {
  expect(await read(NOT_SWAP, {} as MarketData)).not.toHaveProperty('detail');
  expect(await read(BUY, { ...market, candles: async () => [] } as MarketData)).not.toHaveProperty('detail');
});
