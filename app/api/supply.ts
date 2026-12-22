import { peek, type Store } from "../../lib/cache.ts";
import { readSupply } from "../../lib/rights.ts";
import { CLUSTERS_CACHE_TTL_SEC, STALE_TTL_SEC } from "../../lib/thresholds.ts";
import type { TokenResponse } from "../../src/contracts/api.ts";
import type { SuiReader } from "../../src/contracts/sui.ts";

// One instance only; elsewhere cache:token helps, otherwise the search runs again (about 1 s).
const found = new WeakMap<Store, Map<string, { supply: Promise<string | null>; until: number }>>();

export const presetTokens = (supply: string, supplyPct: number): bigint =>
  // In tenths of a percent: 0.2 is 2 of 1000.
  (BigInt(supply) * BigInt(supplyPct * 10)) / 1000n;

/**
 * Cached but not returned: when the carried-over supply and the lp and volume checks were read.
 * supplyAt missing: together with the rights.
 */
export type TokenEntry = TokenResponse & { supplyAt?: string; lpAt?: string; volumeAt?: string };

/** The key itself outlives STALE_TTL_SEC. */
export function seenSupply(entry: TokenEntry | null): { supply: string; at: string } | null {
  const supply = entry?.rights?.token.supply;
  const at = entry?.supplyAt ?? entry?.rights?.stamp?.at;
  return supply && at && Date.now() - Date.parse(at) < STALE_TTL_SEC * 1000 ? { supply, at } : null;
}

/** `known` is coinMetadata.supply. null: not found; throws on a source failure. */
export async function supplyOf(sui: SuiReader, store: Store, coinType: string, known: string | null): Promise<string | null> {
  if (known !== null) return known;
  const seen = seenSupply(await peek<TokenEntry>(store, "token", coinType));
  if (seen) return seen.supply;
  const memo = found.get(store) ?? new Map<string, { supply: Promise<string | null>; until: number }>();
  found.set(store, memo);
  let hit = memo.get(coinType);
  if (!hit || hit.until <= Date.now()) {
    const supply = readSupply(sui, coinType).catch((error: unknown) => {
      memo.delete(coinType);
      console.error(error);
      throw error;
    });
    hit = { supply, until: Date.now() + CLUSTERS_CACHE_TTL_SEC * 1000 };
    memo.set(coinType, hit);
  }
  return hit.supply;
}
