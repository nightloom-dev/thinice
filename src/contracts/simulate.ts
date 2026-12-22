// Контракт simulate: docs/architecture/contracts/simulate.md. Меняет только лид.

export interface ProofInput {
  coinType: string;
  pool: string;                 // Cetus, Turbos, Bluefin или Momentum (список — lib/simulate/queue.ts)
  buyMist: bigint;              // вход в SUI, берётся из GasCoin
  sellers: string[];            // адреса кластера или крупнейшего держателя
  sellTokens: bigint;           // не больше, чем есть в выбранных монетах
}
export type Proof =
  | { ok: true; pool: string; soldTokens: string; leftSui: string; curveSui: string; checkpoint: number }
  | { ok: false; reason: string };
