// POST /api/explain (A-21) без клиентов сети. Расчёты и кэш — те же, что у token, curve и clusters:
// от клиента только монета, сумма и обещания, чисел из запроса нет.
import type Anthropic from "@anthropic-ai/sdk";
import type { AggregatorClient } from "@cetusprotocol/aggregator-sdk";
import { z } from "zod";
import { explain } from "../../../lib/ai.ts";
import { explanation } from "../../../lib/ai/render.ts";
import type { Store } from "../../../lib/cache.ts";
import { queueUsd, returnedUsd } from "../../../lib/curve.ts";
import { rateLimit } from "../../../lib/http.ts";
import { AI_MAX_CHARS } from "../../../lib/thresholds.ts";
import { decide } from "../../../lib/verdict.ts";
import type { ExplainInput, Fact } from "../../../src/contracts/ai.ts";
import type { Check } from "../../../src/contracts/common.ts";
import type { MarketData, Quoter } from "../../../src/contracts/market.ts";
import type { SuiReader } from "../../../src/contracts/sui.ts";
import { clustersHandler } from "../clusters/handler.ts";
import { curveHandler, schema as coin } from "../curve/handler.ts";
import { tokenHandler } from "../token/handler.ts";

export const schema = z.object({
  coinType: coin.shape.type,
  amountUsd: z.number().positive(),
  claims: z.array(z.object({
    quote: z.string().max(AI_MAX_CHARS),
    type: z.enum(["price_target", "safety", "liquidity", "holders", "other"]),
  })).max(50).default([]),
});

interface Deps { sui: SuiReader; quoter: Quoter; aggregator: AggregatorClient; market: MarketData; ai: () => Anthropic }

const money = (value: number) => value.toLocaleString("en-US", { style: "currency", currency: "USD" });

export const explainHandler = ({ sui, quoter, aggregator, market, ai }: Deps) =>
  async ({ coinType, amountUsd, claims }: z.output<typeof schema>, { store, ip }: { store: Store; ip: string }) => {
    const input = { type: coinType };
    const context = { store };
    const [token, clusters] = await Promise.all([
      tokenHandler({ sui, quoter, aggregator, market })(input, context),
      clustersHandler({ sui, market })(input, context).catch((error: unknown) => {
        console.error(error);
        return null;
      }),
    ]);
    // После кластеров: верх кривой берётся из их кэша (A-15). Нет рынка или источника — объясняем без кривой.
    const curves = await curveHandler({ sui, quoter })(input, context).catch((error: unknown) => {
      console.error(error);
      return null;
    });

    const clustersCheck: Check = clusters?.check ?? {
      id: "clusters", status: "unknown", title: "Linked wallets", detail: "Could not check linked wallets", source: "Sui GraphQL",
    };
    const checks = [...token.rights.checks, token.sellable, clustersCheck, token.liquidity.entry.check, token.liquidity.feeCheck];

    // Те же входы decide(), что у ползунка: крупнейший linked, сумма по linked, NaN — кривая кластер не покрывает.
    const linked = clusters?.clusters.filter((cluster) => cluster.kind === "linked") ?? [];
    const supplyPct = linked.reduce((sum, cluster) => sum + cluster.supplyPct, 0);
    const { decimals } = token.rights.token;
    const returned = curves ? returnedUsd(curves, amountUsd) : null;
    const queue = curves && linked[0]
      ? queueUsd(curves, amountUsd, decimals === null ? NaN : Number(linked[0].tokens) / 10 ** decimals) ?? NaN
      : null;
    const verdict = decide({
      checks, entryUsd: amountUsd, returnedUsd: returned, clusterQueueUsd: queue,
      clustersSupplyPct: clusters ? supplyPct : null,
    });

    const facts: Fact[] = [{ id: "amount_usd", about: "Your amount", value: money(amountUsd) }];
    const fact = (id: string, about: string, value: string) => facts.push({ id, about, value });
    if (returned !== null) fact("exit_usd", "You keep if price returns to where it was before you bought", money(returned));
    if (curves && curves.iceHoldsUsd !== null) fact("ice_holds_usd", "Ice holds up to", money(curves.iceHoldsUsd));
    if (queue !== null && Number.isFinite(queue)) fact("queue_usd", "You keep if linked wallets sell first", money(queue));
    if (linked.length) fact("linked_supply_pct", "Supply held by linked wallets", `${supplyPct.toFixed(1)}%`);

    const request: ExplainInput = { verdict, facts, claims, checks };
    // Лимит AI исчерпан — не ошибка, а шаблон (AC-7).
    const allowed = await rateLimit(store, "ai", ip).then(() => true, () => false);
    return allowed ? explain(request, ai()) : explanation(request, null);
  };
