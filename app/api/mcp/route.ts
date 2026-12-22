import { after } from "next/server";
import { route } from "../../../lib/http.ts";
import { CHECK_CLUSTERS_BUDGET_MS } from "../../../lib/thresholds.ts";
import { aggregator, market, quoter, sui } from "../clients.ts";
import { mcpHandler, schema } from "./handler.ts";

export const maxDuration = 60; // как у /api/v1/check: кластеры досчитываются после ответа

// rate: null — лимит тратит только вызов инструмента, а не initialize и tools/list.
export const POST = route(schema, mcpHandler({ sui, quoter, aggregator, market }, CHECK_CLUSTERS_BUDGET_MS, after), { rate: null });
