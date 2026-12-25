import { route } from "../../../lib/http.ts";
import { market, sui } from "../clients.ts";
import { schema } from "../curve/handler.ts";
import { clustersHandler } from "./handler.ts";

export const maxDuration = 60; // ADR-0003

export const GET = route(schema, clustersHandler({ sui, market }), { rate: "screen" });
