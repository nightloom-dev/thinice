// POST /api/swap: транзакция с guard, без кэша (contracts/api.md, swap.md).
import { AggregatorClient, Env } from '@cetusprotocol/aggregator-sdk';
import { route } from '../../../lib/http.ts';
import { createQuoter } from '../../../lib/market.ts';
import type { SwapDeps } from '../../../lib/swap.ts';
import { grpc, sui } from '../clients.ts';
import { swapHandler, swapSchema } from './handler.ts';

let clients: Omit<SwapDeps, 'guardPackageId'> | undefined;

function createClients(): Omit<SwapDeps, 'guardPackageId'> {
  return {
    sui,
    // Только Cetus: комиссия пулов остальных DEX не сверена (A-4). signer findRouters не нужен.
    quoter: createQuoter({ client: grpc, signer: `0x${'0'.repeat(64)}`, providers: ['CETUS'] }),
    aggregator: new AggregatorClient({ client: grpc, env: Env.Mainnet }),
  };
}

export const POST = route(swapSchema, swapHandler(process.env.NEXT_PUBLIC_GUARD_PACKAGE_ID, () => (clients ??= createClients())));
