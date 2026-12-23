import '../../../globals.css'; // старый вид: уйдёт вместе с переносом экрана (ADR-0031)
import { TradeScreen } from '../../../../components/trade';
import { TopBar } from '../../../../components/top-bar';

export default async function TradePage({ params }: { params: Promise<{ digest: string }> }) {
  const { digest } = await params;
  return (
    <>
      <TopBar />
      <main>
        <TradeScreen key={digest} digest={digest} />
      </main>
    </>
  );
}
