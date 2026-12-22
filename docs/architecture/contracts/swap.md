# Контракт: swap

Поставщик `swap`. Потребители: `api`, `web`. SPEC §7.2.

~~~ts
interface SwapInput {
  sender: string; coinType: string; amountUsd: number;
  slippagePct?: number;       // 1
  maxPoolFeePct?: number;     // 1
}
type SwapResult =
  | { ok: true; tx: string;                 // сериализованная транзакция, её подписывает кошелёк
      minOut: string; expectedOut: string;
      route: { dex: string; pool: string; feePct: number }[];
      quotedAt: string }                    // старше 15 с — запросить заново
  | { ok: false; reason: string };          // симуляция не прошла: подпись не запрашиваем
function buildSwap(d: { sui: SuiReader; quoter: Quoter;
  aggregator: AggregatorClient; guardPackageId: string }, i: SwapInput): Promise<SwapResult>;   // ADR-0014
~~~

- Монета оплаты — USDC (A-28).
- DEX без функции комиссии или с несверенными единицами в маршрут не берём (SPEC §7.3, A-4).
- Симуляция — `checksEnabled: true` от адреса пользователя (INV-19).
- Как собирать вызовы guard — `contracts/guard.md`.
