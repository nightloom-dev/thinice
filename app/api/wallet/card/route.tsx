import { route } from "../../../../lib/http.ts";
import { market, quoter, sui } from "../../clients.ts";
import { schema, walletCardHandler } from "./handler.ts";

export const maxDuration = 60;

export const GET = route(schema, walletCardHandler({ sui, quoter, market }));
