import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { parseInput } from "../../../lib/ai.ts";
import { cached } from "../../../lib/cache.ts";
import { rateLimit, route } from "../../../lib/http.ts";
import { resolveInput, resolveWithoutAi } from "../../../lib/resolve.ts";
import { RESOLVE_CACHE_TTL_SEC } from "../../../lib/thresholds.ts";
import type { ResolveResult } from "../../../src/contracts/api.ts";
import { market, sui } from "../clients.ts";

const schema = z.object({ text: z.string().trim().min(1).max(20_000) });

/** Not cached: AI may answer a minute later. */
class AiUnavailable extends Error {}

export const POST = route(schema, async ({ text }, { store, ip }) => {
  // Only a real call spends the AI limit, not a cached response.
  const parse = async (input: string) => {
    await rateLimit(store, "ai", ip);
    const parsed = await parseInput(input, new Anthropic());
    if (!parsed) throw new AiUnavailable();
    return parsed;
  };
  // A separate cache: different posts about one coin don't spend the GeckoTerminal limit.
  let searchedAt: string | undefined;
  const search = async (ticker: string) => {
    const found = await cached(store, "search", ticker.toLowerCase(), RESOLVE_CACHE_TTL_SEC, () => market.search(ticker));
    searchedAt = found.at;
    return found.value;
  };
  const deps = { sui, market: { ...market, search }, parse };
  // When the source was asked, not when the response was built.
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
