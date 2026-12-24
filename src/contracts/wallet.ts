// Контракт wallet: docs/architecture/contracts/wallet.md. Меняет только лид.
import type { Stamp } from "./common";
import type { Candle } from "./market";

export interface WalletReport {
  address: string;
  paperUsd: number; handUsd: number;
  positions: Position[];                 // до 30
  unpriced: { coinType: string; symbol: string; amount: string }[];   // в сумму не входят
  diagnoses: Diagnosis[];
  mistakesUsd: number;                   // у сделки с несколькими диагнозами — самый дорогой
  thinIceNotMeasured: number;            // сделок не в пулах Cetus
  pricesMissing: number;                 // сделок, проверенных не полностью (нет свечей или пулов): mistakesUsd — нижняя граница (ADR-0019)
  trades?: { digest: string; at: string; symbol: string; side: "buy" | "sell";
             usd: number | null;         // null — цену не запрашивали (ADR-0032)
             checked?: boolean }[];      // все прочитанные обмены, новые впереди; true — у сделки проверено всё (ADR-0034)
  stamp: Stamp;
}
export interface Position { coinType: string; symbol: string; amount: string;
  paperUsd: number; handUsd: number;
  supplyPct?: number | null; volume24hUsd?: number | null;   // null — неизвестно (ADR-0032)
  note: "no exit market" | "This wallet is the market" | null }
export interface Diagnosis { kind: "thin_ice" | "fomo" | "tilt" | "overpaid_pool";
  digest: string; at: string; symbol: string; estimate: boolean;
  costUsd: number | null }               // null — убыток не посчитан, только tilt в TradeReport (ADR-0028)

export interface TradeReport {                  // P1, ADR-0010
  digest: string; sender: string; at: string;
  swap: { symbol: string; side: "buy" | "sell"; usd: number | null } | null;   // null — не обмен
  diagnoses: Diagnosis[];
  unchecked: Diagnosis["kind"][];        // что проверить не удалось; пусто и diagnoses пуст — ошибок нет (ADR-0028)
  detail?: {                             // нет — не обмен или цена неизвестна (ADR-0032)
    tokens: number;                      // целые токены
    priceUsd: number;                    // средняя цена исполнения
    movedPct: number | null;             // сдвиг цены этой сделкой; null — пул не Cetus
    poolFeePct: number | null;           // сегодняшняя комиссия пула сделки
    candles: Candle[];                   // часовые, сутки до и сутки после, старые впереди
  };
  stamp: Stamp;
}
