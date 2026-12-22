import { readFileSync } from "node:fs";
import type { MarketData, Quoter, TradeFeed } from "../../src/contracts/market.ts";
import type { SuiReader } from "../../src/contracts/sui.ts";

interface Exchange { request: { query: string }; response: { data: unknown } }
export const lofi = JSON.parse(readFileSync("tests/fixtures/sui/rights/lofi.json", "utf8")) as { coinType: string; exchanges: Exchange[] };
// Rights are a mainnet recording; the curve needs only decimals and supply.
export const sui = {
  async query(document: string) {
    if (/coinMetadata\(coinType: \$coin\) \{ decimals supply \}/.test(document)) {
      return { coinMetadata: { decimals: 9, supply: String(1_000_000_000n * 10n ** 9n) } };
    }
    const hit = lofi.exchanges.find((e) => e.request.query === document);
    if (!hit) throw new Error("unrecorded query");
    return hit.response.data;
  },
  batch: async () => [],
} as unknown as SuiReader;

// Constant-product pool: 1,000,000 USDC against 10,000,000 coins.
export const quoter: Quoter = {
  async quote(_from, to, amountIn) {
    const [usdc, coin] = [10n ** 12n, 10n ** 16n];
    const [x, y] = to === lofi.coinType ? [usdc, coin] : [coin, usdc];
    return { amountIn, amountOut: (y * amountIn) / (x + amountIn), feePct: 0, dexes: [], router: null, at: "2026-12-22T00:00:00Z" };
  },
};
// No pools: the first pool is unknown and clusters are not searched.
export const market = { pools: async () => [], candles: async () => [], trades: async () => [] } as unknown as MarketData & TradeFeed;
