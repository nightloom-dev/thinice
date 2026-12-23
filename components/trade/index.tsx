'use client';
// Разбор одной сделки (SPEC §11.4). Нет ни report, ни error — идёт загрузка.
import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import type { ApiError, Diagnosis, TradeReport } from '../../src/contracts';
import { load } from '../load';
import { UNKNOWN } from '../smart-input';
import { IceIcon, Notice, Skeleton, StampLabel, usd, usdSmall, utc } from '../ui';
import { DIAGNOSES } from '../wallet/diagnoses';

type Answer = { report?: TradeReport; error?: ApiError['error'] };

export async function loadTrade(digest: string, request: typeof fetch = fetch): Promise<Answer> {
  const { data, error } = await load<TradeReport>(`/api/trade?digest=${encodeURIComponent(digest)}`, undefined, request);
  return data ? { report: data } : { error };
}

const WHY: Record<Diagnosis['kind'], string> = {
  thin_ice: 'Your buy was large for this pool and pushed the price against you.',
  fomo: 'You bought near the top of the day’s range, right after a fast price rise.',
  tilt: 'Soon after selling at a loss you bought again, with at least as much money.',
  overpaid_pool: 'A pool of the same pair charges a lower fee (compared with today’s fees).',
};

function Receipt({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <section className="desk receipt" aria-label="Trade">
      <div className="say"><h1>{title}</h1></div>
      {children}
    </section>
  );
}

export function Trade({ report, error }: Answer) {
  if (error) {
    return (
      <Receipt title="Trade">
        <div className="body"><Notice kind={UNKNOWN.includes(error.code) ? 'unknown' : 'error'} reason={error.message} /></div>
      </Receipt>
    );
  }
  if (!report) return <Receipt title="Trade"><div className="body"><Skeleton label="trade" /></div></Receipt>;

  const { digest, sender, at, swap, diagnoses, unchecked, stamp } = report;
  const amount = swap?.usd ?? null;
  const buy = swap?.side === 'buy';
  // Цена ошибки — самый дорогой диагноз, не сумма (contracts/wallet.md).
  const costs = diagnoses.flatMap((d) => (d.costUsd === null ? [] : [d]));
  const worst = costs.sort((a, b) => b.costUsd! - a.costUsd!)[0];
  const cost = worst?.costUsd ?? null;
  const estimate = worst?.estimate ? ' (estimate)' : '';
  // Есть непосчитанный диагноз — известная цена лишь нижняя граница: остаток и сравнение не считаем.
  const exact = costs.length === diagnoses.length ? cost : null;
  // Меньше доллара сравнивать нечего: суммы округлены до долларов.
  const compared = exact !== null && exact >= 1 ? exact : null;
  // Итог пары складываем из показанных (округлённых) чисел, иначе $346 − $11 даёт «$334».
  const shownAmount = Math.round(amount ?? 0);
  const shownCost = Math.round(compared ?? 0);
  const stamped = <p className="fine"><StampLabel stamp={stamp} /></p>;
  return (
    <Receipt
      title={swap ? `${buy ? 'Bought' : 'Sold'} ${swap.symbol}${amount === null ? '' : ` for ${usd(amount)}`}` : 'Not a swap'}
    >
      <div className="canvas">
        <div className="then">
          <div className="answer">
            {buy && amount !== null && compared !== null && (
              <div className="verdict">
                <p className="big">
                  <b>{usd(shownAmount - shownCost)}</b>
                  <span>left of it <strong>−{compared * 100 < amount ? '<1' : Math.round((compared / amount) * 100)}%</strong></span>
                </p>
                <p className="why">The amount minus what the mistake cost{estimate}.</p>
              </div>
            )}
            {swap && amount === null && <p>Value unknown.</p>}
            {!swap && <p>This transaction is not a swap. There is nothing to check.</p>}
            <p className="fine">{utc(at)} · <a href={`https://suiscan.xyz/mainnet/tx/${encodeURIComponent(digest)}`} target="_blank" rel="noreferrer">View transaction</a></p>
            <p className="fine">Sender: <Link href={`/w/${encodeURIComponent(sender)}`}><code>{sender}</code></Link></p>
            {stamped}
          </div>
          {swap && (
            <section className="risks" aria-label="Mistakes">
              <h2>What went wrong</h2>
              {diagnoses.length > 0 && (
                <ul>
                  {diagnoses.map((d) => (
                    <li key={d.kind}><IceIcon tone="broken" /><b>{DIAGNOSES[d.kind]}</b></li>
                  ))}
                </ul>
              )}
              {unchecked.length > 0 ? (
                <p>
                  <IceIcon tone="unknown" /> Not checked: {unchecked.map((kind) => DIAGNOSES[kind]).join(', ')}. There may be
                  mistakes we did not see.
                </p>
              ) : diagnoses.length === 0 && (
                <p>No mistakes found in this trade.</p>
              )}
            </section>
          )}
        </div>
      </div>

      {diagnoses.length > 0 && (
        <div className="act2">
          <div>
            {diagnoses.map((d) => <p key={d.kind}>{WHY[d.kind]}</p>)}
            <p className="cost">
              {cost === null || (exact === null && cost < 1) ? (
                'The cost of this mistake is not counted: it depends on later sales.'
              ) : cost === 0 ? (
                'This time the mistake did not cost you money.'
              ) : (
                <>The mistake cost {exact === null && 'at least '}<b>{usdSmall(cost)}</b>{estimate}</>
              )}
            </p>
            {compared === null && stamped}
          </div>
          {compared !== null && (
            <div>
              <table className="pair">
                <tbody>
                  <tr><th /><th scope="col">As it went</th><th scope="col">With THINICE</th></tr>
                  {buy && amount !== null && <Row name="You paid" went={amount} instead={amount} />}
                  <Row name="Lost to the mistake" went={compared} instead={0} />
                  {amount !== null && (buy
                    ? <Row name="Left of it" went={shownAmount - shownCost} instead={amount} on />
                    : <Row name="You got" went={amount} instead={shownAmount + shownCost} on />)}
                </tbody>
              </table>
              <p className="fine">“With THINICE” is the same trade without the mistake. It is not a promise.</p>
              {stamped}
            </div>
          )}
        </div>
      )}
    </Receipt>
  );
}

function Row({ name, went, instead, on }: { name: string; went: number; instead: number; on?: boolean }) {
  return (
    <tr className={on ? 'on' : undefined}>
      <th scope="row">{name}</th>
      <td>{usd(went)}</td>
      <td>{usd(instead)}</td>
    </tr>
  );
}

export function TradeScreen({ digest }: { digest: string }) {
  const [answer, setAnswer] = useState<Answer>({});
  useEffect(() => {
    void loadTrade(digest).then(setAnswer);
  }, [digest]);
  return <Trade {...answer} />;
}
