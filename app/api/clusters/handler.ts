// GET /api/clusters?type= (contracts/api.md) без клиентов сети: их передаёт route.ts, в тестах — поддельные.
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
import type { schema } from "../curve/handler.ts"; // вход тот же: `type` монеты
import { seenPools } from "../token/handler.ts";

const NO_CREATOR = "there is no creator group.";

/** Для orPrevious: найдена ли группа creator — вторая «проверка»; id любой, отличный от clusters. */
const withCreatorGroup = ({ check }: { check: Check }): Check[] => [check, {
  ...check, id: "upgrade",
  status: check.status === "unknown" || check.detail.endsWith(NO_CREATOR) ? "unknown" : "ok",
}];

/** Кластеры не искали: проверка unknown (contracts/api.md, «Общие правила»). */
const notSearched = (detail: string, stamp: Stamp): ClusterReport => ({
  check: { id: "clusters", status: "unknown", title: "Linked wallets", detail, source: stamp.source },
  clusters: [], largestHolder: null, analysedWallets: 0, stamp,
});

const scanSchema = z.object({
  top: z.array(z.object({ address: z.string(), tokens: z.string().regex(/^\d+$/), supplyPct: z.number() })),
  stamp: z.object({ source: z.string(), at: z.string() }),
});

/** Крупнейший из полного обхода `holders:<coinType>` (ADR-0024); ключа нет, он негодный или Redis отказал — null. */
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
    // readRights отказ публикации глотает (creator = null): отмечаем его отдельно от «создатель не найден».
    const rightsSource = sourceWatch();
    let creatorLost = false;
    let supplyLost = false; // то же для выпуска (ADR-0022): readRights отдаёт null и при отказе поиска
    return (await cached<ClusterReport>(store, "clusters", type, CLUSTERS_CACHE_TTL_SEC, async () => {
      // Отказал — берём пулы из ответа /api/token: отчёт по ним полный, отказом это не считаем.
      const pools: MarketData["pools"] = (coinType) =>
        market.pools(coinType).catch(async (error: unknown) => (await seenPools(store, coinType)) ?? source.fail(error));
      // Из отчёта берём только firstPool и stamp: свечи не запрашиваем, их отказ readLiquidity переводит в unknown.
      const candles: MarketData["candles"] = () => Promise.reject(new Error("candles are not requested"));
      const watched = source.watch(sui);
      // sui — даты пулов из сети (ADR-0020); через watched: отказ сети не затрёт хороший отчёт.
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
      // Без создателя группы creator нет: detail говорит об этом, а не молчит.
      if (liquidity.firstPool && supply !== 0n && rights.creator === null)
        report.check.detail = `${report.check.detail.replace(/\.?$/, ".")} ${creatorLost
          ? "The creator could not be looked up: the data source failed" : "The creator is not identified"}, so ${NO_CREATOR}`;
      // Отказ GeckoTerminal или GraphQL не затирает хороший отчёт (SPEC §13): из этого кэша читает и /api/curve.
      const old = await peek<ClusterReport>(store, "clusters", type);
      const chosen = orPrevious<ClusterReport>(report, old ?? undefined, source.failed() || creatorLost || supplyLost, withCreatorGroup);
      const holder = await scannedHolder(store, type);
      return holder ? { ...chosen, largestHolder: holder } : chosen;
    // unknown и отчёт без создателя или выпуска из-за отказа источника свежими не считаем: следующий запрос спросит заново.
    }, (report) => (creatorLost || supplyLost || (source.failed() && report.check.status === "unknown") ? 0 : CLUSTERS_CACHE_TTL_SEC))).value;
  };
