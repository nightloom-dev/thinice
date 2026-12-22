// Контракт liquidity: docs/architecture/contracts/liquidity.md. Меняет только лид.
import type { Check, Stamp } from "./common";
import type { Candle, Pool } from "./market";

export interface LiquidityReport {
  pools: Pool[];                 // contracts/market.md
  mainPool: string | null;       // свечи и симуляция
  firstPool: string | null;      // самый старый; null — дата хоть одного пула неизвестна
  tvlUsd: number;                // заявленный, GeckoTerminal
  feeCheck: Check;               // id = "pool_fee"
  entry: EntryTiming;
  candles?: Candle[];            // часовые свечи главного пула за 7 дней, по возрастанию; нет — источник отказал (ADR-0027)
  stamp: Stamp;                  // без checkpoint: GeckoTerminal его не даёт
}
export interface EntryTiming {
  check: Check;                  // id = "entry"
  range24hPct: number | null;    // положение цены в диапазоне: 100 — у максимума
  range7dPct: number | null;
  change4hPct: number | null;
}

/** priceUsd — цена прямо перед сделкой; без неё берётся последняя свеча. С ней незакрытый час не читаем (ADR-0013). */
export type EntryTimingFn = (candles: Candle[], at: string, priceUsd?: number) => EntryTiming;
