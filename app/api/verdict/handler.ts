// POST /api/verdict (contracts/api.md) без клиентов сети: их передаёт route.ts, в тестах — поддельные.
// Расчёт — общий fullCalc(): от клиента только монета и сумма (ADR-0025).
import { z } from "zod";
import type { Store } from "../../../lib/cache.ts";
import { saveCard } from "../../../lib/card.ts";
import { ApiFailure } from "../../../lib/http.ts";
import { GRID_MAX_USD, GRID_MIN_USD } from "../../../lib/thresholds.ts";
import { schema as coin } from "../curve/handler.ts";
import { fullCalc, type Deps } from "../full.ts";
import { pickCluster } from "../stress/handler.ts";

// strictObject: число, которого нет в контракте, отклоняется (INV-18).
export const schema = z.strictObject({
  coinType: coin.shape.type,
  // Вне сетки кривой считать нечего.
  amountUsd: z.number().min(GRID_MIN_USD).max(GRID_MAX_USD),
});

export const verdictHandler = (deps: Deps) =>
  async ({ coinType, amountUsd }: z.output<typeof schema>, { store }: { store: Store }) => {
    const { token, clusters, curves, curveError, returned, queueAt, verdict } =
      await fullCalc(deps, { coinType, amountUsd }, store);
    const { symbol, decimals } = token.rights.token;
    const { checkpoint } = token.rights.stamp;
    // Права не прочитались — нет ни чекпоинта, ни decimals: такой снимок не выпускаем.
    if (checkpoint === undefined || decimals === null) {
      throw new ApiFailure("UPSTREAM_UNAVAILABLE", "Could not read the token from Sui");
    }
    if (!curves) throw curveError;
    if (returned === null) throw new ApiFailure("NO_MARKET", "No exit price for this amount");

    const linked = clusters && pickCluster(clusters.clusters);
    const id = await saveCard({
      coinType, symbol, amountUsd, verdict, checkpoint,
      iceHoldsUsd: curves.iceHoldsUsd,
      returnedUsd: returned,
      pricesAt: curves.stamp.at,
      queueUsd: linked ? queueAt(linked.tokens) : null,
    }, store);
    return { id };
  };
