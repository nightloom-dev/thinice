// POST /api/stress (contracts/api.md) без клиентов сети: их передаёт route.ts, в тестах — поддельные.
import { z } from "zod";
import { peek, type Store } from "../../../lib/cache.ts";
import { ApiFailure } from "../../../lib/http.ts";
import { QUEUE_PRESETS_PCT } from "../../../lib/thresholds.ts";
import { USDC } from "../../../lib/wallet/portfolio.ts";
import type { QueueSource, StressResponse } from "../../../src/contracts/api.ts";
import type { Cluster, ClusterReport } from "../../../src/contracts/clusters.ts";
import type { Quoter } from "../../../src/contracts/market.ts";
import type { SuiReader } from "../../../src/contracts/sui.ts";
import { schema as coin } from "../curve/handler.ts";
import { supplyOf } from "../supply.ts";

/** Источник X, общий с /api/simulate и /api/verdict. strictObject: лишних чисел от клиента не берём. */
export const xSchema = z.discriminatedUnion("source", [
  z.strictObject({ source: z.literal("cluster"), clusterId: z.string().optional() }),
  z.strictObject({ source: z.literal("holder") }),
  z.strictObject({ source: z.literal("preset"), supplyPct: z.literal(QUEUE_PRESETS_PCT) }),
]) satisfies z.ZodType<QueueSource>;

export const schema = z.object({
  coinType: coin.shape.type,
  // Нижняя граница — чтобы в единицах USDC не вышел ноль, верхняя — чтобы сумма оставалась точным целым.
  amountUsd: z.number().min(0.01).max(Number.MAX_SAFE_INTEGER / 10 ** USDC.decimals),
  x: xSchema,
});

const SUPPLY = "query($coin: String!) { coinMetadata(coinType: $coin) { supply } }";

/** Группа по id; без id — крупнейшая linked (ADR-0023): отчёт идёт по убыванию доли, creator — только по id. */
export const pickCluster = (clusters: Cluster[], clusterId?: string): Cluster | undefined =>
  clusters.find((cluster) => (clusterId === undefined ? cluster.kind === "linked" : cluster.id === clusterId));

/** X в минимальных единицах монеты. null — выпуск монеты неизвестен, долю от него не взять. */
async function queueTokens(sui: SuiReader, store: Store, coinType: string, x: QueueSource): Promise<bigint | null> {
  if (x.source === "preset") {
    const { coinMetadata } = await sui.query<{ coinMetadata: { supply: string | null } | null }>(SUPPLY, { coin: coinType });
    if (!coinMetadata) throw new ApiFailure("TOKEN_NOT_FOUND", "No such coin on Sui");
    const supply = await supplyOf(sui, store, coinType, coinMetadata.supply);
    // Десятые доли процента: 0.2 — это 2 из 1000.
    return supply === null ? null : (BigInt(supply) * BigInt(x.supplyPct * 10)) / 1000n;
  }
  // Кластеры за 2 с не найти (SPEC §9): берём отчёт /api/clusters из кэша.
  const report = await peek<ClusterReport>(store, "clusters", coinType);
  if (!report) throw new ApiFailure("INVALID_INPUT", "Clusters of this coin are not analysed yet: request /api/clusters first");
  const found = x.source === "holder" ? report.largestHolder : pickCluster(report.clusters, x.clusterId);
  if (!found) {
    throw new ApiFailure("INVALID_INPUT", x.source === "holder" ? "No largest holder is known for this coin" : "No such cluster for this coin");
  }
  return BigInt(found.tokens);
}

/** Отказ источника оставляет без числа только очередь; ошибки контракта (ApiFailure) идут наружу. */
function unknown(error: unknown): null {
  if (error instanceof ApiFailure) throw error;
  console.error(error);
  return null;
}

export const stressHandler = ({ sui, quoter }: { sui: SuiReader; quoter: Quoter }) =>
  async ({ coinType, amountUsd, x }: z.output<typeof schema>, { store }: { store: Store }): Promise<StressResponse> => {
    const [ahead, entry] = await Promise.all([
      queueTokens(sui, store, coinType, x).catch(unknown),
      quoter.quote(USDC.type, coinType, BigInt(Math.round(amountUsd * 10 ** USDC.decimals))),
    ]);
    if (!entry || entry.amountOut === 0n) throw new ApiFailure("NO_MARKET", "No market for this coin");
    // S(tokens) в долларах; null — маршрута продажи нет.
    const sell = async (tokens: bigint) => {
      if (tokens === 0n) return 0;
      const quote = await quoter.quote(coinType, USDC.type, tokens);
      return quote && Number(quote.amountOut) / 10 ** USDC.decimals;
    };
    const q = entry.amountOut;
    const [returnedUsd, before, after] = await Promise.all([
      sell(q),
      ahead === null ? null : sell(ahead).catch(unknown),
      ahead === null ? null : sell(ahead + q).catch(unknown),
    ]);
    return {
      returnedUsd,
      // S(X + Q) − S(X), SPEC §6.2. Шум маршрутизатора не должен давать отрицательную сумму.
      queueUsd: before === null || after === null ? null : Math.max(0, after - before),
      stamp: { source: "Cetus Aggregator", at: entry.at },
    };
  };
