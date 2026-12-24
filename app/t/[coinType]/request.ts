import { isValidStructTag } from '@mysten/sui/utils';
import { notFound } from 'next/navigation';
import { readAmount } from '../../../components/ui';
import { DEFAULT_AMOUNT_USD } from '../../../lib/thresholds';

export interface TokenProps {
  params: Promise<{ coinType: string }>;
  searchParams: Promise<{ amount?: string | string[] }>;
}

export async function tokenRequest({ params, searchParams }: TokenProps) {
  // `::` arrives encoded in the path.
  const coinType = decodeURIComponent((await params).coinType);
  if (!isValidStructTag(coinType)) notFound();
  return { coinType, amountUsd: readAmount((await searchParams).amount) ?? DEFAULT_AMOUNT_USD };
}
