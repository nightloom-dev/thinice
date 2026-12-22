import type { Stamp } from "./common";

export interface Curves {
  coinType: string;
  buy: { usd: number; tokens: number }[];     // B: tokens received for usd
  sell: { tokens: number; usd: number }[];    // S: usd received for tokens, up to B(20000) + X_max
  feePct: number;
  stamp: Stamp;
}
