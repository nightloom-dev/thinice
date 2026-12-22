import { TradeScreen } from '../../../../components/trade';

export default async function TradePage({ params }: { params: Promise<{ digest: string }> }) {
  const { digest } = await params;
  return (
    <main className="page">
      <h1>Trade</h1>
      <code>{digest}</code>
      <TradeScreen key={digest} digest={digest} />
    </main>
  );
}
