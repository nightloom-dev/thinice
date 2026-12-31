import { reportUrls } from '../../../../components/load';
import { MapPage } from '../../../../components/map/page';
import { ahead } from '../../../ahead';
import { tokenRequest, type TokenProps } from '../request';

export default async function Map(props: TokenProps) {
  const asked = await tokenRequest(props);
  await ahead(...Object.values(reportUrls(asked.coinType)));
  return <MapPage {...asked} />;
}
