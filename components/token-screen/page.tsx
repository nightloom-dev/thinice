'use client';
import { Page } from '../early/page';
import { tokenHref } from '../ui';
import { TokenScreen } from './index';

export function TokenPage({ coinType, amountUsd }: { coinType: string; amountUsd: number }) {
  const at = tokenHref(coinType, amountUsd);
  return <Page at={at}><TokenScreen key={at} coinType={coinType} initialAmountUsd={amountUsd} /></Page>;
}
