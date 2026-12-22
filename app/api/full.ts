import { within, type Store } from "../../lib/cache.ts";
import { type Exit, exitOf, noSafeAmount, proven, safetyOf } from "../../components/safe.ts";
import { queueUsd, returnedUsd } from "../../lib/curve.ts";
import { CRACKING_LOSS_PCT, CRACKING_QUEUE_LOSS_PCT } from "../../lib/thresholds.ts";
import { decide } from "../../lib/verdict.ts";
import type { Check } from "../../src/contracts/common.ts";
import { clustersHandler } from "./clusters/handler.ts";
import { curveHandler } from "./curve/handler.ts";
import { entryQuote, queueQuoteUsd, sellUsd } from "./quote.ts";
import { tokenHandler, type Deps } from "./token/handler.ts";

export type { Deps };

const noClusters = (detail: string): Check =>
  ({ id: "clusters", status: "unknown", title: "Linked wallets", detail, source: "Sui GraphQL" });

/**
 * No clustersBudgetMs: wait until clusters are ready. When late, the verdict is preliminary, and the route
 * keeps `search` alive through after() so the report reaches the cache.
 */
export async function fullCalc(
  { sui, quoter, aggregator, market }: Deps,
  { coinType, amountUsd }: { coinType: string; amountUsd: number },
  store: Store,
  clustersBudgetMs?: number,
) {
  const input = { type: coinType };
  const context = { store };
  const search = clustersHandler({ sui, market })(input, context).catch((error: unknown) => {
    console.error(error);
    return null;
  });
  const [token, found] = await Promise.all([
    tokenHandler({ sui, quoter, aggregator, market })(input, context),
    clustersBudgetMs === undefined ? search : within(search, clustersBudgetMs),
  ]);
  const clusters = found === "late" ? null : found;
  let curveError: unknown;
  const curves = await curveHandler({ sui, quoter })(input, context).catch((error: unknown) => {
    console.error(error);
    curveError = error;
    return null;
  });

  const clustersCheck = clusters?.check
    ?? noClusters(found === "late" ? "Preliminary: still checking linked wallets" : "Could not check linked wallets");
  const checks = [...token.rights.checks, token.sellable, clustersCheck, token.liquidity.entry.check, token.liquidity.feeCheck];

  // The same decide() inputs as the slider's.
  const linked = clusters?.clusters.filter((cluster) => cluster.kind === "linked") ?? [];
  const supplyPct = linked.reduce((sum, cluster) => sum + cluster.supplyPct, 0);
  const { decimals } = token.rights.token;
  const queueAt = (tokens: string | number) =>
    curves && decimals !== null ? queueUsd(curves, amountUsd, Number(tokens) / 10 ** decimals) : null;
  const returned = curves ? returnedUsd(curves, amountUsd) : null;
  const quotedQueue = async (tokens: string) => {
    const entry = await entryQuote(quoter, coinType, amountUsd);
    if (!entry || entry.amountOut === 0n) return null;
    return queueQuoteUsd(sellUsd(quoter, coinType), BigInt(tokens), entry.amountOut);
  };
  const leftAt = async (tokens: string) =>
    queueAt(tokens)
    ?? await quotedQueue(tokens).catch((error: unknown) => {
      console.error(error);
      return null;
    });
  // A group that has sold everything can't sell before you.
  const seller = linked[0] && BigInt(linked[0].tokens) > 0n ? linked[0] : undefined;
  const partial = clusters?.check.status === "unknown";
  /** For decide() only: without an exact amount, an upper bound that proves a loss. Never return it as the amount. */
  const judge = (exact: number | null, tokens: number, pct: number) => {
    const sum: Exit = exact === null && curves ? exitOf(curves, amountUsd, tokens, token.liquidity.tvlUsd) : { usd: exact };
    return { usd: proven(sum, amountUsd, pct), atMost: sum.atMost };
  };
  const left = curves && seller ? await leftAt(seller.tokens) : null;
  // A partial check still counts in the verdict, but its amount is not returned.
  const queue = partial || !curves || !seller ? null : left ?? NaN;
  const own = judge(returned, 0, CRACKING_LOSS_PCT);
  const ahead = curves && seller ? judge(left, decimals === null ? NaN : Number(seller.tokens) / 10 ** decimals, CRACKING_QUEUE_LOSS_PCT) : undefined;
  const decided = decide({
    // No clusters check makes the verdict preliminary.
    checks: found === "late" ? checks.filter((check) => check !== clustersCheck) : checks,
    entryUsd: amountUsd, returnedUsd: own.usd, clusterQueueUsd: ahead ? ahead.usd ?? NaN : null,
    clustersSupplyPct: clusters ? supplyPct : null,
  }, { returned: own.atMost, queue: ahead?.atMost });
  // This reason goes to the card and the explanation: an amount behind a part of a group would be false.
  const verdict = partial && decided.reason.checkId === "queue"
    ? { ...decided, reason: { ...decided.reason, text: "Linked wallets can sell before you, and not every wallet was checked", lossUsd: null } }
    : decided;

  // iceHoldsUsd ignores other people's sales and the checks.
  const sellFirst = decide({ checks, entryUsd: amountUsd, returnedUsd: amountUsd, clusterQueueUsd: null, clustersSupplyPct: clusters ? supplyPct : null });
  const noSafe = noSafeAmount(safetyOf(checks), sellFirst);

  return { token, clusters, search, curves, curveError, checks, linked, seller, supplyPct, returned, queue, queueAt, leftAt, verdict, noSafe };
}
