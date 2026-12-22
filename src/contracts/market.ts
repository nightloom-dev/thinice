export interface Quoter {
  /** null: no route. */
  quote(from: string, to: string, amountIn: bigint): Promise<Quote | null>;
}
export interface Quote {
  amountIn: bigint; amountOut: bigint;
  feePct: number;            // route fee for one side
  dexes: string[];
  router: unknown;           // findRouters (V3) response; null: from and to are the same coin
  at: string;
}

export interface MarketData {
  pools(coinType: string): Promise<Pool[]>;
  /** Hourly, in USD. A pool serves candles for both coins; coinType says whose price is wanted. */
  candles(pool: string, o: { coinType: string; before?: string; limit: number }): Promise<Candle[]>;
  search(ticker: string): Promise<TokenHit[]>;
  /** No price: the key is missing or null. volume24hUsd null: volume unknown. */
  priceUsd(coinTypes: string[]): Promise<Record<string, { usd: number; volume24hUsd: number | null } | null>>;
}
/** Pool trades for 24 h, as many as GeckoTerminal returns. side is relative to coinType. */
export interface TradeFeed { trades(pool: string, coinType: string): Promise<Trade[]> }
export interface Trade { at: string; address: string; side: "buy" | "sell"; usd: number }
export interface Pool { address: string; dex: string; pair: string; feePct: number | null;
                 tvlUsd: number; volume24hUsd: number; createdAt: string | null }
export interface Candle { at: string; open: number; high: number; low: number; close: number;
                          volumeUsd?: number }
export interface TokenHit { coinType: string; symbol: string; liquidityUsd: number; createdAt: string | null }
