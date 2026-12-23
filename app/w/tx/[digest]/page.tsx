import '../../../../components/ink/ink.css';
import { TradeScreen } from '../../../../components/trade';
import { TopBar } from '../../../../components/top-bar';

export default async function TradePage({ params }: { params: Promise<{ digest: string }> }) {
  const { digest } = await params;
  return (
    <div className="ti-page frame">
      <TopBar />
      <main>
        <TradeScreen key={digest} digest={digest} />
      </main>
    </div>
  );
}
