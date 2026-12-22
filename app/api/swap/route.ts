import { route } from '../../../lib/http.ts';
import { createQuoter } from '../../../lib/market.ts';
import type { SwapDeps } from '../../../lib/swap.ts';
import { aggregator, grpc, sui } from '../clients.ts';
import { swapHandler, swapSchema } from './handler.ts';

let clients: Omit<SwapDeps, 'guardPackageId'> | undefined;

function createClients(): Omit<SwapDeps, 'guardPackageId'> {
  return {
    sui,
    // Pool fees of other DEXes are not verified. findRouters needs no real signer.
    quoter: createQuoter({ client: grpc, signer: `0x${'0'.repeat(64)}`, providers: ['CETUS'] }),
    aggregator,
  };
}

export const POST = route(swapSchema, swapHandler(process.env.NEXT_PUBLIC_GUARD_PACKAGE_ID, () => (clients ??= createClients())), { rate: "screen" });
