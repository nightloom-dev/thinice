'use client';
import { Page } from '../early/page';
import { mapHref } from '../ui';
import { MapScreen } from './index';

export function MapPage({ coinType, amountUsd }: { coinType: string; amountUsd: number }) {
  const at = mapHref(coinType, amountUsd);
  return <Page at={at}><MapScreen key={at} coinType={coinType} amountUsd={amountUsd} /></Page>;
}
