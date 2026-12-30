import type { Explanation, ParsedInput } from "./ai";
import type { Check, Stamp } from "./common";
import type { Curves } from "./curve";
import type { LiquidityReport } from "./liquidity";
import type { TokenHit } from "./market";
import type { RightsReport } from "./rights";
import type { Proof } from "./simulate";
import type { Verdict } from "./verdict";

export type QueueSource =
  | { source: "cluster"; clusterId?: string }   // no id: the largest linked cluster
  | { source: "holder" }
  | { source: "preset"; supplyPct: 0.2 | 0.5 | 1 };

export type ResolveResult =
  | { kind: "token"; coinType: string; amountUsd: number }
  | { kind: "choose"; options: TokenHit[]; amountUsd: number; stamp: Stamp;
      claims?: ParsedInput["claims"]; truncated?: boolean }            // only when the input was a post
  | { kind: "wallet"; address: string }
  | { kind: "trade"; digest: string }
  | { kind: "post"; coinType: string | null; amountUsd: number; claims: ParsedInput["claims"]; truncated: boolean }
  | { kind: "paste_text" }                                             // a link to X: its text can't be fetched
  | { kind: "unclear" };

export interface TokenResponse {
  rights: RightsReport; sellable: Check; liquidity: LiquidityReport;
  lp?: Check; volume?: Check;
}
export type CurveResponse = Curves & { iceHoldsUsd: number | null };
export interface StressResponse { returnedUsd: number | null; queueUsd: number | null; stamp: Stamp }
export type SimulateResponse = Proof & { curveUsd: number | null; leftUsd: number | null };

export interface CardSnapshot {
  id: string; coinType: string; symbol: string; amountUsd: number;
  verdict: Verdict; iceHoldsUsd: number | null; returnedUsd: number;
  queueUsd: number | null;            // the largest linked cluster sells first; null: there is none
  supplyUsd?: number;                 // 1% of supply sells first: the main amount, only for LOFI
  safe?: "none" | "unknown";          // no safe amount | not checked; missing: iceHoldsUsd is valid
  checkpoint: number; createdAt: string;
  pricesAt: string;                   // the curve's stamp.at: a cached curve can be older than the card
}

export interface CheckResult {
  verdict: Verdict["level"];
  coinType: string; symbol: string; amountUsd: number;
  exit: { bestUsd: number; expectedUsd: number; breakevenPct: number };
  iceHoldsUsd: number;                // 0: no safe amount, either the ice doesn't hold or a check is unfinished
  queue: { source: "cluster" | "holder" | "preset"; supplyPct: number; leftUsd: number | null } | null;
                                      // null: nobody ahead; leftUsd null: amount not calculated
  checks: Check[];
  checkpoint: number;
  generatedAt: string;
  pricesAt: string;                   // the curve's stamp.at: prices can be older than the response
}
/** pricesAt null: there was no curve. */
export type ExplainResponse = Explanation & { level: Verdict["level"]; pricesAt: string | null };
