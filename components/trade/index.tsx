'use client';
// Разбор одной сделки чеком (SPEC §11.4, DESIGN.md «Past trade»). Нет ни report, ни error — идёт загрузка.
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import type { ApiError, Diagnosis, TradeReport } from '../../src/contracts';
import { Button } from '../ink/forms.tsx';
import { Pen, Struck } from '../ink/marks.tsx';
import { Mistake } from '../ink/mistake.tsx';
import { iceState, shortAddress, usdSmall } from '../ink/pen.ts';
import { Verdict } from '../ink/text.tsx';
import { load } from '../load';
import { UNKNOWN } from '../smart-input';
import { useAddress } from '../swap';
import { StampLabel, utc } from '../ui';
import { DIAGNOSES } from '../wallet/diagnoses';

type Answer = { report?: TradeReport; error?: ApiError['error'] };

export async function loadTrade(digest: string, request: typeof fetch = fetch): Promise<Answer> {
  const { data, error } = await load<TradeReport>(`/api/trade?digest=${encodeURIComponent(digest)}`, undefined, request);
  return data ? { report: data } : { error };
}

const WHY: Record<Diagnosis['kind'], (who: 'you' | 'it') => string> = {
  thin_ice: () => 'The buy was large for this pool and pushed its own price up.',
  fomo: (who) => `${who === 'you' ? 'You' : 'It'} bought near the top of the day’s range, right after a fast price rise.`,
  tilt: (who) => `Soon after selling at a loss ${who} bought again, with at least as much money.`,
  overpaid_pool: () => 'A pool of the same pair charges a lower fee (compared with today’s fees).',
};

/** Слова пером в заголовке и пояснение печатью: сколько стоила ошибка и чего мы не знаем. */
function finding({ diagnoses, unchecked }: TradeReport): { say: string; note?: string; cost: number | null } {
  if (diagnoses.length === 0) {
    return unchecked.length > 0
      ? { say: 'not fully checked', note: 'There may be mistakes we did not see.', cost: null }
      : { say: 'no mistakes found', cost: null };
  }
  // Цена ошибки — самый дорогой диагноз, не сумма (contracts/wallet.md).
  const [worst, ...others] = diagnoses.filter((d) => d.costUsd !== null).sort((a, b) => b.costUsd! - a.costUsd!);
  const cost = worst?.costUsd ?? null;
  // Есть непосчитанный диагноз — известная цена лишь нижняя граница; «at least under $1» не говорим.
  const partial = others.length + 1 < diagnoses.length;
  if (!worst || cost === null || (partial && cost < 1)) {
    return { say: 'cost not checked', note: 'The cost of this mistake is not counted: it depends on later sales.', cost: null };
  }
  if (cost === 0) return { say: 'it cost nothing', note: 'This time the mistake did not cost money.', cost };
  const notes = [
    partial && 'The cost of tilt is not counted: it depends on later sales.',
    others.length > 0 && 'Only the costliest mistake is counted.',
    worst.estimate && 'This is an estimate.',
  ].filter(Boolean);
  const about = partial ? 'at least ' : worst.estimate && cost >= 1 ? 'about ' : '';
  return { say: `${about}${usdSmall(cost)} lost`, note: notes.join(' '), cost };
}

function Row({ name, children }: { name: string; children: ReactNode }) {
  return <tr><th scope="row">{name}</th><td>{children}</td></tr>;
}

/** `mine` — сделка подключённого кошелька: тогда «Your wallet, you bought». */
export function Trade({ report, error, mine = false, onRetry }: Answer & { mine?: boolean; onRetry?: () => void }) {
  const region = useRef<HTMLElement>(null);
  const screen = (content: ReactNode, back?: ReactNode) => (
    <section className="trade" aria-label="Trade" ref={region} tabIndex={-1}>
      <p className="trade-back">{back}</p>
      {content}
    </section>
  );
  if (error) {
    return screen(
      <>
        <Verdict title="Past trade" say={UNKNOWN.includes(error.code) ? 'not checked' : 'no answer'} reason={<span role="status">{error.message}</span>} />
        {/* Кнопка исчезнет на время загрузки: фокус переходит на экран сделки. */}
        {onRetry && <div className="btns"><Button onClick={() => { region.current?.focus(); onRetry(); }}>Try again</Button></div>}
      </>,
    );
  }
  if (!report) return screen(<Verdict title="Past trade" say="reading it" busy reason="Loading trade…" />);

  const { digest, sender, at, swap, diagnoses, unchecked, stamp } = report;
  const who = mine ? 'you' : 'it';
  const { say, note, cost } = finding(report);
  const amount = swap?.usd ?? null;
  const buy = swap?.side === 'buy';
  return screen(
    <>
      {swap ? (
        <Verdict
          title={(
            <>
              {buy ? 'Bought' : 'Sold'} <span className="lost-name">{swap.symbol}</span>
              {/* Ошибка есть, поэтому галочки «держит» не бывает даже при малой потере. */}
              {amount !== null && <> for {cost ? <Struck state={iceState(amount, amount - cost, true)}>{usdSmall(amount)}</Struck> : usdSmall(amount)}</>}
            </>
          )}
          say={say} reason={note}
        />
      ) : <Verdict title="Not a swap" say="nothing to check" reason="This transaction is not a swap." />}

      <div className="two">
        <table className="receipt">
          <caption className="print-row">As it went</caption>
          <tbody>
            {swap && <Row name={buy ? 'Buy' : 'Sell'}><span className="lost-name">{swap.symbol}</span></Row>}
            <Row name="When"><time dateTime={at}>{utc(at)}</time></Row>
            <Row name="Wallet">{mine ? 'Your wallet' : 'This wallet'} <span title={sender}>{shortAddress(sender)}</span></Row>
            {swap && <Row name={buy ? 'Paid' : 'Got'}>{amount === null ? 'Not checked' : usdSmall(amount)}</Row>}
          </tbody>
        </table>
        {swap && (
          <section className="seen" aria-label="Mistakes">
            <h2><Pen>what we see</Pen></h2>
            {diagnoses.map((d) => <Mistake key={d.kind} kind={d.kind} detail={WHY[d.kind](who)} costUsd={d.costUsd} />)}
            {unchecked.map((kind) => <p key={kind} className="print-row"><b>{DIAGNOSES[kind]}</b> Not checked</p>)}
            {diagnoses.length + unchecked.length === 0 && <p className="print-row">Nothing went wrong that we know how to check.</p>}
          </section>
        )}
      </div>

      <div className="trade-end">
        <p className="fine"><StampLabel stamp={stamp} /></p>
        {/* Здесь же встанет «Card for X» (thinice-vbw.25). */}
        <div className="btns">
          <Button variant="text" href={`https://suiscan.xyz/mainnet/tx/${encodeURIComponent(digest)}`} target="_blank" rel="noreferrer">View transaction</Button>
        </div>
      </div>
    </>,
    <Button variant="text" href={`/w/${encodeURIComponent(sender)}`} prefetch={false}>{mine ? 'Back to your wallet' : 'Back to this wallet'}</Button>,
  );
}

export function TradeScreen({ digest }: { digest: string }) {
  const [answer, setAnswer] = useState<Answer>({});
  const address = useAddress();
  const read = useCallback(() => void loadTrade(digest).then(setAnswer), [digest]);
  useEffect(read, [read]);
  const retry = () => {
    setAnswer({});
    read();
  };
  return <Trade {...answer} mine={address !== undefined && address === answer.report?.sender} onRetry={retry} />;
}
