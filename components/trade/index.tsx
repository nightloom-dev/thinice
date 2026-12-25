'use client';
// Разбор одной сделки чеком (SPEC §11.4, DESIGN.md «Past trade»). Нет ни report, ни error — идёт загрузка.
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { HOUR_MS } from '../../lib/thresholds.ts';
import type { ApiError, TradeReport } from '../../src/contracts';
import { TradeChart } from '../ink/chart.tsx';
import { Button } from '../ink/forms.tsx';
import { Pen, Struck } from '../ink/marks.tsx';
import { Mistake } from '../ink/mistake.tsx';
import { cx, iceState, inPen, percent, shortAddress, usd, usdSmall } from '../ink/pen.ts';
import { Verdict } from '../ink/text.tsx';
import { load } from '../load';
import { UNKNOWN } from '../smart-input';
import { useAddress } from '../swap';
import { useOpened } from '../top-bar/opened';
import { StampLabel, utc } from '../ui';
import { DIAGNOSES, LOST_TO, NEEDS, NEXT_TIME, WHY } from '../wallet/diagnoses';
import { WalletTabs } from '../wallet/tabs';

type Answer = { report?: TradeReport; error?: ApiError['error'] };

export async function loadTrade(digest: string, request: typeof fetch = fetch): Promise<Answer> {
  const { data, error } = await load<TradeReport>(`/api/trade?digest=${encodeURIComponent(digest)}`, undefined, request);
  return data ? { report: data } : { error };
}

/** Слова пером в заголовке и пояснение печатью: сколько стоила ошибка и чего мы не знаем. `told` — цену «Too big» назвали оба, в «what we see» её не повторяем. */
function finding({ diagnoses, unchecked }: TradeReport, mine: boolean): { say: string; note?: string; cost: number | null; told?: boolean } {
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
  // Ниже стоит цена через сутки, и бывает, что она выше: без этой фразы «потеряно» ей противоречит.
  const told = worst.kind === 'thin_ice';
  const notes = [
    told && `${mine ? 'Your' : 'This wallet’s'} own buy moved the price, whatever it did later.`,
    partial && 'The cost of tilt is not counted: it depends on later sales.',
    others.length > 0 && 'Only the costliest mistake is counted.',
    worst.estimate && 'This is an estimate.',
  ].filter(Boolean);
  const about = partial ? 'at least ' : worst.estimate && cost >= 1 ? 'about ' : '';
  return { say: `${about}${usdSmall(cost)} lost to ${LOST_TO[worst.kind]}`, note: notes.join(' '), cost, told };
}

function Row({ name, children }: { name: string; children: ReactNode }) {
  return <tr><th scope="row">{name}</th><td>{children}</td></tr>;
}

type Detail = NonNullable<TradeReport['detail']>;

/** Сколько те же токены стоили через сутки. Сутки не прошли или свечей после сделки нет — `undefined`. */
function dayLater({ at, stamp }: TradeReport, { tokens, candles }: Detail): number | undefined {
  const traded = Date.parse(at);
  // Время отчёта, а не часы браузера: ответ бывает из кэша.
  if (Date.parse(stamp.at) < traded + 24 * HOUR_MS) return undefined;
  // Свечи кончаются через сутки после сделки. Часы без сделок источник пропускает: цена тогда прежняя, из последней свечи.
  const last = candles.findLast((c) => Date.parse(c.at) > traded);
  return last && tokens * last.close;
}

function Went({ name, when, note, children }: { name: string; when?: ReactNode; note?: string; children: ReactNode }) {
  return (
    <tr>
      <td>{when}</td>
      <th scope="row">{name}{note && <small>{note}</small>}</th>
      <td className="went"><span className="pair">{children}</span></td>
    </tr>
  );
}

/** Чек с подробностями (ADR-0032). Сделку закрытия мы не знаем: «Came back» и «Result» здесь нет (LATER.md, L-10). */
function WentTable({ report, detail, buy, mine }: { report: TradeReport; detail: Detail; buy: boolean; mine: boolean }) {
  const { at, swap, diagnoses } = report;
  const { movedPct, poolFeePct } = detail;
  const amount = swap?.usd ?? null;
  const later = dayLater(report, detail);
  // Разница — между теми же округлёнными суммами, что стоят на экране.
  const change = later === undefined || amount === null ? 0 : Math.round(later) - Math.round(amount);
  const thinIce = diagnoses.find((d) => d.kind === 'thin_ice')?.costUsd;
  const fee = poolFeePct === null ? 'Not checked' : percent(poolFeePct);
  return (
    <table className="log is-receipt">
      <thead><tr><th scope="col">When</th><th scope="col">What happened</th><th scope="col">As it went</th></tr></thead>
      <tbody>
        <Went name={`${mine ? 'You' : 'It'} ${buy ? 'paid' : 'sold for'}`} when={<time dateTime={at}>{utc(at)}</time>}>
          {amount === null ? 'Not checked' : usdSmall(amount)}
        </Went>
        <Went name={`${mine ? 'Your' : 'Its'} ${buy ? 'buy' : 'sale'} moved the price`}>
          {movedPct === null ? 'Not measured' : percent(Math.abs(movedPct))}
        </Went>
        {/* Откуда сумма в заголовке или у «Too big»: это цена сдвига строкой выше. */}
        {movedPct !== null && thinIce ? <Went name="Cost of moving the price"><Pen>{usdSmall(thinIce)}</Pen></Went> : null}
        <Went name="Pool fee">
          {poolFeePct !== null && diagnoses.some((d) => d.kind === 'overpaid_pool')
            ? <><Struck state="cracks" small>{fee}</Struck><Pen>another takes less</Pen></>
            : fee}
        </Went>
        {later !== undefined && (
          <Went name="24 hours later" note="The same tokens at the price then, on paper.">
            {usdSmall(later)}{change !== 0 && <Pen>{`${usd(Math.abs(change))} ${change > 0 ? 'more' : 'less'}`}</Pen>}
          </Went>
        )}
      </tbody>
    </table>
  );
}

/** `mine` — сделка подключённого кошелька: тогда «Your wallet, you bought». */
export function Trade({ report, error, mine = false, onRetry }: Answer & { mine?: boolean; onRetry?: () => void }) {
  const region = useRef<HTMLElement>(null);
  const wallet = report?.sender;
  const traded = report?.swap;
  useOpened(traded ? { what: 'Past trade', text: traded.usd === null ? traded.symbol : `${traded.symbol} for ${usd(traded.usd)}` } : undefined);
  // Кнопка исчезнет на время загрузки: фокус переходит на экран сделки.
  const again = onRetry && <div className="btns"><Button onClick={() => { region.current?.focus(); onRetry(); }}>Try again</Button></div>;
  const screen = (content: ReactNode) => (
    <section className="trade" aria-label="Trade" ref={region} tabIndex={-1}>
      {/* Чей кошелёк, скажет только ответ: до него вкладок не видно, но место под них занято. */}
      <div className={cx('trade-tabs', !wallet && 'is-empty')}>
        <WalletTabs value="trades" own={mine} base={`/w/${encodeURIComponent(wallet ?? '')}`} address={wallet ?? '\u00a0'} />
      </div>
      {content}
    </section>
  );
  if (error) {
    return screen(
      <>
        <Verdict title="Past trade" say={UNKNOWN.includes(error.code) ? 'not checked' : 'no answer'} reason={<span role="status">{error.message}</span>} />
        {again}
      </>,
    );
  }
  if (!report) return screen(<Verdict title="Past trade" say="reading it" busy reason="Loading trade…" />);

  const { digest, sender, at, swap, diagnoses, unchecked, detail, stamp } = report;
  const who = mine ? 'you' : 'it';
  const { say, note, cost, told } = finding(report, mine);
  const amount = swap?.usd ?? null;
  const buy = swap?.side === 'buy';
  const seen = swap && (
    <section className="seen" aria-label="Mistakes">
      <h2><Pen>what we see</Pen></h2>
      {diagnoses.map((d) => <Mistake key={d.kind} kind={d.kind} detail={`${WHY[d.kind](who)} ${NEXT_TIME[d.kind](who)}`} costUsd={told && d.kind === 'thin_ice' ? undefined : d.costUsd} />)}
      {unchecked.length > 0 && (
        <dl className="unseen print-base">
          {unchecked.map((kind) => <div key={kind}><dt>{DIAGNOSES[kind]}</dt><dd>Not checked. {NEEDS[kind](amount !== null)}</dd></div>)}
        </dl>
      )}
      {unchecked.length > 0 && again}
      {diagnoses.length + unchecked.length === 0 && <p className="print-row">Nothing went wrong that we know how to check.</p>}
    </section>
  );
  return screen(
    <>
      {swap ? (
        <Verdict
          title={(
            <>
              {buy ? 'Bought' : 'Sold'} <span className="lost-name">{swap.symbol}</span>{' '}
              {/* Ошибка есть, поэтому галочки «держит» не бывает даже при малой потере. */}
              {amount !== null && <span className="ti-nowrap">for {cost ? <Struck state={iceState(amount, amount - cost, true)}>{usdSmall(amount)}</Struck> : usdSmall(amount)}</span>}
            </>
          )}
          say={say} reason={note}
        />
      ) : <Verdict title="Not a swap" say="nothing to check" reason="This transaction is not a swap." />}

      {swap && detail ? (
        <>
          {detail.candles.length > 1 && (
            <TradeChart candles={detail.candles} at={at} symbol={swap.symbol}
              pen={`${mine ? 'you ' : ''}${buy ? 'bought' : 'sold'}${amount === null ? '' : `, ${inPen(amount)}`}`} />
          )}
          <WentTable {...{ report, detail, buy, mine }} />
          {seen}
        </>
      ) : (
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
          {seen}
        </div>
      )}

      <div className="trade-end">
        <p className="fine"><StampLabel stamp={stamp} /></p>
        <div className="btns">
          {swap && <Button variant="primary" href="/check">Check your next trade</Button>}
          <Button variant="text" href={`https://suiscan.xyz/mainnet/tx/${encodeURIComponent(digest)}`} target="_blank" rel="noreferrer">View transaction</Button>
        </div>
      </div>
    </>,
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
