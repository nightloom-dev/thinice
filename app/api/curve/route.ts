import { route } from "../../../lib/http.ts";
import { quoter, sui } from "../clients.ts";
import { curveHandler, schema } from "./handler.ts";

export const GET = route(schema, curveHandler({ sui, quoter }), { rate: "screen" });
