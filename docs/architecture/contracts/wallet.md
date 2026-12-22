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
  stamp: Stamp;
}
interface Position { coinType: string; symbol: string; amount: string;
  paperUsd: number; handUsd: number;
  note: "no exit market" | "This wallet is the market" | null }
interface Diagnosis { kind: "thin_ice" | "fomo" | "tilt" | "overpaid_pool";
  digest: string; at: string; symbol: string; costUsd: number; estimate: boolean }

function readWallet(d: { sui: SuiReader; quoter: Quoter; market: MarketData; entryTiming: EntryTimingFn },
                    address: string): Promise<WalletReport>;
~~~

- Нет маршрута — `handUsd: 0` и «no exit market».
- `estimate: true` — у `overpaid_pool` (SPEC §11.2).
- Под итогом экран пишет, что LP, стейкинг и лендинг не учтены.
