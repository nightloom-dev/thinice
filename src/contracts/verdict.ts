import type { Check, CheckId } from "./common";

export interface VerdictInput {
  checks: Check[];
  entryUsd: number;
  returnedUsd: number | null;             // S(Q); null: no curve
  // what is LEFT behind the largest linked cluster: S(X+Q) - S(X); never for the 0.2 / 0.5 / 1% presets
  clusterQueueUsd: number | null;
  clustersSupplyPct: number | null;       // sum over linked clusters
}
export interface Verdict {
  level: "solid" | "cracking" | "broken";
  reason: { checkId: CheckId | "exit" | "queue"; text: string; lossUsd: number | null };
  preliminary: boolean;
}
