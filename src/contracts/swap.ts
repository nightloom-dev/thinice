export interface SwapInput {
  sender: string; coinType: string; amountUsd: number;
  slippagePct?: number;
  maxPoolFeePct?: number;
}
export type SwapResult =
  | { ok: true; tx: string;                 // JSON, for the wallet to sign
      minOut: string; expectedOut: string;
      route: { dex: string; pool: string; feePct: number }[];
      quotedAt: string }                    // request a new one after QUOTE_STALE_MS
  | { ok: false; reason: string };          // simulation failed: never ask for a signature
