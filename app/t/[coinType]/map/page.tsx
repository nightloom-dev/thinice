import { Page } from '../../../../components/early/page';
import { reportUrls } from '../../../../components/load';
import { MapScreen } from '../../../../components/map';
import { mapHref } from '../../../../components/ui';
import { ahead } from '../../../ahead';
import { tokenRequest, type TokenProps } from '../request';

export default async function MapPage(props: TokenProps) {
  const { coinType, amountUsd } = await tokenRequest(props);
  await ahead(...Object.values(reportUrls(coinType)));
  const at = mapHref(coinType, amountUsd);
  return <Page at={at}><MapScreen key={at} coinType={coinType} amountUsd={amountUsd} /></Page>;
}
