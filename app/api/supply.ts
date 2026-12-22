// Выпуск монеты, у которой `coinMetadata.supply` пуст (ADR-0022): общий для curve, stress и simulate.
import { peek, type Store } from "../../lib/cache.ts";
import { readSupply } from "../../lib/rights.ts";
import { CLUSTERS_CACHE_TTL_SEC } from "../../lib/thresholds.ts";
import type { TokenResponse } from "../../src/contracts/api.ts";
import type { SuiReader } from "../../src/contracts/sui.ts";

// ponytail: память одного инстанса; на соседнем выручает только cache:token, иначе ещё один поиск (~1 с).
const found = new WeakMap<Store, Map<string, { supply: Promise<string | null>; until: number }>>();

/** Доля выпуска из пресета (0.2, 0.5, 1 процент) в минимальных единицах, вниз до целого. */
export const presetTokens = (supply: string, supplyPct: number): bigint =>
  // Десятые доли процента: 0.2 — это 2 из 1000.
  (BigInt(supply) * BigInt(supplyPct * 10)) / 1000n;

/** `known` — то, что в `coinMetadata.supply`. null — выпуск не нашли; отказ источника уходит наружу. */
export async function supplyOf(sui: SuiReader, store: Store, coinType: string, known: string | null): Promise<string | null> {
  if (known !== null) return known;
  // readRights экрана токена уже искал выпуск: берём его из кэша маршрута.
  const seen = (await peek<TokenResponse>(store, "token", coinType))?.rights?.token.supply;
  if (seen) return seen;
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
