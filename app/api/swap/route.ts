// POST /api/swap: транзакция с guard, без кэша (contracts/api.md, swap.md).
import { AggregatorClient, Env } from '@cetusprotocol/aggregator-sdk';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { route } from '../../../lib/http.ts';
import { createQuoter } from '../../../lib/market.ts';
import { createSuiReader } from '../../../lib/sui.ts';
import type { SwapDeps } from '../../../lib/swap.ts';
import { swapHandler, swapSchema } from './handler.ts';

let clients: Omit<SwapDeps, 'guardPackageId'> | undefined;

function createClients(): Omit<SwapDeps, 'guardPackageId'> {
  const client = new SuiGrpcClient({ network: 'mainnet', baseUrl: process.env.SUI_GRPC_URL || 'https://fullnode.mainnet.sui.io:443' });
  return {
    sui: createSuiReader({ url: process.env.SUI_GRAPHQL_URL || 'https://graphql.mainnet.sui.io/graphql' }),
    // Только Cetus: комиссия пулов остальных DEX не сверена (A-4). signer findRouters не нужен.
    quoter: createQuoter({ client, signer: `0x${'0'.repeat(64)}`, providers: ['CETUS'] }),
    aggregator: new AggregatorClient({ client, env: Env.Mainnet }),
  };
}

export const POST = route(swapSchema, swapHandler(process.env.NEXT_PUBLIC_GUARD_PACKAGE_ID, () => (clients ??= createClients())));
