export interface ProofInput {
  coinType: string;
  pool: string;                 // Cetus, Turbos, Bluefin or Momentum
  buyMist: bigint;
  sellers: string[];
  sellTokens: bigint;           // at most what the selected coins hold
}
export type Proof =
  | { ok: true; pool: string; soldTokens: string; leftSui: string; curveSui: string; checkpoint: number }
  | { ok: false; reason: string };
