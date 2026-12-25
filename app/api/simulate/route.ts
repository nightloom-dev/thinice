// POST /api/simulate: доказательство очереди в сети, без кэша (SPEC §9, contracts/api.md).
import { route } from "../../../lib/http.ts";
import { market, quoter, sui } from "../clients.ts";
import { schema } from "../stress/handler.ts"; // вход тот же, что у /api/stress
import { simulateHandler } from "./handler.ts";

export const maxDuration = 60; // отчёт кластеров без кэша считается ~10 с (ADR-0003)

export const POST = route(schema, simulateHandler({ sui, quoter, market }), { rate: "screen" });
