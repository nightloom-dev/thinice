// Полный расчёт для маршрутов: token, clusters и curve с их кэшем, потом decide(). От клиента — монета и сумма.
import type { AggregatorClient } from "@cetusprotocol/aggregator-sdk";
import type { Store } from "../../lib/cache.ts";
import { queueUsd, returnedUsd } from "../../lib/curve.ts";
import { decide } from "../../lib/verdict.ts";
import type { ClusterReport } from "../../src/contracts/clusters.ts";
import type { Check } from "../../src/contracts/common.ts";
import type { MarketData, Quoter } from "../../src/contracts/market.ts";
import type { SuiReader } from "../../src/contracts/sui.ts";
import { clustersHandler } from "./clusters/handler.ts";
import { curveHandler } from "./curve/handler.ts";
import { tokenHandler } from "./token/handler.ts";

export interface Deps { sui: SuiReader; quoter: Quoter; aggregator: AggregatorClient; market: MarketData }

const noClusters = (detail: string): Check =>
  ({ id: "clusters", status: "unknown", title: "Linked wallets", detail, source: "Sui GraphQL" });

/** null в `value` — не дождались за `ms`. Сам расчёт идёт дальше и ложится в кэш маршрута. */
async function within<T>(promise: Promise<T>, ms: number): Promise<{ value: T } | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), ms); });
  try {
    return await Promise.race([promise.then((value) => ({ value })), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** `clustersBudgetMs` — сколько ждём кластеры; без него — до конца. */
export async function fullCalc(
  { sui, quoter, aggregator, market }: Deps,
  { coinType, amountUsd }: { coinType: string; amountUsd: number },
  store: Store,
  clustersBudgetMs?: number,
) {
  const input = { type: coinType };
  const context = { store };
  const search = clustersHandler({ sui, market })(input, context).catch((error: unknown): null => {
    console.error(error);
    return null;
  });
  const [token, found] = await Promise.all([
    tokenHandler({ sui, quoter, aggregator, market })(input, context),
    clustersBudgetMs === undefined ? search.then((value) => ({ value })) : within<ClusterReport | null>(search, clustersBudgetMs),
  ]);
  const clusters = found?.value ?? null;
  // После кластеров: верх кривой берётся из их кэша (A-15). Ошибку кривой разбирает маршрут.
  let curveError: unknown;
  const curves = await curveHandler({ sui, quoter })(input, context).catch((error: unknown) => {
    console.error(error);
    curveError = error;
    return null;
  });

  const clustersCheck = clusters?.check ?? noClusters(found
    ? "Could not check linked wallets"
    : "Preliminary: still checking linked wallets");
  const checks = [...token.rights.checks, token.sellable, clustersCheck, token.liquidity.entry.check, token.liquidity.feeCheck];

  // Те же входы decide(), что у ползунка: крупнейший linked, сумма по linked, NaN — кривая кластер не покрывает.
  const linked = clusters?.clusters.filter((cluster) => cluster.kind === "linked") ?? [];
  const supplyPct = linked.reduce((sum, cluster) => sum + cluster.supplyPct, 0);
  const { decimals } = token.rights.token;
  /** Очередь за `tokens` в минимальных единицах; NaN — не посчитать. */
  const queueAt = (tokens: string) =>
    (curves && decimals !== null ? queueUsd(curves, amountUsd, Number(tokens) / 10 ** decimals) : null) ?? NaN;
  const returned = curves ? returnedUsd(curves, amountUsd) : null;
  const queue = curves && linked[0] ? queueAt(linked[0].tokens) : null;
  const verdict = decide({
    checks, entryUsd: amountUsd, returnedUsd: returned, clusterQueueUsd: queue,
    clustersSupplyPct: clusters ? supplyPct : null,
  });

  return { token, clusters, curves, curveError, checks, linked, supplyPct, returned, queue, queueAt, verdict };
}
