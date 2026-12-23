'use client';
// Экран кошелька (SPEC §11.1, §11.2): вкладки, свой и чужой, подключение. Вкладки — в hand.tsx и habits.tsx.
import { normalizeSuiAddress } from '@mysten/sui/utils';
import { useRouter } from 'next/navigation';
import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from 'react';
import { WALLET_PERIODS_DAYS } from '../../lib/thresholds';
import type { ApiError, WalletReport } from '../../src/contracts';
import { Button, Field, Tabs } from '../ink/forms';
import { shortAddress } from '../ink/pen';
import { Verdict } from '../ink/text';
import { load } from '../load';
import { UNKNOWN } from '../smart-input';
import { Connect, useAccount } from '../swap';
import { Habits } from './habits';
import { Hand, whose } from './hand';

type Answer = { report?: WalletReport; error?: ApiError['error'] };

export async function loadWallet(address: string, request: typeof fetch = fetch): Promise<Answer> {
  const { data, error } = await load<WalletReport>(`/api/wallet?address=${encodeURIComponent(address)}`, undefined, request);
  return data ? { report: data } : { error };
}

/** Поле адреса: чужой кошелёк смотрят без подключения. */
function AddressForm() {
  const router = useRouter();
  const go = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    router.push(`/w/${encodeURIComponent(String(new FormData(event.currentTarget).get('address')).trim())}`);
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
  /** Нет, пока свой кошелёк не подключён. */
  address?: string;
  /** Свой — подключён в этом браузере. */
  own: boolean;
  /** Из адреса страницы: незнакомая вкладка — это первая. */
  tab?: string | string[];
  /** Своя страница `/w`: вкладки ведут на неё, а не на `/w/<адрес>`. */
  home?: boolean;
  /** Кошелёк не подключён: что показать вместо отчёта. */
  connect?: ReactNode;
  onRetry?: () => void;
}

/** Нет ни report, ни error — идёт загрузка. */
export function Wallet({ address, own, tab, home, connect, report, error, onRetry }: WalletProps) {
  const [days, setDays] = useState<number>(WALLET_PERIODS_DAYS[0]);
  const base = home || !address ? '/w' : `/w/${encodeURIComponent(address)}`;
  const items = [
    { id: 'hand', label: 'In hand now', href: base },
    { id: 'trades', label: 'How it trades', href: `${base}?tab=trades` },
    ...(own ? [{ id: 'watching', label: 'Watching', href: `${base}?tab=watching` }] : []),
  ];
  const { id, label } = items.find((item) => item.id === tab) ?? items[0]!;
  const unknown = error && UNKNOWN.includes(error.code);

  return (
    <div className="wallet">
      <Tabs items={items} value={id} label={whose(own)} line>
        {address && !unknown && <span title={address}>Wallet {shortAddress(address)}</span>}
        {id === 'trades' && !connect && !error && (
          <Tabs items={WALLET_PERIODS_DAYS.map((period) => ({ id: `${period}`, label: `${period} days` }))} value={`${days}`}
            onChange={(period) => setDays(Number(period))} label="Period" />
        )}
      </Tabs>
      {connect ? (
        <>
          <Verdict title={label} say="needs your wallet" reason="Connect it to see how much of it comes back, and what its mistakes cost." />
          <div className="btns"><div className="connect">{connect}</div></div>
          <AddressForm />
        </>
      ) : id === 'watching' ? <Verdict title={label} say="nothing yet" reason="This browser is not watching any coins." />
        : unknown ? (
          <>
            <Verdict title="This address" say="nothing to check" reason={error.message} />
            <AddressForm />
          </>
        ) : error ? (
          <>
            <Verdict title={whose(own)} say="not checked"
              reason={<>{error.message}<br />So we can’t say how much of it comes back. No number is better than a wrong one.</>} />
            <div className="btns"><Button variant="primary" onClick={onRetry}>Try again</Button></div>
          </>
        ) : id === 'hand' ? <Hand report={report} own={own} /> : <Habits report={report} days={days} own={own} />}
    </div>
  );
}

/** `home` — это `/w`: кошелёк точно свой. На `/w/<адрес>` свой он, только если подключён именно этот. */
export function WalletScreen({ address, tab, home = false }: { address: string; tab?: string | string[]; home?: boolean }) {
  const { account } = useAccount();
  const [answer, setAnswer] = useState<Answer>({});
  const read = useCallback(() => {
    setAnswer({});
    void loadWallet(address).then(setAnswer);
  }, [address]);
  useEffect(read, [read]);
  const own = home || (account !== undefined && normalizeSuiAddress(account) === normalizeSuiAddress(address));
  return <Wallet address={address} own={own} home={home} tab={tab} {...answer} onRetry={read} />;
}

/** `/w`: подключённый кошелёк сразу, без него — кнопка и поле адреса. */
export function WalletHome({ tab }: { tab?: string | string[] }) {
  const { account, waiting } = useAccount();
  if (account) return <WalletScreen key={account} address={account} tab={tab} home />;
  return <Wallet own home tab={tab} connect={waiting ? undefined : <Connect />} />;
}
