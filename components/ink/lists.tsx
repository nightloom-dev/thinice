'use client';
// Списки и таблицы: исходы, события, факты, журнал, монеты кошелька. Печать — что говорят, перо — что посчитали мы (ADR-0031).
// Нет данных — «Not checked»; пустое место бывает, только пока ответ в пути или события ещё не было.
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Over, Pen, Struck, Tick } from './marks.tsx';
import { crossAt, cx, type Ice, iceState, inPen, STROKE, usd } from './pen.ts';
import { Writing } from './writing.tsx';

export const NOT_CHECKED = 'Not checked';

/** `back`: число — деньги; нет — ещё считаем, строка пустая; `null` — посчитать не удалось. Без суммы строка не нажимается. */
export interface Scenario<Id extends string | number = string> { id: Id; label: string; back?: number | string | null }
/** Внутри `Writing` перо рисует только кольцо на выбранной строке: суммы в списке от выбора не меняются. */
export function ScenarioList<Id extends string | number>({ items, value, onChange, label = 'What if' }: {
  items: Scenario<Id>[]; value?: Id | null; onChange: (id: Id) => void; label?: string;
}) {
  return (
    <div className="ti-scenarios" role="group" aria-label={label}>
      {items.map(({ id, label: name, back }) => (back == null ? (
        <div key={id} className="ti-scenario print-row">
          <span>{name}</span>
          {back === null ? <span className="ti-scenario-none print-base">{NOT_CHECKED}</span> : <Pen size="value" ink={false}>{'\u00a0'}</Pen>}
        </div>
      ) : (
        <button key={id} type="button" className="ti-scenario print-row" aria-pressed={id === value} onClick={() => onChange(id)}>
          <span>{name}</span>
          <Pen size="value" ink={false}>{inPen(back)}</Pen>
          {id === value && <Over d={STROKE.ring} ring />}
        </button>
      )))}
    </div>
  );
}

/** `at` — когда это случится; видно, пока событие отмечено. */
export interface EventItem { id: string; label: string; at?: string }
/** Свой сценарий: что случится до продажи. `onDone` возвращает к готовым исходам. */
export function EventList({ items, value, onChange, onDone, title = 'Before you sell' }: {
  items: EventItem[]; value: string[]; onChange: (ids: string[]) => void; onDone?: () => void; title?: string;
}) {
  return (
    <div className="ti-events" role="group" aria-label={title}>
      <div className="ti-events-head">
        <span className="print-row">{title}</span>
        {onDone && <button type="button" className="ti-text print-base" onClick={onDone}>Done</button>}
      </div>
      {items.map(({ id, label, at }) => {
        const on = value.includes(id);
        return (
          <button
            key={id} type="button" role="checkbox" aria-checked={on} className="ti-event print-text"
            onClick={() => onChange(on ? value.filter((other) => other !== id) : [...value, id])}
          >
            <span className="ti-box">{on && <Tick />}</span>
            <span>{label}</span>
            {on && at && <span className="ti-event-at print-base">{at}</span>}
          </button>
        );
      })}
    </div>
  );
}

/**
 * `says` — слова трекера или проекта, `truth` — что нашли мы, `detail` — доказательства внутри строки, `waiting` — ждём только эту.
 * `plain` — слева наш счёт, адрес или чужих слов нет: зачёркивать нечего. `small` — слева адрес или счёт: они не крупнее ответа.
 * `none` — печать справа, когда `truth` нет: почему не проверено.
 * `who` — чьи это слова или при каком условии: мелко над ними, черта их не задевает.
 */
export interface FactRow {
  id: string; name: string; who?: string; says: ReactNode; plain?: boolean; small?: boolean;
  state?: Ice; truth?: string; none?: ReactNode; detail?: ReactNode; waiting?: boolean;
}
/**
 * `waiting` — проверки ещё идут: правая колонка пустая, но место под ответ и «we checked» занято — страница не прыгает.
 * `about` — о чём факты (монета): поправку к каждой перо пишет один раз, когда строка попала на экран.
 */
export function FactList({ rows, open, onOpen, waiting = false, about = '', label = 'What we checked' }: {
  rows: FactRow[]; open?: string | null; onOpen: (id: string | null) => void; waiting?: boolean; about?: string; label?: string;
}) {
  return (
    <section className="ti-facts" aria-label={label} aria-busy={waiting || rows.some((row) => row.waiting)}>
      <h2 className="ti-facts-head print-row">Facts<Pen>{rows.some((row) => row.truth !== undefined) ? 'we checked' : '\u00a0'}</Pen></h2>
      {rows.map(({ id, name, who, says: said, plain, small, state = 'cracks', truth, none = NOT_CHECKED, detail, waiting: asked = waiting }) => {
        const shown = open === id;
        const cells = (
          <>
            <span className="print-row">{name}</span>
            <span className={small ? 'print-base' : 'print-says'}>
              {who && <span className="ti-fact-who print-base">{who} </span>}
              {truth === undefined || plain ? said : <Struck state={state} small={small}>{said}</Struck>}
            </span>
            {truth === undefined
              ? <span className="ti-fact-none print-row">{asked ? '\u00a0' : none}</span>
              : <Pen size="total">{state === 'holds' && <Tick />}{truth}</Pen>}
          </>
        );
        return (
          <div key={id} className="ti-fact">
            {/* Жеста в ключе нет: он меняется, пока человек тянет сумму, а слова те же. */}
            <Writing answer={truth === undefined ? null : `fact ${about} ${id} ${truth}`} whenSeen budgetMs={600}>
              {detail ? (
                <button type="button" className="ti-fact-row" aria-expanded={shown} onClick={() => onOpen(shown ? null : id)}>
                  {cells}
                  <svg className="ti-down" width="22" height="12" viewBox="0 0 22 12" aria-hidden="true">
                    <path d={shown ? 'M1 11 11 1l10 10' : 'M1 1l10 10L21 1'} />
                  </svg>
                </button>
              ) : <div className="ti-fact-row">{cells}</div>}
            </Writing>
            {/* Второй блок сжимается, пока строка раскрывается: у первого — отступы. */}
            {shown && detail && <div className="ti-fact-more"><div>{detail}</div></div>}
          </div>
        );
      })}
    </section>
  );
}

/** Кошельки по размеру доли; первые `sold` уже продали и зачёркнуты крестом. */
export function Dots({ sizes, sold, scale = 1 }: { sizes: number[]; sold: number; scale?: number }) {
  if (sizes.length === 0) return null;
  const largest = Math.max(...sizes) || 1;
  const radii = sizes.map((size) => Math.max(5, 34 * Math.sqrt(size / largest)) * scale);
  const gap = 20 * scale;
  const height = Math.max(...radii) * 2 + 16 * scale;
  const width = radii.reduce((sum, r) => sum + r * 2 + gap, 12 - gap);
  return (
    <svg className="ti-dots" viewBox={`-6 0 ${width} ${height}`} width={width} height={height} role="img" aria-label={`${sold} of ${sizes.length} sold`}>
      {radii.map((r, i) => {
        const x = radii.slice(0, i).reduce((sum, before) => sum + before * 2 + gap, r);
        return (
          <g key={i}>
            <circle className="ti-wallet-linked" cx={x} cy={height / 2} r={r} />
            {i < sold && <path className="ti-stroke" style={{ strokeWidth: Math.max(2.5, 6 * scale) }} d={crossAt(x, height / 2, r * 1.02 + 2 * scale)} />}
          </g>
        );
      })}
    </svg>
  );
}

export interface LogRow {
  id: string;
  when?: ReactNode;
  what: ReactNode;
  href?: string;
  note?: ReactNode;
  /** Сумма пером, число — деньги. Не посчитана — скажи это словами в `print`. */
  pen?: number | string;
  /** Что это за сумма: мелко под ней, только в узком списке — заголовков колонок там нет. */
  unit?: string;
  /** `old` зачёркнута, `now` крупная и в кольце, `next` ещё не случилось. */
  state?: 'old' | 'now' | 'next';
  /** Как прошло, печатью. Есть `pen` — зачёркнуто жестом `mark` или обведено (`ring`), `ok` — чистая сделка, галочка: она стоит и без слов, вслух — «Clean trade». */
  print?: string;
  /** Мелко перед `print`: «was» у зачёркнутой прошлой суммы. Черта его не задевает. */
  before?: string;
  /** Вместо `print` глазами видно это, мелко; вслух читается `print`. */
  small?: string;
  mark?: Ice | 'ring';
  ok?: boolean;
  action?: ReactNode;
  /** Сумма уже стояла на экране: внутри `Writing` перо её не пишет, а только зачёркивает. */
  stood?: boolean;
}

/** Слова — перед галочкой: за ней, у правого края, они расширили бы страницу. */
const clean = <><span className="ti-sr">Clean trade</span><Tick /></>;
function LogValue({ pen, unit, state, print, before, small, mark = 'cracks', ok, stood }: LogRow) {
  const caption = unit && <small>{unit}</small>;
  if (print !== undefined) {
    const said = small ? <span className="print-base"><span aria-hidden="true">{small}</span><span className="ti-sr">{print}</span></span> : print;
    return (
      <td className="ti-log-print">
        <span className="ti-pair">
          {pen === undefined
            ? <>{said}{ok && clean}</>
            : <><span className="ti-nowrap">{before && <span className="print-base">{before} </span>}<Struck state={mark} small>{said}</Struck></span><span className="ti-pen" data-ink="word">{inPen(pen)}</span></>}
        </span>
        {caption}
      </td>
    );
  }
  if (pen === undefined) return ok ? <td className="ti-log-print">{clean}</td> : <td />;
  return (
    <Pen as="td" size={state === 'now' ? 'now' : 'total'} ink={false}>
      {/* Перо пишет только сумму: подпись — печать, и её длина не растягивает время штриха. */}
      <span className="ti-log-sum" data-ink={stood ? undefined : 'word'}>
        {inPen(pen)}{(state === 'now' || state === 'old') && <Over d={state === 'now' ? STROKE.ring : STROKE.old} ring />}
      </span>
      {caption}
    </Pen>
  );
}

/**
 * Что случилось — печатью, сколько это стоит — пером. `alt` — слова пером у третьего заголовка.
 * `about` — чей журнал: у каждого ряда перо пишет один раз, когда он попал на экран. Нет — журнал стоит на месте.
 */
export function Log({ rows, head = ['When', 'What happened', 'Comes back to you'], alt, about }: {
  rows: LogRow[]; head?: [string, string, string]; alt?: string; about?: string;
}) {
  const actions = rows.some((row) => row.action);
  return (
    <div className="ti-log-box">
      <table className="ti-log">
        <thead>
          <tr>
            <th scope="col">{head[0]}</th>
            <th scope="col">{head[1]}</th>
            <th scope="col">{head[2]}{alt && <Pen size="small">{alt}</Pen>}</th>
            {actions && <td />}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const className = row.state && `is-${row.state}`;
            const cells = (
              <>
                <td>{row.when}</td>
                <th scope="row" className="print-event">
                  {row.href ? <Link href={row.href} prefetch={false}>{row.what}</Link> : row.what}
                  {row.note && <small>{row.note}</small>}
                </th>
                <LogValue {...row} />
                {actions && <td className="ti-log-do">{row.action}</td>}
              </>
            );
            return about === undefined ? <tr key={row.id} className={className}>{cells}</tr> : (
              <Writing key={row.id} as="tr" className={className} answer={`log ${about} ${row.id} ${row.print} ${row.pen}`} whenSeen budgetMs={800}>{cells}</Writing>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * `id` — адрес монеты: символы повторяются; `address` пишет его под именем; `why` — по строке на причину. Нет `paperUsd` или `handUsd` — «Not checked», а не $0.
 * `coins` — монеты с одной причиной на всех: строка раскрывается, `token` — её слова, `why` — рядом с ними.
 */
export interface Holding { id: string; token: string; address?: ReactNode; paperUsd?: number; handUsd?: number; why?: string; href?: string; coins?: Holding[] }
const coinName = ({ token, address, href }: Holding) => (
  <>{href ? <Link href={href} prefetch={false}>{token}</Link> : token}{address && <> {address}</>}</>
);
/** `total` — строка итога, если суммы не названы в заголовке. Непроверенные монеты в неё не входят. `waiting` — ответ в пути: суммы пустые. */
export function HoldingsTable({ rows, total = false, waiting = false }: { rows: Holding[]; total?: boolean; waiting?: boolean }) {
  const none = waiting ? '\u00a0' : NOT_CHECKED;
  const why = rows.some((row) => row.why);
  const checked = rows.flatMap(({ paperUsd, handUsd }) => (paperUsd === undefined || handUsd === undefined ? [] : [{ paperUsd, handUsd }]));
  const sum = (key: 'paperUsd' | 'handUsd') => checked.reduce((all, row) => all + row[key], 0);
  // Сдвиг на центы на экране не виден: это тот же ответ.
  const answer = rows.map(({ id, paperUsd, handUsd }) => `${id} ${paperUsd?.toFixed()} ${handUsd?.toFixed()}`).join();
  return (
    <div className="ti-holdings-box" aria-busy={waiting || undefined}>
      <table className={cx('ti-holdings print-text', why && 'ti-holdings-why')}>
        <thead>
          <tr>{['Coin', 'On paper', 'In hand', ...(why ? ['Why'] : [])].map((name) => <th key={name} scope="col">{name}</th>)}</tr>
        </thead>
        <Writing as="tbody" answer={waiting ? null : `holdings ${answer}`} budgetMs={800}>
          {rows.map((row) => {
            const { id, token, paperUsd, handUsd, why: reason, coins } = row;
            if (coins) {
              return (
                <tr key={id}>
                  <td colSpan={why ? 4 : 3} className="ti-holdings-more">
                    <details>
                      <summary><b>{token}.</b> {reason}</summary>
                      <ul>{coins.map((coin) => <li key={coin.id}>{coinName(coin)}</li>)}</ul>
                    </details>
                  </td>
                </tr>
              );
            }
            const ice = paperUsd === undefined || handUsd === undefined ? undefined : iceState(paperUsd, handUsd);
            return (
              <tr key={id}>
                <th scope="row">{coinName(row)}</th>
                <td>
                  {paperUsd === undefined ? none : ice === undefined || ice === 'holds' ? usd(paperUsd) : <Struck state={ice} amountUsd={paperUsd} small />}
                </td>
                {handUsd === undefined ? <td>{none}</td> : <Pen as="td" size="value">{inPen(handUsd)}{ice === 'holds' && <Tick />}</Pen>}
                {why && <td>{reason}</td>}
              </tr>
            );
          })}
        </Writing>
        {total && checked.length > 0 && (
          <tfoot>
            <tr>
              <th scope="row">{checked.length === rows.length ? 'Total' : 'Total checked'}</th>
              <td>{usd(sum('paperUsd'))}</td>
              <Pen as="td" size="total">{inPen(sum('handUsd'))}</Pen>
              {why && <td />}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
