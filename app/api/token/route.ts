import { route } from "../../../lib/http.ts";
import { aggregator, market, quoter, sui } from "../clients.ts";
import { schema } from "../curve/handler.ts";
import { tokenHandler } from "./handler.ts";

export const GET = route(schema, tokenHandler({ sui, quoter, aggregator, market }));
