import { route } from "../../../lib/http.ts";
import { aggregator, market, quoter, sui } from "../clients.ts";
import { schema, verdictHandler } from "./handler.ts";

export const maxDuration = 60; // внутри — расчёт кластеров (ADR-0003)

export const POST = route(schema, verdictHandler({ sui, quoter, aggregator, market }));
