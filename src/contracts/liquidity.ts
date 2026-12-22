import type { Check, Stamp } from "./common";
import type { Candle, Pool } from "./market";

export interface LiquidityReport {
  pools: Pool[];
  mainPool: string | null;
  firstPool: string | null;      // the oldest; null: at least one pool has no known date
  tvlUsd: number;                // as reported by GeckoTerminal
  feeCheck: Check;
  entry: EntryTiming;
  candles?: Candle[];            // hourly, main pool, 7 days, ascending; missing: the source failed
  stamp: Stamp;                  // no checkpoint: GeckoTerminal doesn't report one
}
export interface EntryTiming {
  check: Check;
  range24hPct: number | null;    // position of the price in the range: 100 is the high
  range7dPct: number | null;
  change4hPct: number | null;
}

/**
 * priceUsd is the price right before the trade, by default the last candle. With it the unclosed hour is
 * ignored: that hour's close is the future.
 */
export type EntryTimingFn = (candles: Candle[], at: string, priceUsd?: number) => EntryTiming;
