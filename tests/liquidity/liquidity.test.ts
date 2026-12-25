import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { entryTiming, readLiquidity } from '../../lib/liquidity.ts';
import { createMarketData } from '../../lib/market.ts';
import type { Candle, MarketData, Pool } from '../../src/contracts/market.ts';
import recordedCandles from '../fixtures/geckoterminal/candles.json' with { type: 'json' };
import lofi from '../fixtures/geckoterminal/pools.json' with { type: 'json' };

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
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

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

test.each([
  [95, 90, 110, 'Price is at 25% of its 24-hour range (0% is the low, 100% is the high), down 5.0% in 4 hours'],
  [110, 90, 110, 'Price is at the top of its 24-hour range, up 10.0% in 4 hours'],
  [100, 100, 100, 'Price has not moved in 24 hours, flat in 4 hours'],
])('момент входа словами: close %d, low %d, high %d', (close, low, high, detail) => {
  expect(entryTiming(day(close, low, high), NOW).check.detail).toBe(detail);
});

test('изменение за 4ч: пустой час не сдвигает опорную цену', () => {
  const candles = day(130, 90, 140).filter((c) => c.at !== candle(4, 0).at);
  candles[candles.findIndex((c) => c.at === candle(5, 0).at)] = candle(5, 104);
  expect(entryTiming(candles, NOW).change4hPct).toBe(25);
});

// Час 12:00 на `at` ещё не закончился: его close, high и low — будущее сделки (ADR-0013).
test.each([
  ['по 100 в 12:01 до пампа', '12:01', 100, candle(0, 141, 100, 141), 'ok', 0],
  ['на вершине 141 в 12:20 перед падением', '12:20', 141, candle(0, 100, 100, 141), 'warn', 41],
])('прошлая сделка с ценой: %s', (_, time, price, hour, status, change4hPct) => {
  const candles = Array.from({ length: 30 }, (_, ago) => (ago === 0 ? hour : candle(ago, 100, 90, 110)));
  const entry = entryTiming(candles, `2026-12-22T${time}:00.000Z`, price);
  expect(entry.check.status).toBe(status);
  expect(entry.change4hPct).toBe(change4hPct);
  expect(entry.range7dPct).toBe(entry.range24hPct);
  expect(entry.range24hPct).toBeCloseTo(((price - 90) / (Math.max(price, 110) - 90)) * 100);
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

test('сделок нет ни у одного: главный пул — самый глубокий, первый — самый старый, TVL — сумма, свечи из главного', async () => {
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

/** Пул, как его отдаёт GeckoTerminal. */
const raw = (address: string, dex: string, name: string, tvl: string, h24?: string | null) => ({
  attributes: { address, name, reserve_in_usd: tvl, volume_usd: { h24 }, pool_created_at: '2026-01-01T00:00:00Z' },
  relationships: { dex: { data: { id: dex } } },
});
/** Отчёт по сырому ответу источника и пул, у которого спросили свечи. */
async function fromRaw(data: unknown[]) {
  let asked: string | undefined;
  vi.stubGlobal('fetch', async (url: string) => {
    asked = /pools\/(\w+)\/ohlcv/.exec(url)?.[1] ?? asked;
    return Response.json(url.includes('/ohlcv/') ? recordedCandles : { data });
  });
  return { report: await readLiquidity(createMarketData({ baseUrl: 'https://gt.test' }), '0x1::a::A'), asked: () => asked };
}

test('крупный пул без сделок проигрывает живому поменьше: числа NAVX 2026-12-24', async () => {
  const { report, asked } = await fromRaw([
    raw('dead', 'bluefin', 'NAVX / USDC 0.001%', '251939', '0.0'),
    raw('live', 'cetus', 'NAVX / SUI 0.25%', '79249', '8623'),
  ]);
  expect(report).toMatchObject({ mainPool: 'live', tvlUsd: 331_188 });
  expect(report.feeCheck).toMatchObject({ status: 'ok', detail: 'Main pool (cetus) fee is 0.25%' });
  expect(asked()).toBe('live');
});

test.each([
  ['почти пустой оборот крупного пула не спасает', '10', 'live'],
  ['оборота нет в ответе', undefined, 'live'],
  ['оборот null', null, 'live'],
  ['прочерк вместо оборота', '-', 'live'],
  ['меньшее из TVL и оборота равно — решает TVL', '900', 'big'],
])('главный пул: %s', async (_, h24, main) => {
  const pools = [raw('small', 'cetus', 'A / SUI', '50', '100000'), raw('big', 'cetus', 'A / SUI', '500000', h24), raw('live', 'cetus', 'A / SUI', '900', '1000')];
  expect((await fromRaw(pools)).report.mainPool).toBe(main);
  expect((await fromRaw(pools.reverse())).report.mainPool).toBe(main);
});

test('LOFI: главный пул прежний — и самый крупный, и живой', async () => {
  const { report } = await fromRaw(lofi.data);
  expect(report.mainPool).toBe('0xd6147f5f50e2f9f593557e497c9ee0f2387652e2a4ad73ee28bd0bdef5e3f51d');
});

test('у одного из пулов нет даты — первый пул неизвестен', async () => {
  const m = market([pool('dated'), pool('undated', { createdAt: null })]);
  expect((await readLiquidity(m, '0x1::a::A')).firstPool).toBeNull();
});

/** Нода отвечает по адресу из запроса: дата первой транзакции пула; нет в списке — пул ей неизвестен. */
const chain = (dates: Record<string, string>) => ({
  batch: async <I, T>(items: I[], fragment: (item: I) => string) => items.map((item) => {
    const address = /affectedObject:"(\w+)"/.exec(fragment(item))![1]!;
    return { nodes: address in dates ? [{ effects: { timestamp: dates[address] } }] : [] } as T;
  }),
});

test('дату пула берём из сети: источник не знает её или знает позже настоящей (ADR-0020)', async () => {
  const pools = [pool('late', { createdAt: '2025-02-01T00:00:00Z' }), pool('undated', { createdAt: null })];
  const dates = { late: '2025-01-31T14:00:00Z', undated: '2024-10-14T04:17:36Z' };
  const report = await readLiquidity(market(pools), '0x1::a::A', chain(dates));
  expect(report.firstPool).toBe('undated');
  expect(report.pools.map((p) => p.createdAt)).toEqual([dates.late, dates.undated]);
});

test.each([
  ['сеть не знает пул', chain({ dated: '2025-01-01T00:00:00Z' })],
  ['сеть не ответила', { batch: () => Promise.reject(new Error('down')) }],
])('%s — остаётся дата источника, а без неё первый пул неизвестен', async (_, sui) => {
  const undated = market([pool('dated'), pool('undated', { createdAt: null })]);
  expect((await readLiquidity(undated, '0x1::a::A', sui)).firstPool).toBeNull();
  const known = market([pool('dated'), pool('old', { createdAt: '2024-01-01T00:00:00Z' })]);
  expect((await readLiquidity(known, '0x1::a::A', sui)).firstPool).toBe('old');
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

test('candles — свечи главного пула за 7 дней по возрастанию, источник спрошен один раз', async () => {
  const hours = [candle(0, 100), candle(200, 100), candle(48, 100), candle(1, 100)];
  const m = market([pool('a')], hours);
  const report = await readLiquidity(m, '0x1::a::A');
  expect(report.candles).toEqual([candle(48, 100), candle(1, 100), candle(0, 100)]);
  expect(m.candles).toHaveBeenCalledTimes(1);
});

test('отказ свечей — поля candles нет, пулы и tvlUsd на месте', async () => {
  const m = market([pool('a')]);
  m.candles.mockRejectedValue(new Error('429'));
  const report = await readLiquidity(m, '0x1::a::A');
  expect(report).not.toHaveProperty('candles');
  expect(report).toMatchObject({ tvlUsd: 1000, pools: [{ address: 'a' }] });
});
