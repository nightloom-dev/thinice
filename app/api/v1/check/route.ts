import { after } from "next/server";
import { route } from "../../../../lib/http.ts";
import { CHECK_CLUSTERS_BUDGET_MS } from "../../../../lib/thresholds.ts";
import { aggregator, market, quoter, sui } from "../../clients.ts";
import { checkHandler, schema } from "./handler.ts";

export const maxDuration = 60; // кластеры досчитываются после ответа, ADR-0003

export const POST = route(schema, checkHandler({ sui, quoter, aggregator, market }, CHECK_CLUSTERS_BUDGET_MS, after));
