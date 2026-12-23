'use client';
// Пример на старте (DESIGN.md «Старт»): тот же расчёт и график, что на экране токена, по снимку ответов маршрутов
// (snapshot.json пишет record.mjs). Без сети: страница / ради примера ничего не запрашивает.
import Link from 'next/link';
import type { ClusterReport, CurveResponse, TokenResponse } from '../../src/contracts';
import { LEVEL_CLASS } from '../answer';
import { chartOutcomes } from '../outcomes';
import { model } from '../token-screen/model';
import { BADGES, IceIcon, lossText, outcomeText, tokenHref, usd } from '../ui';
import { WhatIf } from '../what-if';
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
  const { verdict, dead, answer, outcomes, curves } = model({
    token: { data: token }, curve: { data: curve }, clusters: { data: clusters }, amountUsd,
  });
  // Без исхода (продать нельзя) графика нет — и примера тоже.
  if (!verdict || !curves || answer.sumUsd === null || answer.shown === undefined) return null;
  const level = dead ? 'broken' : verdict.level;
  const symbol = token.rights.token.symbol;
  return (
    <Link className="canvas demo" href={tokenHref(coinType, amountUsd)} prefetch={false}>
      <div className="then">
        <div className={`verdict ${LEVEL_CLASS[level]}`}>
          <p className="state"><IceIcon tone={level} />{dead ? 'No way out' : BADGES[level].word}</p>
          <p className="big">
            <b>{usd(answer.sumUsd)}</b>
            <span className="beside">
              <span>comes back <strong>−{lossText(answer.sumUsd, amountUsd)}%</strong></span>
            </span>
          </p>
          <p className="fine">{outcomeText(answer.shown)}</p>
          <p className="why">You buy {usd(amountUsd)} of {symbol}.</p>
          <p className="fine">Example, data from {day(curve.stamp.at)}</p>
        </div>
      </div>
      {/* Только картинка: кнопки графика внутри ссылки не должны получать ни фокус, ни клики. */}
      <div inert>
        <WhatIf
          curves={curves}
          candles={token.liquidity.candles}
          amountUsd={amountUsd}
          outcomes={chartOutcomes(amountUsd, outcomes)}
          chosen={outcomes.find((o) => o.id === answer.shown)!.name}
        />
      </div>
    </Link>
  );
}
