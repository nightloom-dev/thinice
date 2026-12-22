import { route } from "../../../lib/http.ts";
import { market, quoter, sui } from "../clients.ts";
import { schema } from "../stress/handler.ts";
import { simulateHandler } from "./handler.ts";

export const maxDuration = 60; // a cluster report that isn't cached takes about 10 s

export const POST = route(schema, simulateHandler({ sui, quoter, market }), { rate: "screen" });
