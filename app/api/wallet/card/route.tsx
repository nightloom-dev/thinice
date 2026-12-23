import { route } from "../../../../lib/http.ts";
import { market, quoter, sui } from "../../clients.ts";
import { schema, walletCardHandler } from "./handler.ts";

export const maxDuration = 60; // ADR-0003: отчёт тот же, что у /api/wallet

export const GET = route(schema, walletCardHandler({ sui, quoter, market }));
