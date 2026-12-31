import { type ReactNode, useRef, useState } from 'react';
import { isValidTransactionDigest } from '@mysten/sui/utils';
import { HISTORY_DAYS, HISTORY_MAX_TRANSACTIONS } from '../../lib/thresholds';
import type { Diagnosis, WalletReport } from '../../src/contracts';
import { Button } from '../ink/forms';
import { Log, type LogRow, NOT_CHECKED } from '../ink/lists';
import { lossInPen, Mistake } from '../ink/mistake';
import { count, roundUsd } from '../ink/pen';
import { Verdict } from '../ink/text';
import { phraseMs } from '../ink/wait';
import { Writing } from '../ink/writing';
import { tradeHref, usdSmall } from '../ui';
import { DIAGNOSES, LOOKING_FOR, MEANS, NEXT_TIME, WHY } from './diagnoses';
import { type Answer, within } from './report';

const KINDS = Object.keys(DIAGNOSES) as Diagnosis['kind'][];
/** In seconds, how long the coins, their quotes and the trades usually take, and where on the line each of them ends. */
const wait = { usual: [1, 1, 2], marks: [0.25, 0.5, 1] };
const penMs = 700;

/**
 * Sums rounded values, as in the rows: "$7" and "$11" make $18. null: a loss is not
 * priced and the rest is below a dollar.
 */
function cost(diagnoses: Diagnosis[]): number | null {
  const worst = new Map<string, number>();
  for (const { digest, costUsd } of diagnoses) worst.set(digest, Math.max(costUsd ?? 0, worst.get(digest) ?? 0));
  const sum = [...worst.values()].reduce((all, value) => all + roundUsd(value), 0);
  return sum < 1 && diagnoses.some(({ costUsd }) => costUsd === null) ? null : sum;
}

const entry = ({ digest, at }: Pick<Diagnosis, 'digest' | 'at'>) => ({
  id: digest, when: at.slice(0, 10),
  href: isValidTransactionDigest(digest) ? tradeHref(digest) : undefined,
});

const row = ({ symbol, estimate, costUsd, ...trade }: Diagnosis): LogRow => ({
  ...entry(trade), what: symbol, note: estimate && 'estimate',
  ...(costUsd === null ? { print: NOT_CHECKED } : costUsd === 0 ? { pen: lossInPen(costUsd) } : { pen: costUsd, unit: 'lost' }),
});

/** A tick means no mistakes and everything checked; `checked` is missing in an old cache. */
function traded(
  { symbol, side, usd, checked, ...trade }: NonNullable<WalletReport['trades']>[number], found: Diagnosis[], small?: string, blind?: boolean,
): LogRow {
  const lost = cost(found);
  const most = Math.max(...found.map(({ costUsd }) => costUsd ?? 0));
  const estimate = lost !== null && found.some((diagnosis) => diagnosis.estimate && diagnosis.costUsd === most);
  return {
    ...entry(trade), what: `${side === 'buy' ? 'Bought' : 'Sold'} ${symbol}`,
    note: [...found.map(({ kind }) => DIAGNOSES[kind]), estimate && 'estimate'].filter(Boolean).join(', '),
    ...(!blind && { print: usd === null ? 'Amount not checked' : usdSmall(usd), small: usd === null ? small : undefined }),
    ...(found.length > 0 ? { mark: blind ? undefined : 'ring', pen: lost === null ? 'cost not checked' : lossInPen(lost) } : { ok: checked === true }),
  };
}

function Journal({ rows, about, noPrices, again }: { rows: LogRow[]; about: string; noPrices: boolean; again: ReactNode }) {
  const [all, setAll] = useState(false);
  const first = 10;
  const marks = rows.some(({ print }) => print !== undefined) ? 'tick or ring' : 'tick';
  const signs = [
    rows.some(({ ok }) => ok) && 'A tick is a clean trade, even if it lost.',
    rows.some(({ ok, mark }) => ok || mark) && rows.some(({ ok, pen }) => !ok && pen === undefined) && `A trade with no ${marks} may not be fully checked.`,
    noPrices && 'Dollar amounts are missing: no price data came.',
  ].filter(Boolean).join(' ');
  return (
    <section className="journal" aria-label="All trades">
      <h2 className="print-row">All trades</h2>
      {signs && <p className="fine">{signs}</p>}
      {noPrices && again}
      <Log about={about} rows={all ? rows : rows.slice(0, first)} head={['When', 'Trade', 'Amount']} />
      {rows.length > first && (
        <div className="btns after"><Button onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${rows.length} trades`}</Button></div>
      )}
    </section>
  );
}

export function Habits({ report, coins, hand, days, own, onRetry }: Answer & { days: number; own: boolean; onRetry?: () => void }) {
  const region = useRef<HTMLElement>(null);
  const { diagnoses = [], thinIceNotMeasured = 0, pricesMissing = 0, trades, stamp } = report ?? {};
  const inPeriod = within(stamp, days);
  const recent = diagnoses.filter(inPeriod).reverse();
  const lost = cost(recent);
  const wrong = new Set(recent.map(({ digest }) => digest)).size;
  const dated = trades?.filter(inPeriod);
  const unpriced = dated?.filter(({ usd }) => usd === null).length ?? 0;
  const blind = unpriced > 0 && unpriced === dated?.length;
  const small = unpriced >= 3 ? 'No amount' : undefined;
  const noPrices = blind || small !== undefined;
  const journal = dated?.map((trade) => traded(trade, recent.filter(({ digest }) => digest === trade.digest), small, blind));

  const groups = KINDS.map((kind) => {
    const found = recent.filter((diagnosis) => diagnosis.kind === kind);
    return { kind, found, usd: cost(found) };
  }).filter(({ found }) => found.length > 0).sort((a, b) => (b.usd ?? 0) - (a.usd ?? 0));

  const who = own ? 'you' : 'it';
  // In an old cache without the trade list, the counters stand in, although they cover the whole history.
  const unsure = dated?.filter(({ checked }) => !checked).length ?? 0;
  const partly = dated ? unsure > 0 : pricesMissing > 0;
  const unmeasured = !dated && thinIceNotMeasured > 0;
  const none = journal?.length === 0;
  const others = new Map<string, Diagnosis['kind'][]>();
  for (const kind of report && !none ? KINDS.filter((one) => groups.every((group) => group.kind !== one)) : []) {
    const says = partly || (unmeasured && kind === 'thin_ice') ? 'We could not fully check for:' : 'None found:';
    others.set(says, [...(others.get(says) ?? []), kind]);
  }

  const period = `${own ? 'Your' : 'Its'} last ${days} days`;
  const title = journal ? `${count(journal.length, 'trade')},` : period;
  const say = recent.length === 0 ? (partly ? 'not fully checked' : 'no mistakes found')
    : lost === null ? 'cost not checked'
      : lost === 0 ? 'mistakes cost nothing' : `${usdSmall(lost)} lost to mistakes`;
  // "Nothing found" alone reads as "no mistakes".
  const term = journal ? `In the last ${days} days: ` : '';
  const seen = recent.length === 0
    ? [partly ? `In the last ${days} days there may be mistakes we did not see.` : `In the analysed trades of the last ${days} days.`]
    : [
      `${term}${count(recent.length, 'mistake')} in ${count(wrong, 'trade')}.`,
      recent.length > wrong && 'A trade with more than one mistake counts once, by the costliest.',
      recent.some(({ estimate }) => estimate) && 'Some of the cost is an estimate.',
      recent.some(({ costUsd }) => costUsd === null) && 'The cost of tilt is not counted: it depends on later sales.',
      partly && 'Some trades are not fully checked, so the real total may be higher.',
    ];

  // The report's counters of unchecked trades cover the whole history, not the period.
  const were = (n: number, trades = count(n, 'trade')) => `${trades} ${n === 1 ? 'was' : 'were'}`;
  const gaps = [
    pricesMissing > 0 && `${were(pricesMissing)} only partly checked${blind ? '' : ' because price data was missing'}.`,
    thinIceNotMeasured > 0 && `${were(thinIceNotMeasured)} outside Cetus pools, where “${DIAGNOSES.thin_ice}” is not measured.`,
  ].filter(Boolean).join(' And ');
  const shown = journal?.length && (gaps || unsure > 0)
    ? `${term}${unsure > 0 ? `${were(unsure, `${unsure} of ${count(journal.length, 'trade')}`)} not` : 'every trade was'} fully checked. ` : '';
  const note = (shown || gaps) && <p className="fine">{shown}{gaps && `Across all ${HISTORY_DAYS} days: ${gaps}`}</p>;
  const reach = journal && <p className="fine">We read up to {HISTORY_MAX_TRANSACTIONS} transactions of the last {HISTORY_DAYS} days.</p>;
  const again = pricesMissing > 0 && onRetry && (
    <div className="btns after"><Button onClick={() => { region.current?.focus(); onRetry(); }}>Try again</Button></div>
  );
  const verdict = !report ? { title: period, say: null, reason: `${own ? 'Your' : 'Its'} trades of the last ${HISTORY_DAYS} days, up to ${HISTORY_MAX_TRANSACTIONS} transactions. ${LOOKING_FOR}` }
    : none ? { title: period, say: 'no trades found', reason: `Nothing to correct.${own ? ' Check the next buy before you make it, and this page stays short.' : ''}` }
      : { title, say, reason: seen.filter(Boolean).join(' ') };

  return (
    <>
      <section aria-label={none ? undefined : 'Mistakes'} aria-busy={!report || undefined} ref={region} tabIndex={-1}>
        <Writing answer={report ? `trades ${report.address} ${days} ${verdict.say}` : 'reading the trades'} waits={!report} keep
          cssMs={report ? undefined : phraseMs} budgetMs={penMs}>
          <Verdict {...verdict} wait={{ say: 'reading the trades', line: { ...wait, got: report ? wait.usual.length : hand ? 2 : Number(!!coins) } }} />
        </Writing>
        {report && groups.length > 0 && (
          <ul className="mistakes">
            {groups.map(({ kind, found, usd }) => (
              <li key={kind}>
                <Writing answer={`mistake ${report.address} ${kind} ${usd}`} whenSeen budgetMs={800}>
                  <Mistake kind={kind} costUsd={usd}
                    detail={[`${count(found.length, 'trade')}.`, WHY[kind](who), NEXT_TIME[kind](who)].join(' ')} />
                </Writing>
                <Log about={`${report.address} ${kind}`} rows={found.map(row)} head={['When', 'Trade', 'Lost']} />
              </li>
            ))}
          </ul>
        )}
        {others.size > 0 && (
          <dl className="unseen print-base">
            {[...others].map(([says, kinds]) => (
              <div key={says}>
                <dt>{says}</dt>
                {kinds.map((kind) => <dd key={kind}><b>{DIAGNOSES[kind]}.</b> {MEANS[kind]}</dd>)}
              </div>
            ))}
          </dl>
        )}
      </section>
      {journal && !none && <Journal about={`${report!.address} trades`} rows={journal} noPrices={noPrices} again={again} />}
      {report && <div className="btns"><Button variant="primary" href="/check">Check a trade</Button></div>}
      {note}
      {!noPrices && !none && again}
      {reach}
    </>
  );
}
