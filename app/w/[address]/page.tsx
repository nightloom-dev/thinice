import { isValidSuiAddress } from '@mysten/sui/utils';
import { notFound } from 'next/navigation';
import { Page } from '../../../components/early/page';
import { walletUrl } from '../../../components/load';
import { walletHref } from '../../../components/ui';
import { OneWallet } from '../../../components/wallet';
import { ahead } from '../../ahead';

export default async function WalletPage({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  if (!isValidSuiAddress(address)) notFound();
  await ahead(walletUrl(address));
  return <Page at={walletHref(address)}><OneWallet key={address} address={address} /></Page>;
}
