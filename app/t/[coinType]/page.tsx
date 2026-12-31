import { reportUrls } from '../../../components/load';
import { TokenPage } from '../../../components/token-screen/page';
import { ahead } from '../../ahead';
import { tokenRequest, type TokenProps } from './request';

export default async function Token(props: TokenProps) {
  const asked = await tokenRequest(props);
  await ahead(...Object.values(reportUrls(asked.coinType)));
  return <TokenPage {...asked} />;
}
