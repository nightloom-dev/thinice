import type { Check, Stamp } from "./common";

export interface ClusterInput { coinType: string; firstPool: string; supply: bigint; creator: string | null }

export interface Cluster {
  id: string;
  kind: "linked" | "creator";
  wallets: string[];                    // at least 3 for "linked"
  links: { from: string; to: string;
           type: "funding" | "transfer" | "checkpoint" | "size" }[];   // the first two are strong links
  tokens: string;
  supplyPct: number;
  netChange24h: string;                 // negative: net selling
  valueUsd: number | null;              // null from the API: the screen values it from curve S
  members?: { address: string; tokens: string;       // same wallets, ordered by first purchase
              boughtAt: string | null }[];           // null: not an early buyer
}
export interface ClusterReport {
  check: Check;
  clusters: Cluster[];                  // by supplyPct, descending
  largestHolder: { address: string; tokens: string; supplyPct: number;
                   scannedAt?: string } | null;   // present: the result of a full holder scan
  analysedWallets: number;
  stamp: Stamp;
}
// Full holder scan, stored in Redis under `holders:<coinType>`.
export interface HolderScan {
  top: { address: string; tokens: string; supplyPct: number }[];
  objects: number;
  stamp: Stamp;
}
