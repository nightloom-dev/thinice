'use client';
import { normalizeSuiAddress } from '@mysten/sui/utils';
import { useRouter } from 'next/navigation';
import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from 'react';
import { WALLET_PERIODS_DAYS } from '../../lib/thresholds';
import { Button, Field, Tabs } from '../ink/forms';
import { shortAddress } from '../ink/pen';
import { Verdict } from '../ink/text';
import { Connect, useAccount } from '../swap';
import { useOpened } from '../top-bar/opened';
import { walletHref } from '../ui';
import { Watching } from '../watch';
import { Habits } from './habits';
import { Hand } from './hand';
import { type Answer, loadWallet } from './report';
import { type Tab, TABS, WalletTabs, whose } from './tabs';

function AddressForm() {
  const router = useRouter();
  const go = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    router.push(walletHref(String(new FormData(event.currentTarget).get('address')).trim()));
  };
  return (
    <form className="wallet-find" onSubmit={go}>
      <Field name="address" label="Or paste a wallet address" placeholder="0x…" autoComplete="off" spellCheck={false}
        required pattern="\s*0x[0-9a-fA-F]{64}\s*" title="0x and 64 letters or digits after it" />
      <Button type="submit">Check</Button>
    </form>
  );
}

interface WalletProps extends Answer {
  /** missing until the user's wallet is connected */
  address?: string;
  own: boolean;
  /** an unknown tab is the first one */
  tab?: string | string[];
  /** Tabs link to `/w` and not to `/w/<address>`. */
  home?: boolean;
  connect?: ReactNode;
  onRetry?: () => void;
}

export function Wallet({ address, own, tab, home, connect, report, error, onRetry }: WalletProps) {
  const [days, setDays] = useState<number>(WALLET_PERIODS_DAYS[1]);
  const base = home || !address ? '/w' : walletHref(address);
  const id: Tab = tab === 'trades' || (own && tab === 'watching') ? tab : 'hand';

  return (
    <div className="wallet">
      <WalletTabs value={id} own={own} base={base} address={address}>
        {id === 'trades' && !connect && !error && (
          <Tabs items={WALLET_PERIODS_DAYS.map((period) => ({ id: `${period}`, label: `${period} days` }))} value={`${days}`}
            onChange={(period) => setDays(Number(period))} label="Period" />
        )}
      </WalletTabs>
      {id === 'watching' ? <Watching /> : connect ? (
        <>
          <Verdict title={TABS[id]} say="needs your wallet" reason="Connect it to see how much of your money comes back, and what your mistakes cost." />
          <div className="btns"><div className="connect">{connect}</div></div>
          <AddressForm />
        </>
      ) : error ? (
        <>
          <Verdict title={whose(own)} say="not checked"
            reason={<>{error.message}<br />So we can’t say how much of it comes back. No number is better than a wrong one.</>} />
          <div className="btns"><Button variant="primary" onClick={onRetry}>Try again</Button></div>
        </>
      ) : id === 'hand' ? <Hand report={report} own={own} /> : <Habits report={report} days={days} own={own} onRetry={onRetry} />}
    </div>
  );
}

export function WalletScreen({ address, tab, home = false }: { address: string; tab?: string | string[]; home?: boolean }) {
  const { account } = useAccount();
  const [answer, setAnswer] = useState<Answer>({});
  const read = useCallback(() => {
    setAnswer({});
    void loadWallet(address).then(setAnswer);
  }, [address]);
  useEffect(read, [read]);
  const own = home || (account !== undefined && normalizeSuiAddress(account) === normalizeSuiAddress(address));
  useOpened({ what: own ? 'Your wallet' : 'Wallet', text: shortAddress(address), back: answer.report?.positions.length ? answer.report.handUsd : undefined, always: !own });
  return <Wallet address={address} own={own} home={home} tab={tab} {...answer} onRetry={read} />;
}

export function WalletHome({ tab }: { tab?: string | string[] }) {
  const { account, waiting } = useAccount();
  if (account) return <WalletScreen key={account} address={account} tab={tab} home />;
  return <Wallet own home tab={tab} connect={waiting ? undefined : <Connect />} />;
}
