'use client';
import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';
import { emsOf } from './hand.ts';
import { Over, Pen, Struck, Tick } from './marks.tsx';
import { crossAt, cx, type Ice, iceState, inPen, usd } from './pen.ts';
import { Writing } from './writing.tsx';

export const NOT_CHECKED = 'Not checked';

/** back missing: still loading; null: could not be calculated. note: there is nothing to calculate, and why. */
export interface Scenario<Id extends string | number = string> { id: Id; label: string; back?: number | string | null; note?: string }
export function ScenarioList<Id extends string | number>({ items, value, onChange, label = 'What if' }: {
  items: Scenario<Id>[]; value?: Id | null; onChange: (id: Id) => void; label?: string;
}) {
  return (
    <div className="ti-scenarios" role="group" aria-label={label}>
      {items.map(({ id, label: name, back, note }) => (back == null ? (
        <div key={id} className="ti-scenario print-row">
          <span>{name}</span>
          {back === null || note ? <span className="ti-scenario-none print-base">{note ?? NOT_CHECKED}</span> : <Pen size="value" ink={false}>{'\u00a0'}</Pen>}
        </div>
      ) : (
        <button key={id} type="button" className="ti-scenario print-row" aria-pressed={id === value} onClick={() => onChange(id)}>
          <span>{name}</span>
          <Pen size="value" once>{inPen(back)}</Pen>
          {id === value && <Over how="ring" />}
        </button>
      )))}
    </div>
  );
}

export interface EventItem { id: string; label: string; at?: string }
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
 * says: the tracker's or project's words. truth: what we found. plain: our own count or an address, nothing
 * to strike out. none: why it was not checked, when there is no truth.
 */
export interface FactRow {
  id: string; name: string; who?: string; says: ReactNode; plain?: boolean; small?: boolean;
  state?: Ice; truth?: string; none?: ReactNode; detail?: ReactNode; waiting?: boolean;
}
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
            {/* The inner block is the one that shrinks: the outer one has padding. */}
            {shown && detail && <div className="ti-fact-more"><div>{detail}</div></div>}
          </div>
        );
      })}
    </section>
  );
}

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
  pen?: number | string;
  unit?: string;
  state?: 'old' | 'now' | 'next';
  print?: string;
  before?: string;
  small?: string;
  mark?: Ice | 'ring';
  ok?: boolean;
  action?: ReactNode;
  stood?: boolean;
}

/** The words go before the tick: after it, at the right edge, they would widen the page. */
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
      <span className="ti-log-sum" data-ink={stood ? undefined : 'word'}>
        {inPen(pen)}{(state === 'now' || state === 'old') && <Over how={state === 'now' ? 'ring' : 'old'} />}
      </span>
      {caption}
    </Pen>
  );
}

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
 * id: the coin's address, because symbols repeat. No paperUsd or handUsd means "Not checked", not
 * $0. coins: those that share one reason. waiting: not checked yet, the row is empty where the numbers will be.
 * room: the longest reason that can come, its space is kept.
 */
export interface Holding {
  id: string; token: string; address?: ReactNode; paperUsd?: number; handUsd?: number; why?: string; href?: string; coins?: Holding[];
  waiting?: boolean; room?: string;
}
const coinName = ({ token, address, href }: Holding) => (
  <>{href ? <Link href={href} prefetch={false}>{token}</Link> : <span>{token}</span>}{address && <> {address}</>}</>
);
/** With the tick behind it. */
const widthOf = (amount: string, holds: boolean) => ({ '--n': (emsOf(amount) + (holds ? 0.9 : 0.05)).toFixed(2) }) as CSSProperties;
/** Unchecked coins are left out of the total. afterMs: see `Writing`. */
export function HoldingsTable({ rows, total = false, afterMs }: { rows: Holding[]; total?: boolean; afterMs?: number }) {
  const why = rows.some((row) => row.why || row.room);
  const checked = rows.flatMap(({ paperUsd, handUsd }) => (paperUsd === undefined || handUsd === undefined ? [] : [{ paperUsd, handUsd }]));
  const sum = (key: 'paperUsd' | 'handUsd') => checked.reduce((all, row) => all + row[key], 0);
  return (
    <div className="ti-holdings-box" aria-busy={rows.some((row) => row.waiting) || undefined}>
      <table className={cx('ti-holdings print-text', why && 'ti-holdings-why')}>
        <thead>
          <tr>{['Coin', 'On paper', 'In hand', ...(why ? ['Why'] : [])].map((name) => <th key={name} scope="col">{name}</th>)}</tr>
        </thead>
        {/* Rows without a name are the empty lines of the form. */}
        <tbody aria-hidden={rows.every(({ token }) => !token.trim()) || undefined}>
          {rows.map((row) => {
            const { id, token, paperUsd, handUsd, why: reason, coins, waiting, room } = row;
            const none = waiting ? '\u00a0' : NOT_CHECKED;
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
              <Writing key={id} as="tr" answer={waiting ? null : `holding ${id} ${paperUsd?.toFixed()} ${handUsd?.toFixed()}`} inTurn budgetMs={400} afterMs={afterMs}>
                <th scope="row">{coinName(row)}</th>
                <td>
                  {paperUsd === undefined ? none : ice === undefined || ice === 'holds' ? usd(paperUsd) : <Struck state={ice} amountUsd={paperUsd} small />}
                </td>
                {handUsd === undefined ? <td>{none}</td>
                  : <Pen as="td" size="value" style={widthOf(inPen(handUsd), ice === 'holds')}>{inPen(handUsd)}{ice === 'holds' && <Tick />}</Pen>}
                {why && <td data-room={room}>{room === undefined ? reason : <span>{reason}</span>}</td>}
              </Writing>
            );
          })}
        </tbody>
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
