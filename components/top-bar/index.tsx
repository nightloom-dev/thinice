'use client';
import dynamic from 'next/dynamic';
import { Wordmark } from '../ink/marks';
import { News } from '../watch';
import { Find } from './find';
import { Purse } from './purse';

const NoWallet = () => <Purse />;
/**
 * A separate chunk: Next attaches app/error.tsx and app/not-found.tsx, which have the bar, to every page. If
 * it fails, the button stays disabled: throwing here would break the error page as well.
 */
const WalletMenu = dynamic(() => import('../swap').then((swap) => swap.WalletMenu).catch(() => NoWallet), { loading: NoWallet });

export function TopBar({ search = true }: { search?: boolean }) {
  return (
    <>
      <header className="ti-topbar print-base">
        <Wordmark href="/" />
        {search && <Find />}
        <WalletMenu />
      </header>
      <News />
    </>
  );
}
