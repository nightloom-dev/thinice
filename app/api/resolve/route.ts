// POST /api/resolve (contracts/api.md): ввод → тип и цель. Кэш 5 минут (SPEC §9).
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { parseInput } from "../../../lib/ai.ts";
import { cached } from "../../../lib/cache.ts";
import { rateLimit, route } from "../../../lib/http.ts";
import { resolveInput, resolveWithoutAi } from "../../../lib/resolve.ts";
import { RESOLVE_CACHE_TTL_SEC } from "../../../lib/thresholds.ts";
import type { ResolveResult } from "../../../src/contracts/api.ts";
import { market, sui } from "../clients.ts";

// Потолок только защищает сервер: длинный пост обрезает AI-разбор.
const schema = z.object({ text: z.string().trim().min(1).max(20_000) });

/** Ответ, собранный без AI, не кэшируем: через минуту он может ответить. */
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
  // Поиск по тикеру — свой кэш: разные посты про одну монету не тратят лимит GeckoTerminal (A-5),
  // а при отказе источника cached() отдаёт прежний список.
  let searchedAt: string | undefined;
  const search = async (ticker: string) => {
    const found = await cached(store, "search", ticker.toLowerCase(), RESOLVE_CACHE_TTL_SEC, () => market.search(ticker));
    searchedAt = found.at;
    return found.value;
  };
  const deps = { sui, market: { ...market, search }, parse };
  // Отметка списка — когда спросили источник, а не когда собрали ответ (ADR-0016).
  const stamped = (result: ResolveResult) => result.kind === "choose" && searchedAt
    ? { ...result, stamp: { ...result.stamp, at: searchedAt } } : result;
  try {
    return (await cached(store, "resolve", text, RESOLVE_CACHE_TTL_SEC,
      async () => stamped(await resolveInput(text, deps)))).value;
  } catch (error) {
    if (error instanceof AiUnavailable) return stamped(await resolveWithoutAi(text, deps.market));
    throw error;
  }
}, { rate: "screen" });
