import { isValidSuiAddress } from '@mysten/sui/utils';
import { notFound } from 'next/navigation';
import { WalletPage } from '../../../components/wallet/page';

export default async function Wallet({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  if (!isValidSuiAddress(address)) notFound();
  return <WalletPage address={address} />;
}
