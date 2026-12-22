import { route } from "../../../lib/http.ts";
import { market, quoter, sui } from "../clients.ts";
import { schema, walletHandler } from "./handler.ts";

export const maxDuration = 60; // ADR-0003

export const GET = route(schema, walletHandler({ sui, quoter, market }));
