import { isValidStructTag } from '@mysten/sui/utils';
import { notFound } from 'next/navigation';
import { DEFAULT_AMOUNT_USD } from '../../../lib/thresholds';

export interface TokenProps {
  params: Promise<{ coinType: string }>;
  searchParams: Promise<{ amount?: string | string[] }>;
}

/** Монета и сумма из адреса: одни и те же у экрана токена и у карты. В адресе не монета — «ничего не нашли». */
export async function tokenRequest({ params, searchParams }: TokenProps) {
  // `::` в пути приходит закодированным.
  const coinType = decodeURIComponent((await params).coinType);
  if (!isValidStructTag(coinType)) notFound();
  const asked = Number((await searchParams).amount);
  return { coinType, amountUsd: Number.isFinite(asked) && asked > 0 ? asked : DEFAULT_AMOUNT_USD };
}
