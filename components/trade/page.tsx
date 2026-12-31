'use client';
import { Page } from '../early/page';
import { tradeHref } from '../ui';
import { TradeScreen } from './index';

export function TradePage({ digest }: { digest: string }) {
  return <Page at={tradeHref(digest)}><TradeScreen key={digest} digest={digest} /></Page>;
}
