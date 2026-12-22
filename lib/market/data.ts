import { normalizeStructTag } from '@mysten/sui/utils';
import type { Candle, MarketData, Pool, TokenHit, Trade, TradeFeed } from '../../src/contracts/market.ts';
import { GECKO_PRICE_BATCH } from '../thresholds.ts';
import { retry429, UpstreamError } from './retry.ts';

const NETWORK = 'sui-network';

interface GtPool {
  attributes: {
    address: string;
    name: string;
    pool_created_at: string | null;
    reserve_in_usd: string | null;
    volume_usd: { h24: string | null };
  };
  relationships: Record<'base_token' | 'quote_token' | 'dex', { data: { id: string } }>;
}
interface GtToken {
  id: string;
  type: string;
  attributes: { address: string; symbol: string };
}

interface GtTrade {
  attributes: {
    block_timestamp: string;
    tx_from_address: string;
    to_token_address: string;
    from_token_address: string;
    volume_in_usd: string;
  };
}

// Lists don't include pool_fee_percentage: the fee comes only as a name suffix, "LOFI / SUI 0.25%".
const FEE_SUFFIX = / (\d+(?:\.\d+)?)%$/;

const oldest = (a: string | null, b: string | null) => (a && b ? (a < b ? a : b) : null);

/** GeckoTerminal shortens system addresses (0x2::sui::SUI) but keeps leading zeros in others. */
const sourceForm = (coinType: string) => normalizeStructTag(coinType).replace(/0x0{32,}(?=[0-9a-f])/g, '0x');

function toPool({ attributes: a, relationships }: GtPool): Pool {
  const fee = FEE_SUFFIX.exec(a.name);
  return {
    address: a.address,
    dex: relationships.dex.data.id,
    pair: a.name.replace(FEE_SUFFIX, ''),
    feePct: fee ? Number(fee[1]) : null,
    tvlUsd: Number(a.reserve_in_usd ?? 0),
    volume24hUsd: Number(a.volume_usd.h24 ?? 0),
    // The source uses 1970-01-01 for an unknown date.
    createdAt: a.pool_created_at && Date.parse(a.pool_created_at) > 0 ? a.pool_created_at : null,
  };
}

// demoKey is a CoinGecko Demo key: the same responses from api.coingecko.com/api/v3/onchain with a higher limit.
export function createMarketData(
  { baseUrl, demoKey, timeoutMs = 10_000 }: { baseUrl: string; demoKey?: string; timeoutMs?: number },
): MarketData & TradeFeed {
  async function get<T>(path: string): Promise<T | null> {
    try {
      const response = await retry429(
        () =>
          fetch(`${baseUrl}${path}`, {
            headers: { accept: 'application/json', ...(demoKey && { 'x-cg-demo-api-key': demoKey }) },
            signal: AbortSignal.timeout(timeoutMs),
          }),
        (r) => r.status === 429,
      );
      if (response.status === 404) return null;
      if (!response.ok) throw new UpstreamError(`GeckoTerminal: HTTP ${response.status}`);
      return (await response.json()) as T;
    } catch (error) {
      if (error instanceof UpstreamError) throw error;
      throw new UpstreamError('GeckoTerminal did not respond', { cause: error });
    }
  }

  return {
    async pools(coinType) {
      const body = await get<{ data: GtPool[] }>(`/networks/${NETWORK}/tokens/${encodeURIComponent(sourceForm(coinType))}/pools`);
      return body?.data.map(toPool) ?? [];
    },

    async candles(pool, { coinType, before, limit }) {
      // Without token the source returns the price of the pool's base coin, even when ours is the second one.
      const query = new URLSearchParams({ limit: String(limit), token: sourceForm(coinType), currency: 'usd' });
      // before_timestamp is inclusive, we need candles strictly before it.
      if (before) query.set('before_timestamp', String(Math.ceil(Date.parse(before) / 1000) - 1));
      const body = await get<{ data: { attributes: { ohlcv_list: [number, number, number, number, number, number][] } } }>(
        `/networks/${NETWORK}/pools/${encodeURIComponent(pool)}/ohlcv/hour?${query}`,
      );
      return (body?.data.attributes.ohlcv_list ?? [])
        .map(([time, open, high, low, close, volumeUsd]): Candle => ({
          at: new Date(time * 1000).toISOString(), open, high, low, close, volumeUsd,
        }))
        .sort((a, b) => a.at.localeCompare(b.at));
    },

    // The source returns only the last 24 hours, at most 300 trades.
    async trades(pool, coinType) {
      const body = await get<{ data: GtTrade[] }>(`/networks/${NETWORK}/pools/${encodeURIComponent(pool)}/trades`);
      const coin = sourceForm(coinType);
      // kind is relative to the pool's base coin, so take the side from which coin was received or given.
      return (body?.data ?? []).flatMap(({ attributes: a }): Trade[] => {
        const bought = sourceForm(a.to_token_address) === coin;
        if (!bought && sourceForm(a.from_token_address) !== coin) return [];
        return [{ at: a.block_timestamp, address: a.tx_from_address, side: bought ? 'buy' : 'sell', usd: Number(a.volume_in_usd) }];
      });
    },

    async search(ticker) {
      const query = new URLSearchParams({ query: ticker, network: NETWORK, include: 'base_token,quote_token' });
      const body = await get<{ data: GtPool[]; included?: GtToken[] }>(`/search/pools?${query}`);
      const wanted = ticker.toLowerCase();
      const matching = new Map(
        (body?.included ?? [])
          .filter((t) => t.type === 'token' && t.attributes.symbol.toLowerCase() === wanted)
          .map((t) => [t.id, t.attributes]),
      );
      const hits = new Map<string, TokenHit>();
      for (const found of body?.data ?? []) {
        const pool = toPool(found);
        for (const side of ['base_token', 'quote_token'] as const) {
          const token = matching.get(found.relationships[side].data.id);
          if (!token) continue;
          const hit = hits.get(token.address);
          hits.set(token.address, {
            coinType: token.address,
            symbol: token.symbol,
            liquidityUsd: (hit?.liquidityUsd ?? 0) + pool.tvlUsd,
            createdAt: hit ? oldest(hit.createdAt, pool.createdAt) : pool.createdAt,
          });
        }
      }
      return [...hits.values()].sort((a, b) => b.liquidityUsd - a.liquidityUsd);
    },

    async priceUsd(coinTypes) {
      const prices: Awaited<ReturnType<MarketData['priceUsd']>> = {};
      // The source spells addresses its own way: return the price under the caller's key.
      const asked = new Map<string, string[]>();
      for (const coinType of coinTypes) {
        const form = sourceForm(coinType);
        asked.set(form, [...(asked.get(form) ?? []), coinType]);
      }
      const forms = [...asked.keys()];
      for (let i = 0; i < forms.length; i += GECKO_PRICE_BATCH) {
        const batch = forms.slice(i, i + GECKO_PRICE_BATCH).map(encodeURIComponent).join(',');
        const body = await get<{
          data: { attributes: { token_prices: Record<string, string | null>; h24_volume_usd?: Record<string, string | null> } };
        }>(
          `/simple/networks/${NETWORK}/token_price/${batch}?include_24hr_vol=true`,
        );
        for (const [key, price] of Object.entries(body?.data.attributes.token_prices ?? {})) {
          if (price === null) continue;
          const volume = body?.data.attributes.h24_volume_usd?.[key];
          for (const coinType of asked.get(sourceForm(key)) ?? []) {
            prices[coinType] = { usd: Number(price), volume24hUsd: volume == null ? null : Number(volume) };
          }
        }
      }
      return prices;
    },
  };
}
