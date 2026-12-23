import '../../globals.css'; // старый вид: уйдёт вместе с переносом экрана (ADR-0031)
import { TokenScreen } from '../../../components/token-screen';
import { DEFAULT_AMOUNT_USD } from '../../../lib/thresholds';
import { TopBar } from '../../../components/top-bar';

interface Props {
  params: Promise<{ coinType: string }>;
  searchParams: Promise<{ amount?: string | string[] }>;
}

export default async function TokenPage({ params, searchParams }: Props) {
  // `::` в пути приходит закодированным.
  const coinType = decodeURIComponent((await params).coinType);
  const asked = Number((await searchParams).amount);
  const amountUsd = Number.isFinite(asked) && asked > 0 ? asked : DEFAULT_AMOUNT_USD;
  return (
    <>
      <TopBar />
      <main className="desk">
        <TokenScreen key={`${coinType} ${amountUsd}`} coinType={coinType} initialAmountUsd={amountUsd} />
      </main>
    </>
  );
}
