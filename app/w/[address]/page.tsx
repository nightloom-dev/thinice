import { WalletScreen } from '../../../components/wallet';

export default async function WalletPage({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  return (
    <main className="page">
      <h1>Wallet</h1>
      <code>{address}</code>
      <WalletScreen key={address} address={address} />
    </main>
  );
}
