import { route } from "../../../lib/http.ts";
import { market, quoter, sui } from "../clients.ts";
import { liveSchema, liveWalletHandler } from "./handler.ts";

export const maxDuration = 60;

export const GET = route(liveSchema, liveWalletHandler({ sui, quoter, market }));
