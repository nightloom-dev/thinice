import { z } from "zod";
import type { Store } from "../../../../lib/cache.ts";
import { bestUsd, breakevenPct } from "../../../../lib/curve.ts";
import { ApiFailure } from "../../../../lib/http.ts";
import { GRID_MAX_USD, GRID_MIN_USD } from "../../../../lib/thresholds.ts";
import type { CheckResult } from "../../../../src/contracts/api.ts";
import { schema as coin } from "../../curve/handler.ts";
import { fullCalc, type Deps } from "../../full.ts";

export const schema = z.object({
  coinType: coin.shape.type,
  amountUsd: z.number().min(GRID_MIN_USD).max(GRID_MAX_USD),
});

/** `keep` is after() from next/server: without it Vercel freezes the cluster search with the response. */
export const checkHandler = (deps: Deps, clustersBudgetMs: number, keep: (search: Promise<unknown>) => void) =>
  async ({ coinType, amountUsd }: z.output<typeof schema>, { store }: { store: Store }): Promise<CheckResult> => {
    const { token, clusters, search, curves, curveError, checks, seller, returned, queue, leftAt, verdict, noSafe } =
      await fullCalc(deps, { coinType, amountUsd }, store, clustersBudgetMs);
    keep(search);
    const { checkpoint } = token.rights.stamp;
    // No checkpoint means the rights were not read.
    if (checkpoint === undefined) throw new ApiFailure("UPSTREAM_UNAVAILABLE", "Could not read the token from Sui");
    if (!curves) throw curveError;
    const breakeven = breakevenPct(curves, amountUsd);
    if (returned === null || breakeven === null) throw new ApiFailure("NO_MARKET", "No exit price for this amount");

    const holder = clusters?.largestHolder;
    const ahead = seller ? { source: "cluster" as const, ...seller }
      : holder ? { source: "holder" as const, ...holder }
      : null;
    // NaN: could not be calculated; null: wallets were checked only in part.
    const leftUsd = seller ? (Number.isFinite(queue) ? queue : null) : ahead ? await leftAt(ahead.tokens) : null;

    return {
      verdict: verdict.level,
      coinType, symbol: token.rights.token.symbol, amountUsd,
      exit: { bestUsd: bestUsd(curves, amountUsd), expectedUsd: returned, breakevenPct: breakeven },
      iceHoldsUsd: noSafe ? 0 : curves.iceHoldsUsd ?? 0,
      queue: ahead && { source: ahead.source, supplyPct: ahead.supplyPct, leftUsd },
      checks,
      checkpoint,
      generatedAt: new Date().toISOString(),
      pricesAt: curves.stamp.at,
    };
  };
