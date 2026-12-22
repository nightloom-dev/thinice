// Клиенты сети для маршрутов: модули их сами не создают. Адреса — .env.example.
import { AggregatorClient, Env } from "@cetusprotocol/aggregator-sdk";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { sharePools } from "../../lib/cache.ts";
import { createMarketData, createQuoter } from "../../lib/market.ts";
import { createSuiReader } from "../../lib/sui.ts";

export const sui = createSuiReader({ url: process.env.SUI_GRAPHQL_URL || "https://graphql.mainnet.sui.io/graphql" });
export const grpc = new SuiGrpcClient({ network: "mainnet", baseUrl: process.env.SUI_GRPC_URL || "https://fullnode.mainnet.sui.io:443" });
export const quoter = createQuoter({ client: grpc });
export const aggregator = new AggregatorClient({ client: grpc, env: Env.Mainnet });
// С ключом CoinGecko Demo те же ответы, но лимит выше (A-5, Q-11).
const demoKey = process.env.COINGECKO_API_KEY;
export const market = sharePools(createMarketData(
  demoKey ? { baseUrl: "https://api.coingecko.com/api/v3/onchain", demoKey } : { baseUrl: "https://api.geckoterminal.com/api/v2" },
));
