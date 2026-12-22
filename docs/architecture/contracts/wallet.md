# Контракт: wallet

Поставщик `wallet`. Потребители: `api`, `web`. SPEC §11.1, §11.2.

~~~ts
interface WalletReport {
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
interface Position { coinType: string; symbol: string; amount: string;
  paperUsd: number; handUsd: number;
  note: "no exit market" | "This wallet is the market" | null }
interface Diagnosis { kind: "thin_ice" | "fomo" | "tilt" | "overpaid_pool";
  digest: string; at: string; symbol: string; costUsd: number; estimate: boolean }

interface TradeReport {                  // P1, ADR-0010
  digest: string; sender: string; at: string;
  swap: { symbol: string; side: "buy" | "sell"; usd: number | null } | null;   // null — не обмен
  diagnoses: Diagnosis[];
  thinIceMeasured: boolean;              // false — пул не Cetus
  stamp: Stamp;
}

function readWallet(d: { sui: SuiReader; quoter: Quoter; market: MarketData; entryTiming: EntryTimingFn },
                    address: string): Promise<WalletReport>;
/** P1. deps — те же, что у readWallet; null — такой транзакции нет. */
function readTrade(d: Parameters<typeof readWallet>[0], digest: string): Promise<TradeReport | null>;
~~~

- Нет маршрута — `handUsd: 0` и «no exit market».
- `pricesMissing > 0` — экран пишет, сколько сделок проверено не полностью. Считаются покупки и продажи, нужные диагнозам.
- `estimate: true` — у `overpaid_pool` (SPEC §11.2).
- Под итогом экран пишет, что LP, стейкинг и лендинг не учтены.
