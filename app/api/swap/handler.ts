// POST /api/swap без клиентов сети: их передаёт route.ts, в тестах — поддельные.
import { isValidStructTag, isValidSuiAddress } from '@mysten/sui/utils';
import { z } from 'zod';
import { buildSwap, type SwapDeps } from '../../../lib/swap.ts';
import type { SwapInput, SwapResult } from '../../../src/contracts/swap.ts';

export const swapSchema = z.object({
  sender: z.string().refine(isValidSuiAddress, 'not a Sui address'),
  coinType: z.string().refine(isValidStructTag, 'not a coin type'),
  // Потолок — чтобы сумма в единицах USDC оставалась точным целым.
  amountUsd: z.number().positive().max(Number.MAX_SAFE_INTEGER / 1e6),
  slippagePct: z.number().min(0).lt(100).optional(),
  maxPoolFeePct: z.number().min(0).max(100).optional(),
}) satisfies z.ZodType<SwapInput>;

export const swapHandler = (guardPackageId: string | undefined, clients: () => Omit<SwapDeps, 'guardPackageId'>) =>
  async (input: SwapInput): Promise<SwapResult> => guardPackageId
    ? buildSwap({ ...clients(), guardPackageId }, input)
    : { ok: false, reason: 'Swaps are not available yet: the guard package ID is not set' };
