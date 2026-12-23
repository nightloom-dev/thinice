// Вкладка «How it trades»: во что обошлись ошибки за период и в каких сделках они были. Чистый вид, без запросов.
import { isValidTransactionDigest } from '@mysten/sui/utils';
import { HISTORY_DAYS, HISTORY_MAX_TRANSACTIONS, HOUR_MS } from '../../lib/thresholds';
import type { Diagnosis, WalletReport } from '../../src/contracts';
import { Log, type LogRow, NOT_CHECKED } from '../ink/lists';
import { lossInPen, Mistake } from '../ink/mistake';
import { count } from '../ink/pen';
import { Verdict } from '../ink/text';
import { Writing } from '../ink/writing';
import { StampLabel, usdSmall } from '../ui';
import { DIAGNOSES, NEXT_TIME, WHY } from './diagnoses';

const KINDS = Object.keys(DIAGNOSES) as Diagnosis['kind'][];

/**
 * Та же сумма, что mistakesUsd отчёта, но за период; модуль wallet серверный, экрану его брать нельзя (INV-20).
 * `null` — есть непосчитанный убыток, а остального меньше доллара: такую сумму не называем.
 */
function cost(diagnoses: Diagnosis[]): number | null {
  const worst = new Map<string, number>();
  for (const { digest, costUsd } of diagnoses) worst.set(digest, Math.max(costUsd ?? 0, worst.get(digest) ?? 0));
  const sum = [...worst.values()].reduce((all, value) => all + value, 0);
  return sum < 1 && diagnoses.some(({ costUsd }) => costUsd === null) ? null : sum;
}

const row = ({ digest, at, symbol, estimate, costUsd }: Diagnosis): LogRow => ({
  id: digest, when: at.slice(0, 10), what: symbol, note: estimate && 'estimate',
  // Ссылка — только на настоящий digest: по другому разбора нет.
  href: isValidTransactionDigest(digest) ? `/w/tx/${digest}` : undefined,
  ...(costUsd === null ? { print: NOT_CHECKED } : { pen: lossInPen(costUsd) }),
});

/** `report` нет — отчёт ещё в пути: четыре ошибки уже стоят на месте, без слов и сумм. Период считается назад от времени отчёта. */
export function Habits({ report, days, own }: { report?: WalletReport; days: number; own: boolean }) {
  const { diagnoses = [], thinIceNotMeasured = 0, pricesMissing = 0, stamp } = report ?? {};
  const since = stamp ? Date.parse(stamp.at) - days * 24 * HOUR_MS : 0;
  const recent = diagnoses.filter(({ at }) => Date.parse(at) >= since).reverse();
  const lost = cost(recent);
  const traded = new Set(recent.map(({ digest }) => digest)).size;

  // Самая дорогая ошибка первой, ненайденные в конце.
  const groups = KINDS.map((kind) => {
    const found = recent.filter((diagnosis) => diagnosis.kind === kind);
    const usd = found.length > 0 ? cost(found) : undefined;
    return { kind, found, usd, rank: found.length > 0 ? usd ?? 0 : -1 };
  }).sort((a, b) => b.rank - a.rank);

  const who = own ? 'you' : 'it';
  const detail = (kind: Diagnosis['kind'], found: number) => {
    if (!report) return '\u00a0';
    const unmeasured = kind === 'thin_ice' && thinIceNotMeasured > 0
      && `Not measured for ${count(thinIceNotMeasured, 'trade')} outside Cetus pools in the last ${HISTORY_DAYS} days.`;
    if (found > 0) return [`${count(found, 'trade')}.`, WHY[kind](who), NEXT_TIME[kind](who), unmeasured].filter(Boolean).join(' ');
    return unmeasured || (pricesMissing > 0 ? 'Not fully checked.' : 'None found.');
  };

  const title = `${own ? 'Your' : 'Its'} last ${days} days`;
  const partly = pricesMissing > 0
    && `In the last ${HISTORY_DAYS} days, ${count(pricesMissing, 'trade')} ${pricesMissing === 1 ? 'was' : 'were'} only partly checked: price data was missing.`;
  const say = recent.length === 0 ? (partly ? 'not fully checked' : 'no mistakes found')
    : lost === null ? 'cost not checked'
      : lost === 0 ? 'mistakes cost nothing' : `${usdSmall(lost)} lost to mistakes`;
  const reason = recent.length === 0
    ? [partly || `In the analysed trades of the last ${days} days.`, partly && 'There may be mistakes we did not see.']
    : [
      `${count(recent.length, 'mistake')} in ${count(traded, 'trade')}.`,
      recent.length > traded && 'A trade with more than one mistake counts once, by the costliest.',
      recent.some(({ estimate }) => estimate) && 'Some of the cost is an estimate.',
      recent.some(({ costUsd }) => costUsd === null) && 'The cost of tilt is not counted: it depends on later sales.',
      partly, partly && 'The real total may be higher.',
    ];

  return (
    <section aria-label="Mistakes" aria-busy={!report || undefined}>
      {report ? <Verdict title={title} say={say} reason={reason.filter(Boolean).join(' ')} />
        : <Verdict title={title} say="reading the trades" busy reason={`${own ? 'Your' : 'Its'} trades of the last ${HISTORY_DAYS} days, up to ${HISTORY_MAX_TRANSACTIONS} transactions.`} />}
      <ul className="mistakes">
        {groups.map(({ kind, found, usd }) => (
          <li key={kind}>
            <Writing answer={report ? `mistake ${report.address} ${kind} ${usd}` : null} whenSeen budgetMs={800}>
              <Mistake kind={kind} detail={detail(kind, found.length)} costUsd={usd} waiting={!report} />
            </Writing>
            {report && found.length > 0 && <Log about={`${report.address} ${kind}`} rows={found.map(row)} head={['When', 'Trade', 'Lost']} />}
          </li>
        ))}
      </ul>
      <p className="fine">{stamp ? <StampLabel stamp={stamp} /> : '\u00a0'}</p>
    </section>
  );
}
