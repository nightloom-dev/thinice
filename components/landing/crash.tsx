'use client';
// «Crash-test it before you buy» (docs/design/DESIGN.md «Лендинг `/`»): одна сумма, четыре монеты снимка и что о каждой говорит проверка.
import './crash.css';
import Link from 'next/link';
import { useState } from 'react';
import { NOT_CHECKED } from '../ink/lists';
import { Pen, Struck, Tick } from '../ink/marks';
import { backText } from '../ink/pen';
import { AmountRuler } from '../ink/ruler';
import { Back } from '../ink/text';
import { Writing } from '../ink/writing';
import { tokenHref, usd } from '../ui';
import { Raised } from './fall';
import { coins, putUsd, type Row, rows } from './model';

function Coin({ href, amountUsd, symbol, sumUsd, atMost, ice, solid, reason }: Row & { href: string; amountUsd: number }) {
  // Штрих под пальцем (`still`) — только у дописанной строки: та, до которой не долистали, ещё ждёт своего показа.
  const [written, setWritten] = useState(false);
  return (
    <Writing as="li" answer={`landing crash ${symbol}`} cssMs={750} whenSeen still={written} onDone={() => setWritten(true)}>
      <Link className="coin" href={href} prefetch={false}>{symbol}</Link>
      <span className="put">{ice ? <Struck amountUsd={amountUsd} state={ice} live /> : usd(amountUsd)}{solid && <Tick />}</span>
      {sumUsd === null ? <span className="print-lead">{NOT_CHECKED}</span> : <Pen><Raised>{backText(sumUsd, atMost)}</Raised><Back /></Pen>}
      <span className="print-lead reason">{reason}</span>
    </Writing>
  );
}

export function Crash() {
  const [amountUsd, setAmountUsd] = useState(putUsd);
  return (
    <section className="crash">
      <h2 className="big">Crash-test it<br />before you buy</h2>
      <AmountRuler label="You put in" value={amountUsd} onChange={setAmountUsd} />
      <ul>
        {rows(coins, amountUsd).map((row, i) => (
          <Coin key={row.symbol} href={tokenHref(coins[i]!.coinType, amountUsd)} amountUsd={amountUsd} {...row} />
        ))}
      </ul>
    </section>
  );
}
