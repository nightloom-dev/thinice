// GET /api/clusters?type= (contracts/api.md) без клиентов сети: их передаёт route.ts, в тестах — поддельные.
import type { z } from "zod";
import { cached, type Store } from "../../../lib/cache.ts";
import { findClusters } from "../../../lib/clusters.ts";
import { ApiFailure } from "../../../lib/http.ts";
import { readLiquidity } from "../../../lib/liquidity.ts";
import { readRights } from "../../../lib/rights.ts";
import { CLUSTERS_CACHE_TTL_SEC } from "../../../lib/thresholds.ts";
import type { ClusterReport } from "../../../src/contracts/clusters.ts";
import type { Stamp } from "../../../src/contracts/common.ts";
import type { MarketData } from "../../../src/contracts/market.ts";
import type { SuiReader } from "../../../src/contracts/sui.ts";
import type { schema } from "../curve/handler.ts"; // вход тот же: `type` монеты

/** Кластеры не искали: проверка unknown (contracts/api.md, «Общие правила»). */
const notSearched = (detail: string, stamp: Stamp): ClusterReport => ({
  check: { id: "clusters", status: "unknown", title: "Linked wallets", detail, source: stamp.source },
  clusters: [], largestHolder: null, analysedWallets: 0, stamp,
});

export const clustersHandler = ({ sui, market }: { sui: SuiReader; market: MarketData }) =>
  async ({ type }: z.output<typeof schema>, { store }: { store: Store }) =>
    (await cached<ClusterReport>(store, "clusters", type, CLUSTERS_CACHE_TTL_SEC, async () => {
      const [rights, liquidity] = await Promise.all([readRights(sui, type), readLiquidity(market, type)]);
      if (!rights) throw new ApiFailure("TOKEN_NOT_FOUND", "No such coin on Sui");
      const supply = BigInt(rights.token.supply ?? 0);
      if (!liquidity.firstPool) return notSearched("The first pool of the coin is unknown", liquidity.stamp);
      if (supply === 0n) return notSearched("The supply of the coin is unknown", rights.stamp);
      return findClusters(sui, { coinType: type, firstPool: liquidity.firstPool, supply, creator: rights.creator });
    })).value;
