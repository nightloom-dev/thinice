import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { entryTiming, readLiquidity } from '../../lib/liquidity.ts';
import type { Candle, MarketData, Pool } from '../../src/contracts/market.ts';

const NOW = '2026-12-22T12:30:00.000Z';
const HOUR = 3_600_000;

/** Свеча, начавшаяся `ago` часов до часа 12:00. */
const candle = (ago: number, close: number, low = close, high = close): Candle => ({
  at: new Date(Date.parse('2026-12-22T12:00:00Z') - ago * HOUR).toISOString(),
  open: close, high, low, close,
});
/** Сутки ровной цены 100, диапазон low..high задан свечой 10 часов назад, последняя цена — close. */
const day = (close: number, low: number, high: number) =>
  Array.from({ length: 24 }, (_, ago) =>
    ago === 0 ? candle(0, close) : ago === 10 ? candle(10, 100, low, high) : candle(ago, 100),
  );

const pool = (address: string, over: Partial<Pool> = {}): Pool => ({
  address, dex: 'cetus', pair: 'LOFI / SUI', feePct: 0.25, tvlUsd: 1000, volume24hUsd: 0,
  createdAt: '2026-01-01T00:00:00Z', ...over,
});
const market = (pools: Pool[], candles: Candle[] = day(100, 90, 110)) => ({
  pools: vi.fn<MarketData['pools']>().mockResolvedValue(pools),
  candles: vi.fn<MarketData['candles']>().mockResolvedValue(candles),
  search: vi.fn<MarketData['search']>(),
  priceUsd: vi.fn<MarketData['priceUsd']>(),
});

beforeEach(() => vi.useFakeTimers({ now: new Date(NOW) }));
afterEach(() => vi.useRealTimers());

test.each([
  ['ровно верхние 3% и ровно +25%', 125, 28, 128, 'warn'],
  ['чуть ниже верхних 3%', 125, 28, 128.1, 'ok'],
  ['рост чуть меньше 25%', 124.9, 28, 126, 'ok'],
])('вход на пике: %s', (_, close, low, high, status) => {
  expect(entryTiming(day(close, low, high), NOW).check.status).toBe(status);
});

test('цифры входа: диапазоны 24ч и 7д, изменение за 4ч; порядок свечей любой, будущее не видно', () => {
  const candles = [...day(125, 75, 175), candle(48, 100, 25, 225), candle(-1, 999)].reverse();
  expect(entryTiming(candles, NOW)).toMatchObject({ range24hPct: 50, range7dPct: 50, change4hPct: 25 });
  expect(entryTiming(candles, NOW).check).toMatchObject({ id: 'entry', status: 'ok' });
});

test('изменение за 4ч: пустой час не сдвигает опорную цену', () => {
  const candles = day(130, 90, 140).filter((c) => c.at !== candle(4, 0).at);
  candles[candles.findIndex((c) => c.at === candle(5, 0).at)] = candle(5, 104);
  expect(entryTiming(candles, NOW).change4hPct).toBe(25);
});

test.each([
  ['свечей нет', []],
  ['токену меньше суток', day(125, 28, 128).slice(0, 23)],
  ['за сутки нет сделок', [candle(40, 100), candle(30, 100)]],
])('unknown с причиной: %s', (_, candles) => {
  const entry = entryTiming(candles, NOW);
  expect(entry).toMatchObject({ range24hPct: null, range7dPct: null, change4hPct: null });
  expect(entry.check.status).toBe('unknown');
  expect(entry.check.detail).not.toBe('');
});

test('главный пул — самый глубокий, первый — самый старый, TVL — сумма, свечи из главного', async () => {
  const m = market([
    pool('new', { createdAt: '2026-05-01T00:00:00Z', tvlUsd: 10 }),
    pool('deep', { tvlUsd: 5000 }),
    pool('old', { createdAt: '2025-03-01T00:00:00Z', tvlUsd: 100 }),
  ]);
  const report = await readLiquidity(m, '0x1::a::A');
  expect(report).toMatchObject({ mainPool: 'deep', firstPool: 'old', tvlUsd: 5110, stamp: { at: NOW } });
  expect(report.pools).toHaveLength(3);
  expect(report.entry.check.status).toBe('ok');
  expect(m.candles).toHaveBeenCalledWith('deep', { coinType: '0x1::a::A', limit: 168 });
});

test('у одного из пулов нет даты — первый пул неизвестен', async () => {
  const m = market([pool('dated'), pool('undated', { createdAt: null })]);
  expect((await readLiquidity(m, '0x1::a::A')).firstPool).toBeNull();
});

test.each([
  [0.99, 'ok'],
  [1, 'warn'],
  [null, 'unknown'],
])('комиссия главного пула %s — %s', async (feePct, status) => {
  const report = await readLiquidity(market([pool('a', { feePct })]), '0x1::a::A');
  expect(report.feeCheck).toMatchObject({ id: 'pool_fee', status });
});

test('нет пулов — отчёт без главного пула, свечи не запрашиваем', async () => {
  const m = market([]);
  const report = await readLiquidity(m, '0x1::a::A');
  expect(report).toMatchObject({ pools: [], mainPool: null, firstPool: null, tvlUsd: 0 });
  expect(report.feeCheck.status).toBe('unknown');
  expect(report.entry.check.status).toBe('unknown');
  expect(m.candles).not.toHaveBeenCalled();
});

test('сбой источника — unknown, а не исключение', async () => {
  const noPools = market([]);
  noPools.pools.mockRejectedValue(new Error('429'));
  const down = await readLiquidity(noPools, '0x1::a::A');
  expect([down.feeCheck.status, down.entry.check.status]).toEqual(['unknown', 'unknown']);

  const noCandles = market([pool('a')]);
  noCandles.candles.mockRejectedValue(new Error('429'));
  const partial = await readLiquidity(noCandles, '0x1::a::A');
  expect([partial.feeCheck.status, partial.entry.check.status]).toEqual(['ok', 'unknown']);
});
