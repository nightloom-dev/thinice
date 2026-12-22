import { route } from "../../../lib/http.ts";
import { market, quoter, sui } from "../clients.ts";
import { schema, tradeHandler } from "./handler.ts";

export const maxDuration = 60;

export const GET = route(schema, tradeHandler({ sui, quoter, market }));
