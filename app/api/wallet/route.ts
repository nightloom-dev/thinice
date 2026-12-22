import { route } from "../../../lib/http.ts";
import { market, quoter, sui } from "../clients.ts";
import { schema, walletHandler } from "./handler.ts";

export const maxDuration = 60;

export const GET = route(schema, walletHandler({ sui, quoter, market }));
