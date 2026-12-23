import { WalletScreen } from '../../../components/wallet';
import { TopBar } from '../../../components/top-bar';

export default async function WalletPage({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  return (
    <>
      <TopBar />
      <main className="page">
        <h1>Wallet</h1>
        <code>{address}</code>
        <WalletScreen key={address} address={address} />
      </main>
    </>
  );
}
