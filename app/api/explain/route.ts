import Anthropic from "@anthropic-ai/sdk";
import { route } from "../../../lib/http.ts";
import { aggregator, market, quoter, sui } from "../clients.ts";
import { explainHandler, schema } from "./handler.ts";

export const maxDuration = 60;

export const POST = route(schema, explainHandler({ sui, quoter, aggregator, market, ai: () => new Anthropic() }), { rate: "screen" });
