import { tradeUrl } from '../../../../components/load';
import { TradeScreen } from '../../../../components/trade';
import { TopBar } from '../../../../components/top-bar';
import { ahead } from '../../../ahead';

export default async function TradePage({ params }: { params: Promise<{ digest: string }> }) {
  const { digest } = await params;
  await ahead(tradeUrl(digest));
  return (
    <div className="ti-page frame">
      <TopBar />
      <main>
        <TradeScreen key={digest} digest={digest} />
      </main>
    </div>
  );
}
