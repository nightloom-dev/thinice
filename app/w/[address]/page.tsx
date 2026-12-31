import { isValidSuiAddress } from '@mysten/sui/utils';
import { notFound } from 'next/navigation';
import { walletUrl } from '../../../components/load';
import { WalletPage } from '../../../components/wallet/page';
import { ahead } from '../../ahead';

export default async function Wallet({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  if (!isValidSuiAddress(address)) notFound();
  await ahead(walletUrl(address));
  return <WalletPage address={address} />;
}
