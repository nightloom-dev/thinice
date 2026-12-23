import '../../../components/ink/ink.css';
import { TokenScreen } from '../../../components/token-screen';
import { TopBar } from '../../../components/top-bar';
import { tokenRequest, type TokenProps } from './request';

export default async function TokenPage(props: TokenProps) {
  const { coinType, amountUsd } = await tokenRequest(props);
  return (
    <div className="ti-page frame">
      <TopBar />
      <main>
        <TokenScreen key={`${coinType} ${amountUsd}`} coinType={coinType} initialAmountUsd={amountUsd} />
      </main>
    </div>
  );
}
