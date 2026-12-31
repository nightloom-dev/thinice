import { reportUrls } from '../../../../components/load';
import { MapScreen } from '../../../../components/map';
import { TopBar } from '../../../../components/top-bar';
import { ahead } from '../../../ahead';
import { tokenRequest, type TokenProps } from '../request';

export default async function MapPage(props: TokenProps) {
  const { coinType, amountUsd } = await tokenRequest(props);
  await ahead(...Object.values(reportUrls(coinType)));
  return (
    <div className="ti-page frame">
      <TopBar />
      <main>
        <MapScreen key={`${coinType} ${amountUsd}`} coinType={coinType} amountUsd={amountUsd} />
      </main>
    </div>
  );
}
