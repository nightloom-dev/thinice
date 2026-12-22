# Контракт: simulate

Поставщик `simulate`. Потребители: `api`, `web`, `tools`. SPEC §1.2, §5.2, §6.4.

~~~ts
function checkSellable(sui: SuiReader, q: Quoter, coinType: string,
  aggregator: AggregatorClient): Promise<Check>;   // id = "sellable"; ADR-0014: проба идёт маршрутом агрегатора

interface ProofInput {
  coinType: string;
  pool: string;                 // Cetus, Turbos, Bluefin или Momentum (список — lib/simulate/queue.ts)
  buyMist: bigint;              // вход в SUI, берётся из GasCoin
  sellers: string[];            // адреса кластера или крупнейшего держателя
  sellTokens: bigint;           // не больше, чем есть в выбранных монетах
}
type Proof =
  | { ok: true; pool: string; soldTokens: string; leftSui: string;
      curveSui: string; checkpoint: number }                  // curveSui — по кривой этого же пула, ADR-0017
  | { ok: false; reason: string };
function proveQueue(sui: SuiReader, input: ProofInput): Promise<Proof>;
~~~

- Рядом с `leftSui` экран показывает `curveSui` — кривую **того же пула**, не «по всем DEX» и не `queueUsd` ползунка.
- `api` переводит `leftSui` и `curveSui` в доллары одним курсом и добавляет сравнение; расхождение от 0.5% — провал AC-12.
- `checksEnabled: false` — только здесь. Своп пользователя проверяется с `true` (`contracts/swap.md`).
