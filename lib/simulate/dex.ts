import type { Transaction } from "@mysten/sui/transactions";
import { normalizeStructTag, normalizeSuiAddress, SUI_TYPE_ARG } from "@mysten/sui/utils";
import type { SuiReader } from "../../src/contracts/sui.ts";

export const SUI = normalizeStructTag(SUI_TYPE_ARG);
/** Needs no balance: the SUI for the purchase is split from GasCoin. */
export const SENDER = normalizeSuiAddress("0x7417");

/** package is the latest version, pools reject older ones. The first two of types are the coins. */
export interface Pool { package: string; id: string; a: string; b: string; types: string[] }
export interface Trade { coin: string; buyMist: bigint; ids: string[]; sold: bigint }
type Left =
  | { ok: true; leftSui: string; curveSui: bigint; checkpoint: number }
  | { ok: false; error: string | null };

/** The CLMM protocol's extremes: no price limit. */
export const sqrtPriceLimit = (a2b: boolean) => (a2b ? 4295048016n : 79226673515401279992447579055n);
/** One unit inside, for DEXes that reject the extremes themselves (Bluefin, abort 1009). */
export const innerSqrtPriceLimit = (a2b: boolean) => sqrtPriceLimit(a2b) + (a2b ? 1n : -1n);

export interface Dex {
  name: string;
  package: string;
  prove(sui: SuiReader, pool: Pool, trade: Trade): Promise<Left>;
}

/**
 * Sales ahead of us first bring back the price our purchase raised. If more was sold than bought, ours starts
 * at depth sold − bought. If less, the rest is sold on the way back at its cost minus the fee.
 */
export function queueOnCurve(sold: bigint, [bought, all, deeper, cost, fee]: bigint[]) {
  return sold >= bought! ? all! - deeper! : all! + (cost! * cost!) / (cost! + fee!);
}

export function sellerCoin(tx: Transaction, ids: string[], sold: bigint) {
  const [first, ...rest] = ids.map((id) => tx.object(id));
  if (rest.length) tx.mergeCoins(first!, rest);
  return tx.splitCoins(first!, [sold])[0]!;
}
