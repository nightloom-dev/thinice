// GET /api/clusters?type= (contracts/api.md) без клиентов сети: их передаёт route.ts, в тестах — поддельные.
import type { z } from "zod";
import { cached, orPrevious, peek, sourceWatch, type Store } from "../../../lib/cache.ts";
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
  async ({ type }: z.output<typeof schema>, { store }: { store: Store }) => {
    const source = sourceWatch();
    return (await cached<ClusterReport>(store, "clusters", type, CLUSTERS_CACHE_TTL_SEC, async () => {
      const pools: MarketData["pools"] = (coinType) => market.pools(coinType).catch(source.fail);
      // Из отчёта берём только firstPool и stamp: свечи не запрашиваем, их отказ readLiquidity переводит в unknown.
      const candles: MarketData["candles"] = () => Promise.reject(new Error("candles are not requested"));
      const watched = source.watch(sui);
      // sui — даты пулов из сети (ADR-0020); через watched: отказ сети не затрёт хороший отчёт.
      const [rights, liquidity] = await Promise.all([
        readRights(sui, type), readLiquidity({ ...market, pools, candles }, type, watched),
      ]);
      if (!rights) throw new ApiFailure("TOKEN_NOT_FOUND", "No such coin on Sui");
      const supply = BigInt(rights.token.supply ?? 0);
      const report = !liquidity.firstPool ? notSearched("The first pool of the coin is unknown", liquidity.stamp)
        : supply === 0n ? notSearched("The supply of the coin is unknown", rights.stamp)
        : await findClusters(watched, { coinType: type, firstPool: liquidity.firstPool, supply, creator: rights.creator });
      // Без создателя группы creator нет: detail говорит об этом, а не молчит.
      if (liquidity.firstPool && supply !== 0n && rights.creator === null)
        report.check.detail = `${report.check.detail.replace(/\.?$/, ".")} The creator is not identified, so there is no creator group.`;
      // Отказ GeckoTerminal или GraphQL не затирает хороший отчёт (SPEC §13): из этого кэша читает и /api/curve.
      const old = await peek<ClusterReport>(store, "clusters", type);
      return orPrevious<ClusterReport>(report, old ?? undefined, source.failed(), (part) => [part.check]);
    // unknown из-за отказа источника свежим не считаем: следующий запрос спросит источник заново.
    }, (report) => (source.failed() && report.check.status === "unknown" ? 0 : CLUSTERS_CACHE_TTL_SEC))).value;
  };
