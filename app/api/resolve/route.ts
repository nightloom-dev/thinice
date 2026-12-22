// POST /api/resolve (contracts/api.md): ввод → тип и цель. Кэш 5 минут (SPEC §9).
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { parseInput } from "../../../lib/ai.ts";
import { cached } from "../../../lib/cache.ts";
import { rateLimit, route } from "../../../lib/http.ts";
import { createMarketData } from "../../../lib/market.ts";
import { resolveInput } from "../../../lib/resolve.ts";
import { createSuiReader } from "../../../lib/sui.ts";
import { RESOLVE_CACHE_TTL_SEC } from "../../../lib/thresholds.ts";

const GECKO_URL = "https://api.geckoterminal.com/api/v2";

const sui = createSuiReader({ url: process.env.SUI_GRAPHQL_URL || "https://graphql.mainnet.sui.io/graphql" });
const market = createMarketData({ baseUrl: GECKO_URL });

// Потолок только защищает сервер: длинный пост обрезает AI-разбор.
const schema = z.object({ text: z.string().trim().min(1).max(20_000) });

/** Отказ AI не кэшируем: через минуту он может ответить. */
class AiUnavailable extends Error {}

export const POST = route(schema, async ({ text }, { store, ip }) => {
  // Лимит AI тратит только настоящий вызов: не регулярные выражения и не ответ из кэша.
  // ponytail: кто ждёт тот же расчёт, получит и его RATE_LIMITED; понадобится — лимит вынести из расчёта.
  const parse = async (input: string) => {
    await rateLimit(store, "ai", ip);
    // Клиент на вызов: ключ и fetch SDK берёт при создании.
    const parsed = await parseInput(input, new Anthropic());
    if (!parsed) throw new AiUnavailable();
    return parsed;
  };
  try {
    return (await cached(store, "resolve", text, RESOLVE_CACHE_TTL_SEC,
      () => resolveInput(text, { sui, market, parse }))).value;
  } catch (error) {
    if (error instanceof AiUnavailable) return { kind: "unclear" };
    throw error;
  }
});
