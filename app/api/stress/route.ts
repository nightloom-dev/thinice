import { route } from "../../../lib/http.ts";
import { quoter, sui } from "../clients.ts";
import { schema, stressHandler } from "./handler.ts";

export const POST = route(schema, stressHandler({ sui, quoter }), { rate: "screen" });
