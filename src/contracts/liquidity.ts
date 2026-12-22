// Контракт liquidity: docs/architecture/contracts/liquidity.md. Меняет только лид.
import type { Check, Stamp } from "./common";
import type { Candle, Pool } from "./market";

export interface LiquidityReport {
  pools: Pool[];                 // contracts/market.md
  mainPool: string | null;       // свечи и симуляция
  firstPool: string | null;      // самый старый по pool_created_at
  tvlUsd: number;                // заявленный, GeckoTerminal
  feeCheck: Check;               // id = "pool_fee"
  entry: EntryTiming;
  stamp: Stamp;                  // без checkpoint: GeckoTerminal его не даёт
}
export interface EntryTiming {
  check: Check;                  // id = "entry"
  range24hPct: number | null;    // положение цены в диапазоне: 100 — у максимума
  range7dPct: number | null;
  change4hPct: number | null;
}

export type EntryTimingFn = (candles: Candle[], at: string) => EntryTiming;
