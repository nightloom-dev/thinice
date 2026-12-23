import '../../globals.css'; // старый вид: уйдёт вместе с переносом экрана (ADR-0031)
import { TokenScreen } from '../../../components/token-screen';
import { TopBar } from '../../../components/top-bar';
import { tokenRequest, type TokenProps } from './request';

export default async function TokenPage(props: TokenProps) {
  const { coinType, amountUsd } = await tokenRequest(props);
  return (
    <>
      <TopBar />
      <main className="desk">
        <TokenScreen key={`${coinType} ${amountUsd}`} coinType={coinType} initialAmountUsd={amountUsd} />
      </main>
    </>
  );
}
