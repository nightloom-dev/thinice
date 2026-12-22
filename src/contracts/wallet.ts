// Контракт wallet: docs/architecture/contracts/wallet.md. Меняет только лид.
import type { Stamp } from "./common";

export interface WalletReport {
  address: string;
  paperUsd: number; handUsd: number;
  positions: Position[];                 // до 30
  unpriced: { coinType: string; symbol: string; amount: string }[];   // в сумму не входят
  diagnoses: Diagnosis[];
  mistakesUsd: number;                   // у сделки с несколькими диагнозами — самый дорогой
  thinIceNotMeasured: number;            // сделок не в пулах Cetus
  pricesMissing: number;                 // сделок, проверенных не полностью (нет свечей или пулов): mistakesUsd — нижняя граница (ADR-0019)
  stamp: Stamp;
}
export interface Position { coinType: string; symbol: string; amount: string;
  paperUsd: number; handUsd: number;
  note: "no exit market" | "This wallet is the market" | null }
export interface Diagnosis { kind: "thin_ice" | "fomo" | "tilt" | "overpaid_pool";
  digest: string; at: string; symbol: string; estimate: boolean;
  costUsd: number | null }               // null — убыток не посчитан, только tilt в TradeReport (ADR-0028)

export interface TradeReport {                  // P1, ADR-0010
  digest: string; sender: string; at: string;
  swap: { symbol: string; side: "buy" | "sell"; usd: number | null } | null;   // null — не обмен
  diagnoses: Diagnosis[];
  unchecked: Diagnosis["kind"][];        // что проверить не удалось; пусто и diagnoses пуст — ошибок нет (ADR-0028)
  stamp: Stamp;
}
