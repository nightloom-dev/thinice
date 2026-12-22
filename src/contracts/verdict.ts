// Контракт verdict: docs/architecture/contracts/verdict.md. Меняет только лид.
import type { Check, CheckId } from "./common";

export interface VerdictInput {
  checks: Check[];
  entryUsd: number;                       // A
  returnedUsd: number | null;             // S(Q); null — кривой нет
  clusterQueueUsd: number | null;         // сколько ОСТАЁТСЯ за крупнейшим linked: S(X+Q) − S(X); не за 0.2 / 0.5 / 1%
  clustersSupplyPct: number | null;       // сумма по linked
}
export interface Verdict {
  level: "solid" | "cracking" | "broken"; // SPEC §9
  reason: { checkId: CheckId | "exit" | "queue"; text: string; lossUsd: number | null };  // одна, в долларах
  preliminary: boolean;                   // кластеры ещё считаются (A-27)
}
