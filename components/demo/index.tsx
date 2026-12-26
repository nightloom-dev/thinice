'use client';
// Пример на старте (DESIGN.md «Start»): тот же расчёт, что на экране токена, по снимку ответов маршрутов
// (snapshot.json пишет record.mjs, первая монета — LOFI). Без сети: страница ради примера ничего не запрашивает.
import Link from 'next/link';
import { DEFAULT_AMOUNT_USD } from '../../lib/thresholds.ts';
import type { ClusterReport, CurveResponse, TokenResponse } from '../../src/contracts';
import { iceOf } from '../ink/pen';
import { Amount } from '../ink/text';
import { model, outcomeLevel } from '../token-screen/model';
import { day, tokenHref, usd } from '../ui';
import recorded from './snapshot.json';

/** Одна монета снимка: ответы маршрутов без свечей и адресов. */
export interface Snapshot {
  coinType: string;
  token: TokenResponse;
  curve: CurveResponse;
  clusters: ClusterReport;
  sells: string[];              // ненулевые остатки крупнейшей связанной группы, по возрастанию
}

export function Demo({ snapshot = (recorded as unknown as Snapshot[])[0] }: { snapshot?: Snapshot | null }) {
  if (!snapshot) return null;
  const amountUsd = DEFAULT_AMOUNT_USD;
  const { coinType, token, curve, clusters } = snapshot;
  const { verdict, answer, outcomes, ownUsd } = model({
    // Кривая в снимке записана после кошельков: второй раз её не ждём, иначе суммы группы не видно.
    token: { data: token }, curve: { data: curve }, wider: { data: curve }, clusters: { data: clusters }, amountUsd,
  });
  // Свой выход и исход, по которому вынесен вердикт. Суммы нет — нет и сравнения.
  const sums = outcomes.filter((o) => o.id === 'you' || o.id === answer.shown)
    .flatMap(({ id, name, usd: back, atMost }) => (back === null ? [] : [{ name, back, atMost, level: outcomeLevel(amountUsd, back, ownUsd, id !== 'you') }]));
  if (!verdict || answer.sumUsd === null || !sums.length) return null;
  return (
    <Link className="demo" href={tokenHref(coinType, amountUsd)} prefetch={false}>
      <h2 className="print-lead">
        You buy {usd(amountUsd)} of {token.rights.token.symbol}. If price returns to where it was before you bought:
      </h2>
      <div className="demo-sums">
        {sums.map(({ name, back, atMost, level }) => (
          <Amount key={name} label={name} amount={amountUsd} back={back} atMost={atMost} state={iceOf(level, verdict.level !== 'solid' || atMost)} />
        ))}
      </div>
      <p className="fine">Example, data from {day(curve.stamp.at)}</p>
      {/* Ссылка — весь блок, а видно это по подчёркнутым словам. */}
      <span className="ti-text print-base">Open this check</span>
    </Link>
  );
}
