// Клиенты сети для маршрутов: модули их сами не создают. Адреса — .env.example.
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { createQuoter } from "../../lib/market.ts";
import { createSuiReader } from "../../lib/sui.ts";

export const sui = createSuiReader({ url: process.env.SUI_GRAPHQL_URL || "https://graphql.mainnet.sui.io/graphql" });
export const grpc = new SuiGrpcClient({ network: "mainnet", baseUrl: process.env.SUI_GRPC_URL || "https://fullnode.mainnet.sui.io:443" });
export const quoter = createQuoter({ client: grpc });
