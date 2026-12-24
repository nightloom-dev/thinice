// POST /api/simulate (contracts/api.md) без клиентов сети: их передаёт route.ts, в тестах — поддельные.
import type { z } from "zod";
import type { Store } from "../../../lib/cache.ts";
import { proveQueue } from "../../../lib/simulate.ts";
import { USDC } from "../../../src/contracts/network.ts";
import type { QueueSource, SimulateResponse } from "../../../src/contracts/api.ts";
import type { ClusterReport } from "../../../src/contracts/clusters.ts";
import type { MarketData, Pool, Quoter } from "../../../src/contracts/market.ts";
import type { SuiReader } from "../../../src/contracts/sui.ts";
import { clustersHandler } from "../clusters/handler.ts";
import { METADATA, type Metadata } from "../curve/handler.ts";
import { pickCluster, type schema } from "../stress/handler.ts";
import { presetTokens, supplyOf } from "../supply.ts";
import { seenPools } from "../token/handler.ts";

const SUI = "0x2::sui::SUI";
/** id DEX в GeckoTerminal, для которых в lib/simulate есть сборщик. */
const DEXES = new Set(["cetus", "turbos-finance", "bluefin", "momentum"]);

const refuse = (reason: string): SimulateResponse => ({ ok: false, reason, curveUsd: null, leftUsd: null });

/** Чьи монеты продаём впереди и сколько; строка — почему продавать нечего. */
async function queueOf(sui: SuiReader, store: Store, coinType: string, x: QueueSource, report: ClusterReport) {
  const { clusters, largestHolder, check } = report;
  if (x.source === "holder") {
    return largestHolder
      ? { sellers: [largestHolder.address], sellTokens: BigInt(largestHolder.tokens) }
      : "No holder was found among analysed wallets";
  }
  if (x.source === "cluster") {
    const cluster = pickCluster(clusters, x.clusterId);
    if (cluster) return { sellers: cluster.wallets, sellTokens: BigInt(cluster.tokens) };
    return check.status === "unknown" ? check.detail : "No such linked group";
  }
  // Доля выпуска — гипотеза: продаём монеты всех известных крупных адресов.
  const sellers = [...clusters.flatMap((c) => c.wallets), ...(largestHolder ? [largestHolder.address] : [])];
  if (!sellers.length) return "No analysed wallets to simulate the sale with";
  const { coinMetadata } = await sui.query<Metadata>(METADATA, { coin: coinType });
  // Отказ поиска выпуска — тот же «неизвестен», маршрут не падает.
  const supply = coinMetadata && await supplyOf(sui, store, coinType, coinMetadata.supply).catch(() => null);
  if (!supply) return "The supply of the coin is unknown";
  return { sellers, sellTokens: presetTokens(supply, x.supplyPct) };
}

export const simulateHandler = ({ sui, quoter, market }: { sui: SuiReader; quoter: Quoter; market: MarketData }) => {
  const clusters = clustersHandler({ sui, market });
  return async ({ coinType, amountUsd, x }: z.output<typeof schema>, context: { store: Store }): Promise<SimulateResponse> => {
    // Тот же отчёт и из того же кэша, что на экране: id групп совпадают.
    const report = await clusters({ type: coinType }, context);
    const queue = await queueOf(sui, context.store, coinType, x, report);
    if (typeof queue === "string") return refuse(queue);

    // Пулы уже прочитал экран токена: на клик в GeckoTerminal не ходим; их нет — спрашиваем сами.
    const seen = await seenPools(context.store, coinType);
    const [pools, quote] = await Promise.all([
      seen ?? market.pools(coinType),
      quoter.quote(USDC.type, SUI, BigInt(Math.round(amountUsd * 10 ** USDC.decimals))),
    ]);
    // Крупный пул без сделок роутер обходит, доказательство в нём ничего не значит: мерим меньшим из TVL и оборота (ADR-0019).
    const traded = (p: Pool) => Math.min(p.tvlUsd, p.volume24hUsd) || 0;
    const pool = pools
      .filter((p) => DEXES.has(p.dex) && p.pair.split(" / ").includes("SUI"))
      .sort((a, b) => traded(b) - traded(a) || b.tvlUsd - a.tvlUsd)[0];
    if (!pool) return refuse("Only Cetus, Turbos, Bluefin and Momentum pools of this coin against SUI can be simulated, and none was found");
    if (!quote) return refuse("No route to buy SUI for this amount");

    const buyMist = quote.amountOut;
    const proof = await proveQueue(sui, { coinType, pool: pool.address, buyMist, ...queue });
    if (!proof.ok) return refuse(proof.reason);
    // Меньшая продажа под видом заданной доли выпуска — неверное доказательство.
    if (x.source === "preset" && BigInt(proof.soldTokens) < queue.sellTokens) {
      return refuse(`The coins of the analysed wallets that can be sold in a simulation are less than ${x.supplyPct}% of supply`);
    }
    const usd = (mist: string) => (Number(mist) * amountUsd) / Number(buyMist);
    return { ...proof, curveUsd: usd(proof.curveSui), leftUsd: usd(proof.leftSui) };
  };
};
