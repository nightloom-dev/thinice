'use client';
// Экран кошелька (SPEC §11.1, §11.2): вкладки, свой и чужой, подключение. Вкладка «In hand now» — в hand.tsx.
import { normalizeSuiAddress } from '@mysten/sui/utils';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from 'react';
import { HISTORY_DAYS, HOUR_MS, WALLET_PERIODS_DAYS } from '../../lib/thresholds';
import type { ApiError, Diagnosis, Stamp, WalletReport } from '../../src/contracts';
import { Button, Field, Tabs } from '../ink/forms';
import { shortAddress } from '../ink/pen';
import { Verdict } from '../ink/text';
import { load } from '../load';
import { UNKNOWN } from '../smart-input';
import { Connect, useAccount } from '../swap';
import { StampLabel, usdSmall } from '../ui';
import { DIAGNOSES } from './diagnoses';
import { Hand, whose } from './hand';

type Answer = { report?: WalletReport; error?: ApiError['error'] };

export async function loadWallet(address: string, request: typeof fetch = fetch): Promise<Answer> {
  const { data, error } = await load<WalletReport>(`/api/wallet?address=${encodeURIComponent(address)}`, undefined, request);
  return data ? { report: data } : { error };
}

/** Ширина полосы в процентах, не больше 100 (цена и котировка из разных источников); делить не на что — 0. */
const share = (part: number, whole: number) => ({ width: `${whole > 0 ? Math.min(100, (100 * part) / whole) : 0}%` });

const Fine = ({ stamp }: { stamp: Stamp }) => <p className="fine"><StampLabel stamp={stamp} /></p>;

// Та же сумма, что mistakesUsd отчёта, но за период; модуль wallet серверный, экрану его брать нельзя (INV-20).
function cost(diagnoses: Diagnosis[]): number {
  const worst = new Map<string, number>();
  for (const { digest, costUsd } of diagnoses) worst.set(digest, Math.max(costUsd ?? 0, worst.get(digest) ?? 0));
  return [...worst.values()].reduce((sum, value) => sum + value, 0);
}

const trades = (n: number) => `${n} ${n === 1 ? 'trade' : 'trades'}`;

/** Ошибки за период: период считается по дате сделки назад от времени отчёта. */
export function Habits({ report, days, kind, onDays, onKind }: {
  report: WalletReport; days: number; kind: Diagnosis['kind'] | null;
  onDays: (days: number) => void; onKind: (kind: Diagnosis['kind'] | null) => void;
}) {
  const { diagnoses, thinIceNotMeasured, pricesMissing, stamp } = report;
  const since = Date.parse(stamp.at) - days * 24 * HOUR_MS;
  const recent = diagnoses.filter((diagnosis) => Date.parse(diagnosis.at) >= since).reverse();
  const kinds = (Object.keys(DIAGNOSES) as Diagnosis['kind'][])
    .map((id) => {
      const found = recent.filter((diagnosis) => diagnosis.kind === id);
      return { id, count: found.length, usd: cost(found) };
    })
    .filter((group) => group.count > 0);
  const top = Math.max(0, ...kinds.map((group) => group.usd));
  // Фильтра по виду, которого в этом периоде нет, не бывает: иначе список пуст без причины.
  const chosen = kinds.some((group) => group.id === kind) ? kind : null;
  const unchecked = recent.length === 0 && pricesMissing > 0;

  return (
    <section className="habits" aria-label="Mistakes">
      <div className="say">
        <h2>{unchecked ? `Mistakes in ${days} days: not fully checked` : `Mistakes cost ${usdSmall(cost(recent))} in ${days} days`}</h2>
        <div className="seg" role="group" aria-label="Period">
          {WALLET_PERIODS_DAYS.map((period) => (
            <button key={period} type="button" aria-pressed={period === days} onClick={() => onDays(period)}>{period} days</button>
          ))}
        </div>
      </div>

      {recent.some((diagnosis) => diagnosis.costUsd === null) && (
        <p className="note">The cost of tilt is not counted in this sum: it depends on later sales.</p>
      )}
      {pricesMissing > 0 && (
        <p className="note">
          In the last {HISTORY_DAYS} days, {trades(pricesMissing)} {pricesMissing === 1 ? 'was' : 'were'} only partly checked: price data was missing.{' '}
          {recent.length === 0 ? 'There may be mistakes we did not see.' : 'The real total may be higher.'}
        </p>
      )}
      {recent.length === 0 && pricesMissing === 0 && <p className="note">No mistakes found in the analysed trades of the last {days} days.</p>}

      {recent.length > 0 && (
        <>
          <div className="hab">
            {kinds.map((group) => (
              <button key={group.id} type="button" aria-pressed={group.id === chosen} onClick={() => onKind(group.id === chosen ? null : group.id)}>
                <b>{DIAGNOSES[group.id]}</b>
                <span>{usdSmall(group.usd)}</span>
                <i className="bar" aria-hidden="true"><i style={share(group.usd, top)} /></i>
                <small>{trades(group.count)}</small>
              </button>
            ))}
          </div>
          <ul className="tape">
            {recent.filter((diagnosis) => !chosen || diagnosis.kind === chosen).map((diagnosis) => (
              <li key={`${diagnosis.digest}:${diagnosis.kind}`}>
                <Link href={`/w/tx/${encodeURIComponent(diagnosis.digest)}`} prefetch={false}>
                  <span className="fine">{diagnosis.at.slice(0, 10)}</span>
                  <span className="tt">
                    <b>{DIAGNOSES[diagnosis.kind]} · {diagnosis.symbol}</b>
                    {diagnosis.estimate && <small>estimate</small>}
                  </span>
                  <span className="cost">{diagnosis.costUsd === null ? 'not counted' : usdSmall(diagnosis.costUsd)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}

      {thinIceNotMeasured > 0 && <p className="note">Thin ice: not measured for {trades(thinIceNotMeasured)} outside Cetus pools in the last {HISTORY_DAYS} days.</p>}
      <Fine stamp={stamp} />
    </section>
  );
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
  const [kind, setKind] = useState<Diagnosis['kind'] | null>(null);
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
        ) : id === 'hand' ? <Hand report={report} own={own} />
          : report ? (
            <>
              <h1 className="print-title">What {own ? 'you' : 'it'} bought and sold</h1>
              <Habits report={report} days={days} kind={kind} onDays={setDays} onKind={setKind} />
            </>
          ) : <Verdict title={whose(own)} say="reading the trades" busy reason={`Every trade of the last ${HISTORY_DAYS} days.`} />}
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
