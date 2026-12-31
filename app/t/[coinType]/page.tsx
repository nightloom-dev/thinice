import { TokenPage } from '../../../components/token-screen/page';
import { tokenRequest, type TokenProps } from './request';

export default async function Token(props: TokenProps) {
  return <TokenPage {...await tokenRequest(props)} />;
}
