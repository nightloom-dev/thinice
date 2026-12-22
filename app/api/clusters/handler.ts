import { z } from "zod";
import { cached, orPrevious, peek, sourceWatch, type Store } from "../../../lib/cache.ts";
import { findClusters } from "../../../lib/clusters.ts";
import { ApiFailure } from "../../../lib/http.ts";
import { readLiquidity } from "../../../lib/liquidity.ts";
import { readRights } from "../../../lib/rights.ts";
import { CLUSTERS_CACHE_TTL_SEC } from "../../../lib/thresholds.ts";
import type { ClusterReport, HolderScan } from "../../../src/contracts/clusters.ts";
import type { Check, Stamp } from "../../../src/contracts/common.ts";
import type { MarketData } from "../../../src/contracts/market.ts";
import type { SuiReader } from "../../../src/contracts/sui.ts";
import type { schema } from "../curve/handler.ts";
import { seenPools } from "../token/handler.ts";

const NO_CREATOR = "there is no creator group.";

/** For orPrevious the creator group is a second check. Its id only has to differ from clusters. */
const withCreatorGroup = ({ check }: { check: Check }): Check[] => [check, {
  ...check, id: "upgrade",
  status: check.status === "unknown" || check.detail.endsWith(NO_CREATOR) ? "unknown" : "ok",
}];

const notSearched = (detail: string, stamp: Stamp): ClusterReport => ({
  check: { id: "clusters", status: "unknown", title: "Linked wallets", detail, source: stamp.source },
  clusters: [], largestHolder: null, analysedWallets: 0, stamp,
});

const scanSchema = z.object({
  top: z.array(z.object({ address: z.string(), tokens: z.string().regex(/^\d+$/), supplyPct: z.number() })),
  stamp: z.object({ source: z.string(), at: z.string() }),
});

async function scannedHolder(store: Store, coinType: string): Promise<ClusterReport["largestHolder"]> {
  try {
    const scan: Pick<HolderScan, "top" | "stamp"> = scanSchema.parse(JSON.parse((await store.get(`holders:${coinType}`))!));
    return scan.top[0] ? { ...scan.top[0], scannedAt: scan.stamp.at } : null;
  } catch {
    return null;
  }
}

export const clustersHandler = ({ sui, market }: { sui: SuiReader; market: MarketData }) =>
  async ({ type }: z.output<typeof schema>, { store }: { store: Store }) => {
    const source = sourceWatch();
    // readRights turns a failed read of the publication into creator = null, the same as "no creator found".
    const rightsSource = sourceWatch();
    let creatorLost = false;
    let supplyLost = false; // the same for supply
    return (await cached<ClusterReport>(store, "clusters", type, CLUSTERS_CACHE_TTL_SEC, async () => {
      // The pools from the /api/token response give a complete report, so this is not a failure.
      const pools: MarketData["pools"] = (coinType) =>
        market.pools(coinType).catch(async (error: unknown) => (await seenPools(store, coinType)) ?? source.fail(error));
      // Only firstPool and stamp are used, so skip the candle request.
      const candles: MarketData["candles"] = () => Promise.reject(new Error("candles are not requested"));
      const watched = source.watch(sui);
      // watched: a failed read of the pool dates must not replace a good report.
      const [rights, liquidity] = await Promise.all([
        readRights(rightsSource.watch(sui), type), readLiquidity({ ...market, pools, candles }, type, watched),
      ]);
      if (!rights) throw new ApiFailure("TOKEN_NOT_FOUND", "No such coin on Sui");
      creatorLost = rightsSource.failed() && rights.creator === null;
      const supply = BigInt(rights.token.supply ?? 0);
      supplyLost = rightsSource.failed() && supply === 0n;
      const report = !liquidity.firstPool ? notSearched("The first pool of the coin is unknown", liquidity.stamp)
        : supply === 0n ? notSearched("The supply of the coin is unknown", rights.stamp)
        : await findClusters(watched, { coinType: type, firstPool: liquidity.firstPool, supply, creator: rights.creator });
      if (liquidity.firstPool && supply !== 0n && rights.creator === null)
        report.check.detail = `${report.check.detail.replace(/\.?$/, ".")} ${creatorLost
          ? "The creator could not be looked up: the data source failed" : "The creator is not identified"}, so ${NO_CREATOR}`;
      // /api/curve reads this cache too, so a source failure must not replace a good report.
      const old = await peek<ClusterReport>(store, "clusters", type);
      const chosen = orPrevious<ClusterReport>(report, old ?? undefined, source.failed() || creatorLost || supplyLost, withCreatorGroup);
      const holder = await scannedHolder(store, type);
      return holder ? { ...chosen, largestHolder: holder } : chosen;
    // A report cut short by a source failure is not fresh: the next request asks again.
    }, (report) => (creatorLost || supplyLost || (source.failed() && report.check.status === "unknown") ? 0 : CLUSTERS_CACHE_TTL_SEC))).value;
  };
