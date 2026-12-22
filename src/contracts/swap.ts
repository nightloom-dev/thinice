// Контракт swap: docs/architecture/contracts/swap.md. Меняет только лид.

export interface SwapInput {
  sender: string; coinType: string; amountUsd: number;
  slippagePct?: number;       // 1
  maxPoolFeePct?: number;     // 1
}
export type SwapResult =
  | { ok: true; tx: string;                 // сериализованная транзакция, её подписывает кошелёк
      minOut: string; expectedOut: string;
      route: { dex: string; pool: string; feePct: number }[];
      quotedAt: string }                    // старше 15 с — запросить заново
  | { ok: false; reason: string };          // симуляция не прошла: подпись не запрашиваем
