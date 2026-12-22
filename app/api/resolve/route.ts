// POST /api/resolve (contracts/api.md): ввод → тип и цель. Кэш 5 минут (SPEC §9).
import { z } from "zod";
import { cached } from "../../../lib/cache.ts";
import { route } from "../../../lib/http.ts";
import { createMarketData } from "../../../lib/market.ts";
import { resolveInput } from "../../../lib/resolve.ts";
import { createSuiReader } from "../../../lib/sui.ts";
import { RESOLVE_CACHE_TTL_SEC } from "../../../lib/thresholds.ts";

const GECKO_URL = "https://api.geckoterminal.com/api/v2";

const sui = createSuiReader({ url: process.env.SUI_GRAPHQL_URL || "https://graphql.mainnet.sui.io/graphql" });
const market = createMarketData({ baseUrl: GECKO_URL });

// Потолок только защищает сервер: длинный пост обрезает AI-разбор.
const schema = z.object({ text: z.string().trim().min(1).max(20_000) });

export const POST = route(schema, async ({ text }, { store }) =>
  (await cached(store, "resolve", text, RESOLVE_CACHE_TTL_SEC, () => resolveInput(text, { sui, market }))).value);
