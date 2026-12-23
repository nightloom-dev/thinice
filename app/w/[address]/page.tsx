import '../../../components/ink/ink.css';
import { isValidSuiAddress } from '@mysten/sui/utils';
import { notFound } from 'next/navigation';
import { TopBar } from '../../../components/top-bar';
import { WalletScreen } from '../../../components/wallet';

export default async function WalletPage({ params, searchParams }: {
  params: Promise<{ address: string }>; searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const [{ address }, { tab }] = await Promise.all([params, searchParams]);
  if (!isValidSuiAddress(address)) notFound();
  return (
    <div className="ti-page frame">
      <TopBar />
      <main><WalletScreen key={address} address={address} tab={tab} /></main>
    </div>
  );
}
