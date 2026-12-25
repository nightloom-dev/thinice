import Anthropic from "@anthropic-ai/sdk";
import { route } from "../../../lib/http.ts";
import { aggregator, market, quoter, sui } from "../clients.ts";
import { explainHandler, schema } from "./handler.ts";

export const maxDuration = 60; // ждёт кластеры, ADR-0003

// Клиент на вызов: ключ и fetch SDK берёт при создании.
export const POST = route(schema, explainHandler({ sui, quoter, aggregator, market, ai: () => new Anthropic() }), { rate: "screen" });
