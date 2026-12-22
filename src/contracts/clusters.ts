// Контракт clusters: docs/architecture/contracts/clusters.md. Меняет только лид.
import type { Check, Stamp } from "./common";

export interface ClusterInput { coinType: string; firstPool: string; supply: bigint; creator: string | null }

export interface Cluster {
  id: string;
  kind: "linked" | "creator";
  wallets: string[];                    // от 3 адресов у linked
  links: { from: string; to: string;
           type: "funding" | "transfer" | "checkpoint" | "size" }[];   // первые две — сильные
  tokens: string;                       // сейчас на руках
  supplyPct: number;
  netChange24h: string;                 // минус — распродажа
  valueUsd: number | null;              // api отдаёт null, экран считает по кривой S (ADR-0015)
}
export interface ClusterReport {
  check: Check;                         // id = "clusters"; лаунчпад — unknown (SPEC §5.3, шаг 1)
  clusters: Cluster[];                  // по убыванию supplyPct
  largestHolder: { address: string; tokens: string; supplyPct: number } | null;
  analysedWallets: number;
  stamp: Stamp;
}
