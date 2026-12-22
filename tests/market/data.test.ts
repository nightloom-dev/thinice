import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMarketData } from '../../lib/market.ts';

const LOFI = '0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503::LOFI::LOFI';
const BASE = 'https://gt.test/api/v2';
const recorded = (name: string) =>
  readFileSync(new URL(`../fixtures/geckoterminal/${name}.json`, import.meta.url), 'utf8');

interface Recorded {
  attributes: { reserve_in_usd: string; pool_created_at: string };
  relationships: Record<'base_token' | 'quote_token', { data: { id: string } }>;
}

const market = createMarketData({ baseUrl: BASE });
const fetchMock = vi.fn<typeof fetch>();
const reply = (name: string, status = 200) =>
  fetchMock.mockImplementation(async () => new Response(recorded(name), { status }));
const requested = () => new URL(String(fetchMock.mock.calls[0]![0]));

beforeEach(() => vi.stubGlobal('fetch', fetchMock));
afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('MarketData', () => {
  it('отдаёт пулы с комиссией, ликвидностью и датой создания', async () => {
    reply('pools');
    const pools = await market.pools(LOFI);

    expect(requested().pathname).toBe(`/api/v2/networks/sui-network/tokens/${encodeURIComponent(LOFI)}/pools`);
    expect(pools).toHaveLength(20);
    expect(pools[1]).toEqual({
      address: '0xd6918afa64d432b84b48088d165b0dda0b7459463a7d66365f7ff890cae22d2d',
      dex: 'cetus',
      pair: 'LOFI / SUI',
      feePct: 0.25,
      tvlUsd: 23670.8173,
      volume24hUsd: 2664.5598786184,
      createdAt: '2024-11-22T23:12:51Z',
    });
    expect(pools[0]!.feePct).toBeNull(); // у источника комиссия Turbos не указана
  });

  it('отдаёт свечи по возрастанию времени и передаёт before и limit', async () => {
    reply('candles');
    const candles = await market.candles('0xpool', { before: '2026-12-22T00:00:00Z', limit: 5 });

    const times = candles.map((c) => c.at);
    expect(times).toHaveLength(5);
    expect(times).toEqual([...times].sort());
    expect(candles.at(-1)).toEqual({
      at: new Date(1797933600 * 1000).toISOString(),
      open: 0.004550383415482829,
      high: 0.004680616625276409,
      low: 0.004550383415482829,
      close: 0.00467238819698718,
    });
    expect(requested().searchParams.get('limit')).toBe('5');
    expect(requested().searchParams.get('before_timestamp')).toBe(String(Date.parse('2026-12-22T00:00:00Z') / 1000 - 1));
  });

  it('ищет монеты Sui по тикеру с ликвидностью и возрастом', async () => {
    reply('search');
    const hits = await market.search('lofi');

    expect(requested().searchParams.get('network')).toBe('sui-network');
    expect(hits[0]!.coinType).toBe(LOFI);
    expect(hits.every((h) => h.symbol.toLowerCase() === 'lofi')).toBe(true); // SUI из тех же пулов не попал
    const { data } = JSON.parse(recorded('search')) as { data: Recorded[] };
    const own = data.filter((p) =>
      [p.relationships.base_token, p.relationships.quote_token].some((t) => t.data.id === `sui-network_${LOFI}`),
    );
    expect(hits[0]!.liquidityUsd).toBeCloseTo(
      own.reduce((sum, p) => sum + Number(p.attributes.reserve_in_usd), 0),
    );
    expect(hits[0]!.createdAt).toBe(own.map((p) => p.attributes.pool_created_at).sort()[0]);
    expect(hits.map((h) => h.liquidityUsd)).toEqual(hits.map((h) => h.liquidityUsd).sort((a, b) => b - a));
  });

  it('не включает в цены монету без цены', async () => {
    reply('price');
    const nope = '0x1::nope::NOPE';
    expect(await market.priceUsd([LOFI, nope])).toEqual({
      [LOFI]: 0.00468061662527641,
      '0x2::sui::SUI': 0.553751,
    });

    reply('price-null');
    expect(await market.priceUsd([nope])).toEqual({});
  });

  it('спрашивает цены пачками по 30', async () => {
    reply('price');
    await market.priceUsd(Array.from({ length: 31 }, (_, i) => `0x${i}::a::A`));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('на неизвестную монету отдаёт пустой список', async () => {
    reply('not-found', 404);
    expect(await market.pools('0x1::nope::NOPE')).toEqual([]);
  });

  it('на 429 повторяет дважды, потом UPSTREAM_UNAVAILABLE', async () => {
    vi.useFakeTimers();
    reply('rate-limit', 429);
    const failed = expect(market.pools(LOFI)).rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' });
    await vi.runAllTimersAsync();
    await failed;
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('сбой сети и 500 — тоже UPSTREAM_UNAVAILABLE', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    await expect(market.pools(LOFI)).rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' });
    reply('not-found', 500);
    await expect(market.search('lofi')).rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' });
  });
});
