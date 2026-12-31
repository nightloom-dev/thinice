import { Page } from '../../../../components/early/page';
import { tradeUrl } from '../../../../components/load';
import { TradeScreen } from '../../../../components/trade';
import { tradeHref } from '../../../../components/ui';
import { ahead } from '../../../ahead';

export default async function TradePage({ params }: { params: Promise<{ digest: string }> }) {
  const { digest } = await params;
  await ahead(tradeUrl(digest));
  return <Page at={tradeHref(digest)}><TradeScreen key={digest} digest={digest} /></Page>;
}
