'use client';
import { normalizeSuiAddress } from '@mysten/sui/utils';
import { useRouter } from 'next/navigation';
import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import { SCREEN_STALE_MS, WALLET_PERIODS_DAYS } from '../../lib/thresholds';
import { useQuery, wentBack } from '../early/here';
import { Button, Field, Tabs } from '../ink/forms';
import { cx, shortAddress } from '../ink/pen';
import { Verdict } from '../ink/text';
import { Connect, useAccount } from '../swap';
import { useOpened } from '../top-bar/opened';
import { walletHref } from '../ui';
import { Watching } from '../watch';
import { Habits } from './habits';
import { Hand } from './hand';
import { type Answer, handOf, loadWallet } from './report';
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

export function Wallet({ address, own, tab, home, connect, onRetry, ...answer }: WalletProps) {
  const { error } = answer;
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
      ) : error && !(id === 'hand' && answer.hand) ? (
        <>
          <Verdict title={whose(own)} say="not checked"
            reason={<>{error.message}<br />So we can’t say how much of it comes back. No number is better than a wrong one.</>} />
          <div className="btns"><Button variant="primary" onClick={onRetry}>Try again</Button></div>
        </>
      ) : id === 'hand' ? <Hand {...answer} address={address} own={own} onRetry={onRetry} /> : <Habits {...answer} days={days} own={own} onRetry={onRetry} />}
    </div>
  );
}

let last: { address: string; at: string; answer: Answer } | undefined;
/** With "Back" the last answer is there at once: the page is as high as it was, so the browser finds the place. */
const kept = (address?: string): Answer => (
  last && wentBack() && last.address === address && Date.now() - Date.parse(last.at) < SCREEN_STALE_MS ? last.answer : {});

/** address: missing while the browser restores the user's wallet, then the same page goes on. */
export function WalletScreen({ address, tab, home = false }: { address?: string; tab?: string | string[]; home?: boolean }) {
  const { account } = useAccount();
  const [answer, setAnswer] = useState(() => kept(address));
  const [attempt, setAttempt] = useState(0);
  const [asked, setAsked] = useState(address);
  if (asked !== address) {              // the user has switched the account: its sums must not stand under the new address
    setAsked(address);
    setAnswer({});
  }
  useEffect(() => {
    let current = true;                 // a late answer of the previous attempt must not replace the new one
    const before = attempt ? {} : kept(address);
    setAnswer(before);
    if (!address || before.report) return;
    void loadWallet(address, (next) => { if (current) setAnswer(next); });
    return () => { current = false; };
  }, [address, attempt]);
  useEffect(() => { if (address && answer.report) last = { address, at: answer.report.stamp.at, answer }; }, [address, answer]);
  const hand = handOf(answer);
  const own = home || (!!account && !!address && normalizeSuiAddress(account) === normalizeSuiAddress(address));
  useOpened(address ? { what: own ? 'Your wallet' : 'Wallet', text: shortAddress(address), back: hand?.positions.length ? hand.handUsd : undefined, always: !own } : undefined);
  return <Wallet address={address} own={own} home={home} tab={tab} {...answer} onRetry={() => setAttempt((n) => n + 1)} />;
}

/** The tab comes from the address and not from the server: a page that the browser has drawn itself stays. */
export const OneWallet = ({ address }: { address: string }) => <WalletScreen address={address} tab={useQuery().get('tab') ?? undefined} />;

/** The HTML has both pages, `.has-wallet` picks one before it is drawn. The list of coins needs no wallet. */
export function WalletHome({ tab }: { tab?: string | string[] }) {
  const { account, waiting, served } = useAccount();
  const list = tab === 'watching', none = !list && !account && !waiting, both = none && served;
  return (
    <>
      {none && <div key="none" className={cx(both && 'if-none')}><Wallet own home tab={tab} connect={<Connect />} /></div>}
      {(!none || both) && <div key="own" className={cx(both && 'if-wallet')}><WalletScreen address={account} tab={tab} home /></div>}
    </>
  );
}
