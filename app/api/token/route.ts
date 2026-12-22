import { AggregatorClient, Env } from "@cetusprotocol/aggregator-sdk";
import { route } from "../../../lib/http.ts";
import { grpc, market, quoter, sui } from "../clients.ts";
import { schema } from "../curve/handler.ts";
import { tokenHandler } from "./handler.ts";

const aggregator = new AggregatorClient({ client: grpc, env: Env.Mainnet });

export const GET = route(schema, tokenHandler({ sui, quoter, aggregator, market }));
