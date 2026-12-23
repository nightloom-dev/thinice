import '../../components/ink/ink.css';
import { TopBar } from '../../components/top-bar';
import { WalletHome } from '../../components/wallet';

export const metadata = { title: 'Wallet — THINICE' };

export default async function WalletHomePage({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
  const { tab } = await searchParams;
  return (
    <div className="ti-page frame">
      <TopBar />
      <main><WalletHome tab={tab} /></main>
    </div>
  );
}
