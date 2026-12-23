import '../../globals.css'; // старый вид: уйдёт вместе с переносом экрана (ADR-0031)
import { WalletScreen } from '../../../components/wallet';
import { TopBar } from '../../../components/top-bar';

export default async function WalletPage({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  return (
    <>
      <TopBar />
      <main>
        <WalletScreen key={address} address={address} />
      </main>
    </>
  );
}
