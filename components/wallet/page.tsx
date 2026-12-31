'use client';
import { useQuery } from '../early/here';
import { Page } from '../early/page';
import { walletHref } from '../ui';
import { WalletScreen } from './index';

export function WalletPage({ address }: { address: string }) {
  const tab = useQuery().get('tab') ?? undefined;
  return <Page at={walletHref(address)}><WalletScreen key={address} address={address} tab={tab} /></Page>;
}
