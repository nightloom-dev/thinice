import { z } from "zod";
import type { Store } from "../../../lib/cache.ts";
import { saveCard } from "../../../lib/card.ts";
import { ApiFailure } from "../../../lib/http.ts";
import { GRID_MAX_USD, GRID_MIN_USD, QUEUE_PRESETS_PCT } from "../../../lib/thresholds.ts";
import { LOFI } from "../../../src/contracts/network.ts";
import { schema as coin } from "../curve/handler.ts";
import { fullCalc, type Deps } from "../full.ts";
import { presetTokens } from "../supply.ts";

// strictObject: no numbers from the client beyond the contract.
export const schema = z.strictObject({
  coinType: coin.shape.type,
  amountUsd: z.number().min(GRID_MIN_USD).max(GRID_MAX_USD),
});

export const verdictHandler = (deps: Deps) =>
  async ({ coinType, amountUsd }: z.output<typeof schema>, { store }: { store: Store }) => {
    const { token, curves, curveError, returned, queue, queueAt, verdict, noSafe } =
      await fullCalc(deps, { coinType, amountUsd }, store);
    const { symbol, decimals, supply } = token.rights.token;
    const { checkpoint } = token.rights.stamp;
    // No checkpoint or decimals means the rights were not read: don't issue such a card.
    if (checkpoint === undefined || decimals === null) {
      throw new ApiFailure("UPSTREAM_UNAVAILABLE", "Could not read the token from Sui");
    }
    if (!curves) throw curveError;
    if (returned === null) throw new ApiFailure("NO_MARKET", "No exit price for this amount");

    const supplyUsd = coinType === LOFI && supply !== null ? queueAt(String(presetTokens(supply, QUEUE_PRESETS_PCT[2]))) : null;
    const id = await saveCard({
      coinType, symbol, amountUsd, verdict, checkpoint,
      iceHoldsUsd: curves.iceHoldsUsd,
      returnedUsd: returned,
      pricesAt: curves.stamp.at,
      queueUsd: Number.isFinite(queue) ? queue : null,
      ...(supplyUsd !== null && { supplyUsd }),
      ...(noSafe && { safe: noSafe.unknown ? "unknown" : "none" }),
    }, store);
    return { id };
  };
