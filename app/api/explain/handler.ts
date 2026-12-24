// POST /api/explain (A-21) без клиентов сети. Расчёты и кэш — те же, что у token, curve и clusters:
// от клиента только монета, сумма и обещания, чисел из запроса нет.
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { explain } from "../../../lib/ai.ts";
import type { Store } from "../../../lib/cache.ts";
import { rateLimit } from "../../../lib/http.ts";
import { AI_MAX_CHARS } from "../../../lib/thresholds.ts";
import type { ExplainInput, Fact } from "../../../src/contracts/ai.ts";
import type { ExplainResponse } from "../../../src/contracts/api.ts";
import { schema as coin } from "../curve/handler.ts";
import { fullCalc, type Deps } from "../full.ts";

export const schema = z.object({
  coinType: coin.shape.type,
  amountUsd: z.number().positive(),
  claims: z.array(z.object({
    quote: z.string().max(AI_MAX_CHARS),
    type: z.enum(["price_target", "safety", "liquidity", "holders", "other"]),
  })).max(50).default([]),
});

const money = (value: number) => value.toLocaleString("en-US", { style: "currency", currency: "USD" });

export const explainHandler = ({ sui, quoter, aggregator, market, ai }: Deps & { ai: () => Anthropic }) =>
  async ({ coinType, amountUsd, claims }: z.output<typeof schema>, { store, ip }: { store: Store; ip: string }): Promise<ExplainResponse> => {
    // Нет рынка или источника — объясняем без кривой.
    const { token, clusters, curves, checks, supplyPct, returned, queue, verdict, noSafe } =
      await fullCalc({ sui, quoter, aggregator, market }, { coinType, amountUsd }, store);

    const facts: Fact[] = [{ id: "amount_usd", about: "Your amount", value: money(amountUsd) }];
    const fact = (id: string, about: string, value: string) => facts.push({ id, about, value });
    // Продать нельзя — сумм выхода нет и в тексте, как на экране.
    if (token.sellable.status !== "danger") {
      if (returned !== null) fact("exit_usd", "You keep if price returns to where it was before you bought", money(returned));
      if (curves && curves.iceHoldsUsd !== null && !noSafe) fact("ice_holds_usd", "Ice holds up to", money(Math.floor(curves.iceHoldsUsd))); // вниз, как usdFloor на экране
      if (queue !== null && Number.isFinite(queue)) fact("queue_usd", "You keep if linked wallets sell first", money(queue));
    }
    // Округлилась до нуля (на экране «under 0.01%») — долю не называем.
    const share = (id: string, about: string, pct: number) => {
      const rounded = Number(pct.toFixed(2));
      if (rounded > 0) fact(id, about, `${rounded}%`);
    };
    // Проверка не закончена: доля найденной части читалась бы как полная.
    if (clusters && clusters.check.status !== "unknown") {
      share("linked_supply_pct", "Supply held by linked wallets", supplyPct);
      const creator = clusters.clusters.find((cluster) => cluster.kind === "creator");
      if (creator) share("creator_supply_pct", "Supply held by the creator", creator.supplyPct);
    }

    const request: ExplainInput = { verdict, facts, claims, checks };
    // Лимит AI исчерпан — не ошибка, а шаблон (AC-7).
    const allowed = await rateLimit(store, "ai", ip).then(() => true, () => false);
    return { ...await explain(request, allowed ? ai() : null), level: verdict.level, pricesAt: curves?.stamp.at ?? null };
  };
