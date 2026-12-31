import { tradeUrl } from '../../../../components/load';
import { TradePage } from '../../../../components/trade/page';
import { ahead } from '../../../ahead';

export default async function Trade({ params }: { params: Promise<{ digest: string }> }) {
  const { digest } = await params;
  await ahead(tradeUrl(digest));
  return <TradePage digest={digest} />;
}
