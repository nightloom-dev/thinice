// Полный расчёт для маршрутов: token, clusters и curve с их кэшем, потом decide(). От клиента — монета и сумма.
import { within, type Store } from "../../lib/cache.ts";
import { noSafeAmount, safetyOf } from "../../components/safe.ts";
import { type Exit, exitOf, proven } from "../../components/token-screen/model.ts";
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
 * `clustersBudgetMs` — сколько ждём кластеры; без него — до конца. Не дождались — вердикт предварительный (A-27),
 * а `search` маршрут удерживает через after(), чтобы отчёт дошёл до кэша.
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
  // После кластеров: верх кривой берётся из их кэша (A-15). Ошибку кривой разбирает маршрут.
  let curveError: unknown;
  const curves = await curveHandler({ sui, quoter })(input, context).catch((error: unknown) => {
    console.error(error);
    curveError = error;
    return null;
  });

  const clustersCheck = clusters?.check
    ?? noClusters(found === "late" ? "Preliminary: still checking linked wallets" : "Could not check linked wallets");
  const checks = [...token.rights.checks, token.sellable, clustersCheck, token.liquidity.entry.check, token.liquidity.feeCheck];

  // Те же входы decide(), что у ползунка: крупнейший linked, сумма по linked, NaN — очередь не посчитать.
  const linked = clusters?.clusters.filter((cluster) => cluster.kind === "linked") ?? [];
  const supplyPct = linked.reduce((sum, cluster) => sum + cluster.supplyPct, 0);
  const { decimals } = token.rights.token;
  /** Что останется, если впереди продадут `tokens` (в минимальных единицах); null — не посчитать. */
  const queueAt = (tokens: string | number) =>
    curves && decimals !== null ? queueUsd(curves, amountUsd, Number(tokens) / 10 ** decimals) : null;
  const returned = curves ? returnedUsd(curves, amountUsd) : null;
  // Кривая не покрывает группу (она за сеткой) — точная котировка, как у /api/stress на экране.
  const quotedQueue = async (tokens: string) => {
    const entry = await entryQuote(quoter, coinType, amountUsd);
    if (!entry || entry.amountOut === 0n) return null;
    return queueQuoteUsd(sellUsd(quoter, coinType), BigInt(tokens), entry.amountOut);
  };
  /** queueAt, а вне сетки — котировка; null — не посчиталось. */
  const leftAt = async (tokens: string) =>
    queueAt(tokens)
    ?? await quotedQueue(tokens).catch((error: unknown) => {
      console.error(error);
      return null;
    });
  // Как на экране токена: всё продавшая группа раньше тебя уже не продаст, а сумма за частью группы была бы ложной.
  const seller = linked[0] && BigInt(linked[0].tokens) > 0n ? linked[0] : undefined;
  const partial = clusters?.check.status === "unknown";
  /** Сумма для decide(): точная, а нет её — предел сверху, если он доказывает потерю (ADR-0037). Наружу предел не отдаём. */
  const judge = (exact: number | null, tokens: number, pct: number) => {
    const sum: Exit = exact === null && curves ? exitOf(curves, amountUsd, tokens, token.liquidity.tvlUsd) : { usd: exact };
    return { usd: proven(sum, amountUsd, pct), atMost: sum.atMost };
  };
  const left = curves && seller ? await leftAt(seller.tokens) : null;
  // Найденная часть вердикт не смягчает, но наружу её сумму не отдаём.
  const queue = partial || !curves || !seller ? null : left ?? NaN;
  const own = judge(returned, 0, CRACKING_LOSS_PCT);
  const ahead = curves && seller ? judge(left, decimals === null ? NaN : Number(seller.tokens) / 10 ** decimals, CRACKING_QUEUE_LOSS_PCT) : undefined;
  const decided = decide({
    // A-27: пока кластеры ищутся, decide() их проверку не получает — отсюда verdict.preliminary.
    checks: found === "late" ? checks.filter((check) => check !== clustersCheck) : checks,
    entryUsd: amountUsd, returnedUsd: own.usd, clusterQueueUsd: ahead ? ahead.usd ?? NaN : null,
    clustersSupplyPct: clusters ? supplyPct : null,
  }, { returned: own.atMost, queue: ahead?.atMost });
  // Причина с суммой за частью группы уходит на карточку и в explain: уровень оставляем, сумму убираем.
  const verdict = partial && decided.reason.checkId === "queue"
    ? { ...decided, reason: { ...decided.reason, text: "Linked wallets can sell before you, and not every wallet was checked", lossUsd: null } }
    : decided;

  // Как у ползунка и плана покупки: iceHoldsUsd чужих продаж и проверок не учитывает.
  const sellFirst = decide({ checks, entryUsd: amountUsd, returnedUsd: amountUsd, clusterQueueUsd: null, clustersSupplyPct: clusters ? supplyPct : null });
  const noSafe = noSafeAmount(safetyOf(checks), sellFirst);

  return { token, clusters, search, curves, curveError, checks, linked, seller, supplyPct, returned, queue, queueAt, leftAt, verdict, noSafe };
}
