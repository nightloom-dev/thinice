// Раздел Wallet без адреса. Пока заголовок: свой кошелёк и поле адреса — задача экрана кошелька (DESIGN.md «Wallet»).
import '../../components/ink/ink.css';
import { TopBar } from '../../components/top-bar';

export const metadata = { title: 'Wallet — THINICE' };

export default function WalletHomePage() {
  return (
    <div className="ti-page frame">
      <TopBar />
      <main>
        <h1 className="print-title">How much is your wallet worth in hand?</h1>
        <p className="print-lead">Paste a wallet address in the search above.</p>
      </main>
    </div>
  );
}
