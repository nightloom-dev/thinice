import type { ApiError, Stamp } from "./common";
import type { Candle } from "./market";

export interface WalletReport {
  address: string;
  paperUsd: number; handUsd: number;
  positions: Position[];
  unpriced: { coinType: string; symbol: string; amount: string }[];   // not included in the totals
  diagnoses: Diagnosis[];
  mistakesUsd: number;                   // a trade with several diagnoses counts once, at the most expensive
  thinIceNotMeasured: number;            // trades outside Cetus pools
  pricesMissing: number;                 // trades checked only in part: mistakesUsd is then a lower bound
  trades?: { digest: string; at: string; symbol: string; side: "buy" | "sell";
             usd: number | null;         // null: the price was not requested
             checked?: boolean }[];      // every swap read, newest first; checked: everything applicable was checked
  stamp: Stamp;
}
export interface Position { coinType: string; symbol: string; amount: string;
  paperUsd: number; handUsd: number;
  supplyPct?: number | null; volume24hUsd?: number | null;
  note: "no exit market" | "This wallet is the market" | null }
/** A position on paper: nobody has asked yet what it sells for. */
export type PaperPosition = Omit<Position, "handUsd" | "note">;
/** The report without the trades. */
export type WalletHand = Pick<WalletReport, "address" | "paperUsd" | "handUsd" | "positions" | "unpriced" | "stamp">;
/**
 * `GET /api/wallet?live=1` answers with a line of JSON for each part as soon as it is known. The last line is the whole
 * report or an error. A report from the cache has no parts: it is the usual answer.
 */
export type WalletPart =
  | { coins: PaperPosition[]; unpriced: WalletReport["unpriced"] }   // first of all, in the order of the report
  | { position: Position }                                           // in any order
  | { hand: WalletHand };                                            // the trades may take longer
export type WalletLine = WalletPart | { report: WalletReport } | ApiError;
export interface Diagnosis { kind: "thin_ice" | "fomo" | "tilt" | "overpaid_pool";
  digest: string; at: string; symbol: string; estimate: boolean;
  costUsd: number | null }               // null: loss not calculated, only for tilt in TradeReport

export interface TradeReport {
  digest: string; sender: string; at: string;
  swap: { symbol: string; side: "buy" | "sell"; usd: number | null } | null;   // null: not a swap
  diagnoses: Diagnosis[];
  unchecked: Diagnosis["kind"][];        // could not be checked; no mistakes only if this and diagnoses are both empty
  detail?: {                             // missing: not a swap, or the price is unknown
    tokens: number;                      // whole tokens
    priceUsd: number;                    // average execution price
    movedPct: number | null;             // price shift caused by this trade; null: not a Cetus pool
    poolFeePct: number | null;           // the pool's fee today
    candles: Candle[];                   // hourly, a day before to a day after, oldest first
  };
  stamp: Stamp;
}
