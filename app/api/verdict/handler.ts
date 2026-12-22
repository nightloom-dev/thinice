// POST /api/verdict (contracts/api.md) без клиентов сети: их передаёт route.ts, в тестах — поддельные.
// Расчёт — общий fullCalc(): от клиента только монета, сумма и источник X.
import { z } from "zod";
import type { Store } from "../../../lib/cache.ts";
import { saveCard } from "../../../lib/card.ts";
import { ApiFailure } from "../../../lib/http.ts";
import { GRID_MAX_USD, GRID_MIN_USD } from "../../../lib/thresholds.ts";
import type { QueueSource } from "../../../src/contracts/api.ts";
import type { ClusterReport } from "../../../src/contracts/clusters.ts";
import { schema as coin } from "../curve/handler.ts";
import { fullCalc, type Deps } from "../full.ts";
import { pickCluster, xSchema } from "../stress/handler.ts";
import { presetTokens } from "../supply.ts";

// strictObject: число, которого нет в контракте, отклоняется (INV-18).
export const schema = z.strictObject({
  coinType: coin.shape.type,
  // Вне сетки кривой считать нечего.
  amountUsd: z.number().min(GRID_MIN_USD).max(GRID_MAX_USD),
  x: xSchema,
});

/** X в минимальных единицах монеты. null — такого источника не нашли или выпуск неизвестен. */
function ahead(x: QueueSource, clusters: ClusterReport | null, supply: string | null): number | null {
  if (x.source === "preset") return supply === null ? null : Number(presetTokens(supply, x.supplyPct));
  if (x.source === "holder") return clusters?.largestHolder ? Number(clusters.largestHolder.tokens) : null;
  const cluster = clusters && pickCluster(clusters.clusters, x.clusterId);
  if (clusters && !cluster && x.clusterId !== undefined) throw new ApiFailure("INVALID_INPUT", "No such cluster for this coin");
  return cluster ? Number(cluster.tokens) : null;
}

export const verdictHandler = (deps: Deps) =>
  async ({ coinType, amountUsd, x }: z.output<typeof schema>, { store }: { store: Store }) => {
    const { token, clusters, curves, curveError, returned, queueAt, verdict } =
      await fullCalc(deps, { coinType, amountUsd }, store);
    const { symbol, decimals, supply } = token.rights.token;
    const { checkpoint } = token.rights.stamp;
    // Права не прочитались — нет ни чекпоинта, ни decimals: такой снимок не выпускаем.
    if (checkpoint === undefined || decimals === null) {
      throw new ApiFailure("UPSTREAM_UNAVAILABLE", "Could not read the token from Sui");
    }
    if (!curves) throw curveError;
    if (returned === null) throw new ApiFailure("NO_MARKET", "No exit price for this amount");

    const source = ahead(x, clusters, supply);
    const id = await saveCard({
      coinType, symbol, amountUsd, verdict, checkpoint,
      iceHoldsUsd: curves.iceHoldsUsd,
      returnedUsd: returned,
      pricesAt: curves.stamp.at,
      queueUsd: source === null ? null : queueAt(source),
    }, store);
    return { id };
  };
