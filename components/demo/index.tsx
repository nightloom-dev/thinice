'use client';
// Пример на старте (DESIGN.md «Start»): тот же расчёт, что на экране токена, по снимку ответов маршрутов
// (snapshot.json пишет record.mjs). Без сети: страница / ради примера ничего не запрашивает.
import Link from 'next/link';
import type { ClusterReport, CurveResponse, TokenResponse } from '../../src/contracts';
import { iceOf } from '../ink/pen';
import { Amount } from '../ink/text';
import { chartOutcomes } from '../outcomes';
import { model } from '../token-screen/model';
import { tokenHref, usd } from '../ui';
import recorded from './snapshot.json';

export interface Snapshot {
  coinType: string;
  amountUsd: number;
  token: TokenResponse;
  curve: CurveResponse;
  clusters: ClusterReport;
}

const day = (at: string) =>
  new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export function Demo({ snapshot = recorded as unknown as Snapshot }: { snapshot?: Snapshot | null }) {
  if (!snapshot) return null;
  const { coinType, amountUsd, token, curve, clusters } = snapshot;
  const { verdict, answer, outcomes } = model({
    token: { data: token }, curve: { data: curve }, clusters: { data: clusters }, amountUsd,
  });
  // Свой выход и исход, по которому вынесен вердикт. Суммы нет — нет и сравнения.
  const sums = chartOutcomes(amountUsd, outcomes.filter((o) => o.id === 'you' || o.id === answer.shown))
    .flatMap(({ name, usd: back, level }) => (back === null || !level ? [] : [{ name, back, level }]));
  if (!verdict || answer.sumUsd === null || !sums.length) return null;
  return (
    <Link className="demo" href={tokenHref(coinType, amountUsd)} prefetch={false}>
      <h2 className="print-lead">
        You buy {usd(amountUsd)} of {token.rights.token.symbol}. If price returns to where it was before you bought:
      </h2>
      <div className="demo-sums">
        {sums.map(({ name, back, level }) => (
          <Amount key={name} label={name} amount={amountUsd} back={back} state={iceOf(level, verdict.level !== 'solid')} />
        ))}
      </div>
      <p className="fine">Example, data from {day(curve.stamp.at)}</p>
    </Link>
  );
}
