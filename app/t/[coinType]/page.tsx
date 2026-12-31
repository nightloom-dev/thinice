import { Page } from '../../../components/early/page';
import { reportUrls } from '../../../components/load';
import { TokenScreen } from '../../../components/token-screen';
import { tokenHref } from '../../../components/ui';
import { ahead } from '../../ahead';
import { tokenRequest, type TokenProps } from './request';

export default async function TokenPage(props: TokenProps) {
  const { coinType, amountUsd } = await tokenRequest(props);
  await ahead(...Object.values(reportUrls(coinType)));
  const at = tokenHref(coinType, amountUsd);
  return <Page at={at}><TokenScreen key={at} coinType={coinType} initialAmountUsd={amountUsd} /></Page>;
}
