// Контракт curve: docs/architecture/contracts/curve.md. Меняет только лид.
import type { Stamp } from "./common";

export interface Curves {
  coinType: string;
  buy: { usd: number; tokens: number }[];     // B, 12 точек, $50 … $20,000
  sell: { tokens: number; usd: number }[];    // S, 12 точек, до B(20000) + X_max
  feePct: number;
  stamp: Stamp;
}
