// POST /api/verdict (contracts/api.md) без клиентов сети: их передаёт route.ts, в тестах — поддельные.
// Расчёты и кэш — те же, что у token, curve и clusters: от клиента только монета, сумма и источник X.
import type { AggregatorClient } from "@cetusprotocol/aggregator-sdk";
import { z } from "zod";
import type { Store } from "../../../lib/cache.ts";
import { saveCard } from "../../../lib/card.ts";
import { queueUsd, returnedUsd } from "../../../lib/curve.ts";
import { ApiFailure } from "../../../lib/http.ts";
import { GRID_MAX_USD, GRID_MIN_USD, QUEUE_PRESETS_PCT } from "../../../lib/thresholds.ts";
import { decide } from "../../../lib/verdict.ts";
import type { QueueSource } from "../../../src/contracts/api.ts";
import type { ClusterReport } from "../../../src/contracts/clusters.ts";
import type { Check } from "../../../src/contracts/common.ts";
import type { MarketData, Quoter } from "../../../src/contracts/market.ts";
import type { SuiReader } from "../../../src/contracts/sui.ts";
import { clustersHandler } from "../clusters/handler.ts";
import { curveHandler, schema as coin } from "../curve/handler.ts";
import { tokenHandler } from "../token/handler.ts";

// strictObject: число, которого нет в контракте, отклоняется (INV-18).
export const schema = z.strictObject({
  coinType: coin.shape.type,
  // Вне сетки кривой считать нечего.
  amountUsd: z.number().min(GRID_MIN_USD).max(GRID_MAX_USD),
  x: z.discriminatedUnion("source", [
    z.strictObject({ source: z.literal("cluster"), clusterId: z.string().optional() }),
    z.strictObject({ source: z.literal("holder") }),
    z.strictObject({ source: z.literal("preset"), supplyPct: z.literal(QUEUE_PRESETS_PCT) }),
  ]) satisfies z.ZodType<QueueSource>,
});

interface Deps { sui: SuiReader; quoter: Quoter; aggregator: AggregatorClient; market: MarketData }

/** X в минимальных единицах монеты. null — такого источника не нашли или выпуск неизвестен. */
function ahead(x: QueueSource, clusters: ClusterReport | null, supply: string | null): number | null {
  if (x.source === "preset") return supply === null ? null : (Number(supply) * x.supplyPct) / 100;
  if (x.source === "holder") return clusters?.largestHolder ? Number(clusters.largestHolder.tokens) : null;
  if (x.clusterId === undefined) return clusters?.clusters[0] ? Number(clusters.clusters[0].tokens) : null;
  const cluster = clusters?.clusters.find((c) => c.id === x.clusterId);
  if (clusters && !cluster) throw new ApiFailure("INVALID_INPUT", "No such cluster for this coin");
  return cluster ? Number(cluster.tokens) : null;
}

export const verdictHandler = ({ sui, quoter, aggregator, market }: Deps) =>
  async ({ coinType, amountUsd, x }: z.output<typeof schema>, { store }: { store: Store }) => {
    const input = { type: coinType };
    const context = { store };
    const [token, clusters] = await Promise.all([
      tokenHandler({ sui, quoter, aggregator, market })(input, context),
      clustersHandler({ sui, market })(input, context).catch((error: unknown) => {
        console.error(error);
        return null;
      }),
    ]);
    const { symbol, decimals, supply } = token.rights.token;
    const { checkpoint } = token.rights.stamp;
    // Права не прочитались — нет ни чекпоинта, ни decimals: такой снимок не выпускаем.
    if (checkpoint === undefined || decimals === null) {
      throw new ApiFailure("UPSTREAM_UNAVAILABLE", "Could not read the token from Sui");
    }
    // После кластеров: верх кривой берётся из их кэша (A-15).
    const curves = await curveHandler({ sui, quoter })(input, context);
    const returned = returnedUsd(curves, amountUsd);
    if (returned === null) throw new ApiFailure("NO_MARKET", "No exit price for this amount");

    const queueAt = (units: number) => queueUsd(curves, amountUsd, units / 10 ** decimals);
    const source = ahead(x, clusters, supply);

    const clustersCheck: Check = clusters?.check ?? {
      id: "clusters", status: "unknown", title: "Linked wallets", detail: "Could not check linked wallets", source: "Sui GraphQL",
    };
    // Те же входы decide(), что у ползунка: крупнейший linked (не выбранный X), NaN — кривая кластер не покрывает.
    const linked = clusters?.clusters.filter((cluster) => cluster.kind === "linked") ?? [];
    const verdict = decide({
      checks: [...token.rights.checks, token.sellable, clustersCheck, token.liquidity.entry.check, token.liquidity.feeCheck],
      entryUsd: amountUsd,
      returnedUsd: returned,
      clusterQueueUsd: linked[0] ? queueAt(Number(linked[0].tokens)) ?? NaN : null,
      clustersSupplyPct: clusters ? linked.reduce((sum, cluster) => sum + cluster.supplyPct, 0) : null,
    });

    const id = await saveCard({
      coinType, symbol, amountUsd, verdict, checkpoint,
      iceHoldsUsd: curves.iceHoldsUsd,
      returnedUsd: returned,
      queueUsd: source === null ? null : queueAt(source),
    }, store);
    return { id };
  };
