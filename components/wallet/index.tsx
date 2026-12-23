'use client';
// Экран кошелька (SPEC §11.1, §11.2). Нет ни report, ни error — идёт загрузка.
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { DEFAULT_AMOUNT_USD, HISTORY_DAYS, HOUR_MS, WALLET_PERIODS_DAYS } from '../../lib/thresholds';
import type { ApiError, Diagnosis, Position, Stamp, WalletReport } from '../../src/contracts';
import { load } from '../load';
import { UNKNOWN } from '../smart-input';
import { Card, IceIcon, Notice, Skeleton, StampLabel, tokenHref, usd, usdSmall } from '../ui';

export const DIAGNOSES: Record<Diagnosis['kind'], string> = {
  thin_ice: 'Thin ice',
  fomo: 'FOMO',
  tilt: 'Tilt',
  overpaid_pool: 'Overpaid pool',
};

const NOTES: Record<NonNullable<Position['note']>, 'broken' | 'cracking'> = {
  'no exit market': 'broken',
  'This wallet is the market': 'cracking',
};

type Answer = { report?: WalletReport; error?: ApiError['error'] };

export async function loadWallet(address: string, request: typeof fetch = fetch): Promise<Answer> {
  const { data, error } = await load<WalletReport>(`/api/wallet?address=${encodeURIComponent(address)}`, undefined, request);
  return data ? { report: data } : { error };
}

/** Ширина полосы в процентах, не больше 100 (цена и котировка из разных источников); делить не на что — 0. */
const share = (part: number, whole: number) => ({ width: `${whole > 0 ? Math.min(100, (100 * part) / whole) : 0}%` });

const Fine = ({ stamp }: { stamp: Stamp }) => <p className="fine"><StampLabel stamp={stamp} /></p>;

function Total({ name, value, tone }: { name: string; value: number; tone?: 'real' | 'hole' }) {
  return (
    <p className={tone} role="group" aria-label={name}>
      <span>{name}</span>
      <b>{usd(value)}</b>
    </p>
  );
}

function Coins({ positions, stamp }: { positions: Position[]; stamp: Stamp }) {
  const top = Math.max(0, ...positions.map((position) => position.paperUsd));
  return (
    <section className="coins" aria-label="Positions">
      {positions.length === 0 ? (
        <p className="fine">No positions worth more than $1 found.</p>
      ) : (
        <ul>
          {positions.map(({ coinType, symbol, paperUsd, handUsd, note }) => (
            <li key={coinType}>
              <Link href={tokenHref(coinType, DEFAULT_AMOUNT_USD)} prefetch={false}>
                <span>
                  <b className="tk">{symbol}</b>
                  <code>{coinType}</code>
                </span>
                <span className="money" aria-hidden="true">
                  <i className="full" style={share(paperUsd, top)}><i style={share(handUsd, paperUsd)} /></i>
                </span>
                <span className="nums"><b>{usd(handUsd)}</b> <small>of {usd(paperUsd)}</small></span>
                {note && <span className="risk"><IceIcon tone={NOTES[note]} />{note}</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Fine stamp={stamp} />
    </section>
  );
}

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

export function Wallet({ address, report, error }: Answer & { address: string }) {
  const [days, setDays] = useState<number>(WALLET_PERIODS_DAYS[0]);
  const [kind, setKind] = useState<Diagnosis['kind'] | null>(null);
  const title = <h1 className="addr">{address}</h1>;
  if (!report || error) {
    return (
      <>
        <div className="pocket">{title}</div>
        <div className="page">
          <Card title="Totals">
            {error ? <Notice kind={UNKNOWN.includes(error.code) ? 'unknown' : 'error'} reason={error.message} /> : <Skeleton label="wallet" />}
          </Card>
        </div>
      </>
    );
  }

  const { paperUsd, handUsd, positions, unpriced, stamp } = report;
  return (
    <>
      <div className="pocket">
        {title}
        <div className="gap">
          <Total name="Your wallet shows" value={paperUsd} />
          <Total name="You’d get right now" value={handUsd} tone="real" />
          <Total name="Out of reach" value={Math.max(0, paperUsd - handUsd)} tone="hole" />
        </div>
        <p className="note">Each coin is priced as if sold on its own. LP positions, staking and lending are not counted.</p>
        <Fine stamp={stamp} />
      </div>

      <Coins positions={positions} stamp={stamp} />

      {unpriced.length > 0 && (
        <section className="unpriced" aria-label="Coins not counted">
          <h2>Coins not counted</h2>
          <p>No price or no exit quote right now. Not included in the totals.</p>
          <ul>
            {unpriced.map((coin) => (
              <li key={coin.coinType}>
                <b>{coin.symbol}</b> <code>{coin.coinType}</code>
              </li>
            ))}
          </ul>
          <Fine stamp={stamp} />
        </section>
      )}

      <Habits report={report} days={days} kind={kind} onDays={setDays} onKind={setKind} />
    </>
  );
}

export function WalletScreen({ address }: { address: string }) {
  const [answer, setAnswer] = useState<Answer>({});
  useEffect(() => {
    void loadWallet(address).then(setAnswer);
  }, [address]);
  return <Wallet address={address} {...answer} />;
}
