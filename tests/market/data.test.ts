import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMarketData } from '../../lib/market.ts';

const LOFI = '0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503::LOFI::LOFI';
const SUI_LONG = `0x${'2'.padStart(64, '0')}::sui::SUI`;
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
  it('returns pools with the fee, liquidity and creation date', async () => {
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
    expect(pools[0]!.feePct).toBeNull(); // the source does not give the Turbos fee
  });

  it('returns candles in ascending time order and passes before and limit', async () => {
    reply('candles');
    const candles = await market.candles('0xpool', { coinType: SUI_LONG, before: '2026-12-22T00:00:00Z', limit: 5 });

    const times = candles.map((c) => c.at);
    expect(times).toHaveLength(5);
    expect(times).toEqual([...times].sort());
    expect(candles.at(-1)).toEqual({
      at: new Date(1797933600 * 1000).toISOString(),
      open: 0.004550383415482829,
      high: 0.004680616625276409,
      low: 0.004550383415482829,
      close: 0.00467238819698718,
      volumeUsd: 91.11446874327959,
    });
    expect(requested().searchParams.get('limit')).toBe('5');
    expect(requested().searchParams.get('currency')).toBe('usd'); // volumeUsd is in dollars
    expect(requested().searchParams.get('token')).toBe('0x2::sui::SUI'); // otherwise the price of the pool's base coin would come back
    expect(requested().searchParams.get('before_timestamp')).toBe(String(Date.parse('2026-12-22T00:00:00Z') / 1000 - 1));
  });

  describe('pool trades', () => {
    // Recorded response of the LOFI / SUI pool: LOFI is the base coin, SUI is the second one.
    const body = readFileSync(new URL('../fixtures/market/trades.json', import.meta.url), 'utf8');
    const { data } = JSON.parse(body) as { data: { attributes: { kind: 'buy' | 'sell'; tx_from_address: string } }[] };
    const kinds = data.map((t) => t.attributes.kind);
    beforeEach(() => fetchMock.mockImplementation(async () => new Response(body)));

    it('for the base coin of the pool the side is the same as in the source', async () => {
      const trades = await market.trades('0xpool', LOFI);

      expect(requested().pathname).toBe('/api/v2/networks/sui-network/pools/0xpool/trades');
      expect(trades.map((t) => t.side)).toEqual(kinds);
      expect(trades[0]).toEqual({
        at: '2026-12-22T10:30:31Z',
        address: data[0]!.attributes.tx_from_address,
        side: 'buy',
        usd: 90.7753751693784,
      });
    });

    it('for the second coin of the pair the side is reversed', async () => {
      const trades = await market.trades('0xpool', SUI_LONG);
      expect(trades.map((t) => t.side)).toEqual(kinds.map((k) => (k === 'buy' ? 'sell' : 'buy')));
    });

    it('no trades or no pool gives an empty list', async () => {
      fetchMock.mockImplementation(async () => Response.json({ data: [] }));
      expect(await market.trades('0xpool', LOFI)).toEqual([]);
      reply('not-found', 404);
      expect(await market.trades('0xpool', LOFI)).toEqual([]);
    });

    it('429 gives UPSTREAM_UNAVAILABLE', async () => {
      vi.useFakeTimers();
      reply('rate-limit', 429);
      const failed = expect(market.trades('0xpool', LOFI)).rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' });
      await vi.runAllTimersAsync();
      await failed;
    });
  });

  it('finds Sui coins by ticker with liquidity and age', async () => {
    reply('search');
    const hits = await market.search('lofi');

    expect(requested().searchParams.get('network')).toBe('sui-network');
    expect(hits[0]!.coinType).toBe(LOFI);
    expect(hits.every((h) => h.symbol.toLowerCase() === 'lofi')).toBe(true); // SUI from the same pools is not included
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

  it('a date in 1970 means unknown, not the age of the pool and the coin', async () => {
    const body = JSON.parse(recorded('search')) as { data: Recorded[] };
    const own = body.data.filter((p) => p.relationships.base_token.data.id === `sui-network_${LOFI}`);
    own.at(-1)!.attributes.pool_created_at = '1970-01-01T00:00:00Z';
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(body)));

    expect((await market.pools(LOFI)).filter((p) => p.createdAt === null)).toHaveLength(1);
    expect((await market.search('lofi')).find((h) => h.coinType === LOFI)!.createdAt).toBeNull();
  });

  it('a coin without a price is not included in the prices', async () => {
    reply('price');
    const nope = '0x1::nope::NOPE';
    expect(await market.priceUsd([LOFI, SUI_LONG, nope])).toEqual({
      [LOFI]: { usd: 0.00477051785354199, volume24hUsd: 12309.4236874061 },
      [SUI_LONG]: { usd: 0.574053, volume24hUsd: 8891459.16984772 },
    });

    reply('price-missing');
    expect(await market.priceUsd([nope])).toEqual({});
    // null instead of a missing key also means "no price", not 0.
    fetchMock.mockResolvedValueOnce(Response.json({ data: { attributes: { token_prices: { [nope]: null } } } }));
    expect(await market.priceUsd([nope])).toEqual({});
  });

  it("asks for SUI in the source's form and returns the price under the caller's key", async () => {
    reply('price');
    expect(await market.priceUsd([SUI_LONG])).toEqual({ [SUI_LONG]: { usd: 0.574053, volume24hUsd: 8891459.16984772 } });
    expect(decodeURIComponent(requested().pathname).split('/').at(-1)).toBe('0x2::sui::SUI');
  });

  it('keeps the leading zeros of a regular address and matches the response key', async () => {
    const tail = `41f9${'a'.repeat(58)}`; // 62 digits: the full address starts with 00
    const short = `0x${tail}::wbtc::WBTC`;
    fetchMock.mockResolvedValueOnce(
      Response.json({ data: { attributes: { token_prices: { [`0x00${tail}::wbtc::WBTC`]: '2' } } } }),
    );
    expect(await market.priceUsd([short])).toEqual({ [short]: { usd: 2, volume24hUsd: null } });
    expect(decodeURIComponent(requested().pathname)).toContain(`/0x00${tail}::wbtc::WBTC`);
  });

  it('pools for the long form of SUI are requested by the short one', async () => {
    reply('pools');
    await market.pools(SUI_LONG);
    expect(requested().pathname).toContain(`/tokens/${encodeURIComponent('0x2::sui::SUI')}/pools`);
  });

  it('asks for prices in batches of 30', async () => {
    reply('price');
    await market.priceUsd(Array.from({ length: 31 }, (_, i) => `0x${i}::a::A`));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('returns an empty list for an unknown coin', async () => {
    reply('not-found', 404);
    expect(await market.pools('0x1::nope::NOPE')).toEqual([]);
  });

  it('retries twice on 429, then UPSTREAM_UNAVAILABLE', async () => {
    vi.useFakeTimers();
    reply('rate-limit', 429);
    const failed = expect(market.pools(LOFI)).rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' });
    await vi.runAllTimersAsync();
    await failed;
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('the CoinGecko key goes in a header, not in the URL; without a key there is no header', async () => {
    reply('pools');
    await createMarketData({ baseUrl: BASE, demoKey: 'test-key' }).pools(LOFI);
    await market.pools(LOFI);

    const headers = fetchMock.mock.calls.map(([, init]) => new Headers(init!.headers).get('x-cg-demo-api-key'));
    expect(headers).toEqual(['test-key', null]);
    expect(requested().href).not.toContain('test-key');
  });

  it('a hung request is aborted on timeout: UPSTREAM_UNAVAILABLE', async () => {
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason));
        }),
    );
    const hung = createMarketData({ baseUrl: BASE, timeoutMs: 1 });
    await expect(hung.pools(LOFI)).rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' });
  });

  it('a network failure and a 500 are UPSTREAM_UNAVAILABLE too', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    await expect(market.pools(LOFI)).rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' });
    reply('not-found', 500);
    await expect(market.search('lofi')).rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' });
  });
});
