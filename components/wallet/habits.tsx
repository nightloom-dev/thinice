// Вкладка «How it trades»: во что обошлись ошибки за период, в каких сделках они были, и все его сделки. Без запросов.
import { type ReactNode, useRef, useState } from 'react';
import { isValidTransactionDigest } from '@mysten/sui/utils';
import { HISTORY_DAYS, HISTORY_MAX_TRANSACTIONS, HOUR_MS } from '../../lib/thresholds';
import type { Diagnosis, WalletReport } from '../../src/contracts';
import { Button } from '../ink/forms';
import { Log, type LogRow, NOT_CHECKED } from '../ink/lists';
import { lossInPen, Mistake } from '../ink/mistake';
import { count } from '../ink/pen';
import { Verdict } from '../ink/text';
import { Writing } from '../ink/writing';
import { StampLabel, usdSmall } from '../ui';
import { DIAGNOSES, MEANS, NEXT_TIME, WHY } from './diagnoses';

const KINDS = Object.keys(DIAGNOSES) as Diagnosis['kind'][];

/**
 * Та же сумма, что mistakesUsd отчёта, но за период; модуль wallet серверный, экрану его брать нельзя (INV-20).
 * Складываем округлённое, как в строках: «$7» и «$11» — это $18. Меньше доллара в строке — «under $1», его не округляем.
 * `null` — есть непосчитанный убыток, а остального меньше доллара: такую сумму не называем.
 */
function cost(diagnoses: Diagnosis[]): number | null {
  const worst = new Map<string, number>();
  for (const { digest, costUsd } of diagnoses) worst.set(digest, Math.max(costUsd ?? 0, worst.get(digest) ?? 0));
  const sum = [...worst.values()].reduce((all, value) => all + (value < 1 ? value : Math.round(value)), 0);
  return sum < 1 && diagnoses.some(({ costUsd }) => costUsd === null) ? null : sum;
}

const entry = ({ digest, at }: Pick<Diagnosis, 'digest' | 'at'>) => ({
  id: digest, when: at.slice(0, 10),
  // Ссылка — только на настоящий digest: по другому разбора нет.
  href: isValidTransactionDigest(digest) ? `/w/tx/${digest}` : undefined,
});

/** Сделка под своей ошибкой: колонка уже названа «Lost», поэтому в строке только сумма. В узком списке колонок нет — «lost» стоит под ней. */
const row = ({ symbol, estimate, costUsd, ...trade }: Diagnosis): LogRow => ({
  ...entry(trade), what: symbol, note: estimate && 'estimate',
  ...(costUsd === null ? { print: NOT_CHECKED } : costUsd === 0 ? { pen: lossInPen(costUsd) } : { pen: costUsd, unit: 'lost' }),
});

/**
 * Строка журнала: `found` — ошибки этой сделки. Галочка — ошибок нет и проверено всё; в старом кэше `checked` нет (ADR-0034).
 * Суммы может не быть и у чистой сделки: «Amount not checked» говорит о сумме, просто «Not checked» спорило бы с галочкой.
 * `small` — что писать вместо этих слов мелко, когда они уже сказаны над списком. `blind` — суммы нет ни у одной сделки:
 * в строке о ней ни слова, и обводить нечего.
 */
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

/** Все сделки периода, новые впереди. `noPrices` — сказать над списком, что сумм нет; `again` — «Try again» сразу за этим. */
function Journal({ rows, about, noPrices, again }: { rows: LogRow[]; about: string; noPrices: boolean; again: ReactNode }) {
  const [all, setAll] = useState(false);
  const first = 10;
  // Суммы нет ни в одной строке — колец не бывает (`blind` у `traded`), и слов о них тоже.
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

/** `report` нет — отчёт ещё в пути: названия четырёх ошибок уже стоят, без ответов. Период считается назад от времени отчёта. */
export function Habits({ report, days, own, onRetry }: { report?: WalletReport; days: number; own: boolean; onRetry?: () => void }) {
  const region = useRef<HTMLElement>(null);
  const { diagnoses = [], thinIceNotMeasured = 0, pricesMissing = 0, trades, stamp } = report ?? {};
  const since = stamp ? Date.parse(stamp.at) - days * 24 * HOUR_MS : 0;
  const inPeriod = ({ at }: { at: string }) => Date.parse(at) >= since;
  const recent = diagnoses.filter(inPeriod).reverse();
  const lost = cost(recent);
  const wrong = new Set(recent.map(({ digest }) => digest)).size;
  const dated = trades?.filter(inPeriod);
  // Без суммы три сделки и больше — это сказано один раз над списком, а в строках мелко. Без суммы все — только над списком.
  const unpriced = dated?.filter(({ usd }) => usd === null).length ?? 0;
  const blind = unpriced > 0 && unpriced === dated?.length;
  const small = unpriced >= 3 ? 'No amount' : undefined;
  const noPrices = blind || small !== undefined;
  const journal = dated?.map((trade) => traded(trade, recent.filter(({ digest }) => digest === trade.digest), small, blind));

  // Самая дорогая ошибка первой. Ненайденные — отдельно, под ними: сказать о них нечего, кроме ответа.
  const groups = KINDS.map((kind) => {
    const found = recent.filter((diagnosis) => diagnosis.kind === kind);
    return { kind, found, usd: cost(found) };
  }).filter(({ found }) => found.length > 0).sort((a, b) => (b.usd ?? 0) - (a.usd ?? 0));

  const who = own ? 'you' : 'it';
  // Заголовок и ошибки — только о выбранном периоде: проверено ли в нём всё, знают его сделки (ADR-0034).
  // Списка сделок нет (старый кэш) — судим по счётчикам, хотя они за всю историю.
  const unsure = dated?.filter(({ checked }) => !checked).length ?? 0;
  const partly = dated ? unsure > 0 : pricesMissing > 0;
  const unmeasured = !dated && thinIceNotMeasured > 0;
  // Ответ — заголовком над всеми ошибками, к которым он относится.
  const others = new Map<string, Diagnosis['kind'][]>();
  for (const kind of KINDS.filter((one) => groups.every((group) => group.kind !== one))) {
    const says = !report ? '\u00a0' : partly || (unmeasured && kind === 'thin_ice') ? 'We could not fully check for:' : 'None found:';
    others.set(says, [...(others.get(says) ?? []), kind]);
  }

  const period = `${own ? 'Your' : 'Its'} last ${days} days`;
  // Старый кэш списка сделок не знает: в заголовке остаётся период.
  const title = journal ? `${count(journal.length, 'trade')},` : period;
  const say = recent.length === 0 ? (partly ? 'not fully checked' : 'no mistakes found')
    : lost === null ? 'cost not checked'
      : lost === 0 ? 'mistakes cost nothing' : `${usdSmall(lost)} lost to mistakes`;
  // Срок из заголовка не повторяем. Проверено не всё и ничего не нашли — так и говорим: «nothing found» читается как «ошибок нет».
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

  // Сноска под списком сделок: сначала о сделках периода, потом обо всей истории — счётчики непроверенного отчёт даёт за неё.
  const were = (n: number, trades = count(n, 'trade')) => `${trades} ${n === 1 ? 'was' : 'were'}`;
  const gaps = [
    pricesMissing > 0 && `${were(pricesMissing)} only partly checked${blind ? '' : ' because price data was missing'}.`,
    thinIceNotMeasured > 0 && `${were(thinIceNotMeasured)} outside Cetus pools, where “${DIAGNOSES.thin_ice}” is not measured.`,
  ].filter(Boolean).join(' And ');
  const shown = journal?.length && (gaps || unsure > 0)
    ? `${term}${unsure > 0 ? `${were(unsure, `${unsure} of ${count(journal.length, 'trade')}`)} not` : 'every trade was'} fully checked. ` : '';
  const note = (shown || gaps) && <p className="fine">{shown}{gaps && `Across all ${HISTORY_DAYS} days: ${gaps}`}</p>;
  const source = (
    <p className="fine">
      {journal && <>We read up to {HISTORY_MAX_TRANSACTIONS} transactions of the last {HISTORY_DAYS} days.<br /></>}
      {stamp ? <StampLabel stamp={stamp} /> : '\u00a0'}
    </p>
  );
  // Кнопка исчезнет на время загрузки: фокус переходит на ошибки.
  const again = pricesMissing > 0 && onRetry && (
    <div className="btns after"><Button onClick={() => { region.current?.focus(); onRetry(); }}>Try again</Button></div>
  );
  const next = <div className="btns"><Button variant="primary" href="/check">Check a trade</Button></div>;
  if (journal?.length === 0) {
    return (
      <>
        <Verdict title={period} say="no trades found" reason={`Nothing to correct.${own ? ' Check the next buy before you make it, and this page stays short.' : ''}`} />
        {next}
        {note}
        {source}
      </>
    );
  }

  return (
    <>
      <section aria-label="Mistakes" aria-busy={!report || undefined} ref={region} tabIndex={-1}>
        {report ? <Verdict title={title} say={say} reason={seen.filter(Boolean).join(' ')} />
          : <Verdict title={title} say="reading the trades" busy reason={`${own ? 'Your' : 'Its'} trades of the last ${HISTORY_DAYS} days, up to ${HISTORY_MAX_TRANSACTIONS} transactions.`} />}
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
      {journal && <Journal about={`${report!.address} trades`} rows={journal} noPrices={noPrices} again={again} />}
      {report && next}
      {note}
      {/* Стоит рядом со словами о ценах: над списком их нет — значит, под сноской. */}
      {!noPrices && again}
      {source}
    </>
  );
}
