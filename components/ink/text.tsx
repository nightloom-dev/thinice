'use client';
import { type CSSProperties, type ReactNode, useState } from 'react';
import { SLIDER_MAX_USD, SLIDER_MIN_USD } from '../../lib/thresholds.ts';
import { emsOf, wide, writable } from './hand.ts';
import { Pen, penWidth, Struck, Tick, useFonts, Word } from './marks.tsx';
import { backText, crossAt, cx, growth, type Ice, iceState, inPen, lossText, penText, usdSmall } from './pen.ts';
import { type Awaited, Blank, Line } from './wait.tsx';

/** The space is inside: otherwise screen readers and copied text get "$707back". */
export const Back = () => <span className="ti-back"> back</span>;

/** NaN if unclear. lib/resolve.ts has a similar parser, but it is server code and can't be imported here. */
export function parseUsd(typed: string): number {
  const [, digits, k] = /^\$?([\d.]+)(k?)\$?$/i.exec(typed.replace(/[,\s]/g, '')) ?? [];
  return Number(digits) * (k ? 1_000 : 1);
}
function readUsd(typed: string): number | null {
  const amount = Math.round(parseUsd(typed));
  return amount > 0 ? Math.min(SLIDER_MAX_USD, Math.max(SLIDER_MIN_USD, amount)) : null;
}

export function Sum({ value, onChange, children, label = 'Amount', readOnly }: {
  value: number; onChange: (amountUsd: number) => void; children?: ReactNode; label?: string; readOnly?: boolean;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const [refocus, setRefocus] = useState(false);
  const shown = usdSmall(value);
  const finish = (save: boolean, byKey: boolean) => {
    setTyped(null);
    setRefocus(byKey);
    const amount = save && typed !== null && typed !== shown ? readUsd(typed) : null;
    if (amount !== null && amount !== value) onChange(amount);
  };
  if (typed === null) {
    return (
      <button type="button" className="sum" autoFocus={refocus} aria-label={`${label}, ${shown}. Change`}
        aria-disabled={readOnly} onClick={() => { if (!readOnly) setTyped(shown); }}>{children ?? shown}</button>
    );
  }
  return (
    <input className="sum-in" autoFocus inputMode="numeric" aria-label={label} value={typed} size={Math.max(4, typed.length)}
      onFocus={(event) => event.target.select()} onChange={(event) => setTyped(event.target.value)} onBlur={() => finish(true, false)}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== 'Escape') return;
        event.preventDefault();   // otherwise the same Enter presses the button that gets the focus back
        finish(event.key === 'Enter', true);
      }} />
  );
}

/** What the pen writes while the answer is awaited. next: the same for a screen reader, with what comes after it. */
export interface Wait { say: string; next?: string; line?: Awaited }

/**
 * `--n` is the width in em, used by the CSS to shrink the line on a phone. gone: the answer has come, and the pen erases the
 * phrase in its place.
 */
function Said({ busy, gone, line, slot, children }: { busy?: boolean; gone?: boolean; line?: Awaited; slot?: boolean; children: string }) {
  // The first browser render has to match the server's, so for unknown letters the width is an estimate until the fonts load.
  const fonts = useFonts(), words = penText(children);
  const ems = writable([words]) ? wide(words) / 1_000 : fonts ? penWidth(words, 100) / 100 : words.length * 0.38;
  const style = { '--n': (ems + 0.1).toFixed(2) } as CSSProperties;
  if (!busy) return <Pen size="verdict" tilt className="ti-say" style={style}>{children}</Pen>;
  return (
    <Pen size="verdict" tilt className={cx('ti-say ti-busy', slot && 'ti-slot')} style={style} ink={false}>
      <Word served={!gone}>{gone ? '' : children}</Word>
      {line && <Line {...line} />}
    </Pen>
  );
}

/** Returns null for zero and infinity. by null: not known yet. atMost: the price has to rise at least this much. */
export function evenLine(by: number | null, atMost?: boolean) {
  const size = Math.abs(by ?? 1);
  const shown = size < 1 ? Number(size.toFixed(1)) : atMost ? Math.floor(size) : Math.round(size);
  if (!shown || !Number.isFinite(shown)) return null;
  const up = by === null || by > 0;
  return (
    <span className="ti-even">
      {up ? 'To break even, the price has to ' : 'You stay in profit until the price '}
      <span className="ti-nowrap">{up ? 'rise' : 'falls'} {atMost && 'at least '}{by === null ? <Blank pen /> : <Pen size="value">{growth(shown, atMost)}</Pen>}</span>
    </span>
  );
}

const penSize = (amount: number, back: number, holds: boolean, atMost?: boolean) =>
  atMost ? (amount >= 10_000 ? '.94em' : '1.18em') : amount >= 10_000 ? (holds ? '.94em' : '1.1em') : holds ? '1.18em' : back >= 1_000 ? '1.4em' : '1.8em';

/** The words before a printed amount, and their width in em with the spaces around them. */
const verbs = { for: 2.16, worth: 3.78, shows: 3.83 };
/** The width of a printed amount in em, as if every digit were the widest one. */
const printed = (amount: number) => [...usdSmall(amount)].reduce((ems, char) => ems + (char === '$' ? 0.69 : /\d/.test(char) ? 0.65 : 0.31), 0);

type VerdictProps = {
  reason?: ReactNode;
  /** null: not known yet. */
  breakEven?: number | null;
  /** The amount is an upper bound. */
  atMost?: boolean;
  long?: boolean;
  as?: 'h1' | 'h2';
  /** The longest that the text under the headline can get. Its space is kept, so an answer moves nothing below it. */
  room?: string;
} & (
  | {
    title?: ReactNode; action?: string; token?: string;
    /** On the line of the amount, "for" by default. */
    verb?: keyof typeof verbs;
    /** Missing: not known yet, the same page with empty lines. */
    amount?: number; back?: number;
    state?: Ice;
    onAmount?: (amountUsd: number) => void;
    live?: boolean;
    /** Also with the answer, so that the pen can erase the phrase. */
    wait?: Wait;
    say?: undefined; busy?: undefined; line?: undefined;
  }
  /** busy: still loading, not an answer. */
  | { title: ReactNode; say: string; busy?: boolean; line?: Awaited; amount?: undefined; back?: undefined; wait?: undefined }
);

export function Verdict({ reason, breakEven = 0, long, atMost, as: As = 'h1', room, ...p }: VerdictProps) {
  let answer;
  const { amount, back, wait } = p, known = amount !== undefined && back !== undefined;
  if (p.say !== undefined) answer = <>{p.title}<br /><Said busy={p.busy} line={p.line}>{p.say}</Said></>;
  else {
    const { title, action = 'Buying', token, verb = 'for', state = known ? iceState(amount, back, atMost) : undefined, onAmount, live } = p;
    const holds = state === 'holds';
    const struck = amount === undefined ? <><Blank /><span className="ti-sr">…</span></> : known && state ? <Struck amountUsd={amount} state={state} live={live} /> : <span className="ti-struck">{usdSmall(amount)}</span>;
    const said = known ? inPen(backText(back, atMost)) : '\u00a0';
    // Behind the printed amount the pen gets as small as it takes: from a line of its own it would push the page down.
    const fit = {
      '--size': known ? penSize(amount, back, holds, atMost) : '1.8em', '--used': `${(verbs[verb] + printed(amount ?? 0)).toFixed(2)}em`,
      '--n': (emsOf(said) + (known ? 0.62 * emsOf(' back') + (holds ? 0.66 : 0) : 0) + 0.05).toFixed(2),
    } as CSSProperties;
    const sum = onAmount && amount !== undefined ? <Sum value={amount} onChange={onAmount}>{struck}</Sum> : struck;
    answer = (
      <>
        {title ?? <>{action} {token}</>}{' '}<br />{verb}{' '}
        {wait ? <span className="ti-shown">{sum}{' '}<Said busy slot gone={known} line={wait.line}>{wait.say}</Said></span> : sum}{' '}
        {/* Its line is there from the start, however many lines are above it. */}
        <Pen size="verdict" tilt ink={known} className="ti-answer" style={fit}>
          {said}{known && <Back />}{holds && <Tick />}
        </Pen>
      </>
    );
  }
  const even = evenLine(breakEven, atMost), waits = !!p.busy || (!!wait && !known);
  const words = (
    <>
      {reason && p.say === undefined && <><b>{known ? lossText(back / amount - 1, atMost) : <Blank like="−50%" />}</b>{' '}</>}
      {reason}
      {even}
    </>
  );
  return (
    <div className="ti-verdict">
      <As className={cx('print-headline', (long ?? p.say !== undefined) && 'ti-long')}>{answer}</As>
      {(reason || even) && (
        // Read out loud, a sentence with empty lines makes no sense.
        <div className="print-lead" data-room={room} role={p.busy ? 'status' : undefined} aria-hidden={(waits && !p.busy) || undefined}>{room ? <div>{words}</div> : words}</div>
      )}
      {waits && !p.busy && <p className="ti-sr" role="status">{wait!.next ?? `${wait!.say}…`}</p>}
    </div>
  );
}

export function Amount({ label, amount, back, atMost, state = iceState(amount, back, atMost) }: { label?: ReactNode; amount: number; back: number; atMost?: boolean; state?: Ice }) {
  return (
    <div className="ti-amount">
      {label && <p className="print-text">{label}</p>}
      <p className="ti-amount-line print-amount"><Struck amountUsd={amount} state={state} />{state === 'holds' && <Tick />}</p>
      <Pen as="p" size="amount">{inPen(backText(back, atMost))}<Back /></Pen>
    </div>
  );
}

const mostDots = 12;
function Dots({ shares, sold }: { shares: number[]; sold: number }) {
  const [largest, smallest, gap] = [14, 2, 8];
  const radii = shares.map((share) => Math.max(smallest, largest * Math.sqrt(share / Math.max(...shares))));
  const height = 2 * largest + 7;
  const left = (i: number) => radii.slice(0, i).reduce((x, r) => x + 2 * r + gap, 0);
  const width = left(radii.length) - gap;
  return (
    <svg className="ti-dots" viewBox={`-6 0 ${width + 12} ${height}`} width={width + 12} height={height} role="img" aria-label={`${sold} of ${shares.length} sold`}>
      {radii.map((r, i) => (
        <g key={i}>
          <circle className="ti-wallet-linked" cx={left(i) + r} cy={height / 2} r={r} />
          {i < sold && <path className="ti-stroke" style={{ strokeWidth: 2.5 }} d={crossAt(left(i) + r, height / 2, r + 1)} pathLength={1} data-ink="strike" />}
        </g>
      ))}
    </svg>
  );
}

type NoticeProps = {
  title: ReactNode; children?: ReactNode; actions?: ReactNode; label?: string;
  wallets?: number[]; sold?: number;
} & (
  | { amount: number; back: number }
  | { amount?: undefined; back?: undefined }
);
export function Notice({ title, children, actions, label = 'News', wallets = [], sold = 0, ...sum }: NoticeProps) {
  return (
    <aside className="ti-notice" aria-label={label}>
      {wallets.length > 0 && wallets.length <= mostDots && <Dots shares={wallets} sold={sold} />}
      <p className="print-row">
        <b>{title}</b>{' '}
        {sum.amount !== undefined && (
          <><span className="ti-nowrap"><Struck state="cracks" small amountUsd={sum.amount} /> <Pen size="value">{inPen(sum.back)}<Back /></Pen></span>{' '}</>
        )}
        {children}
      </p>
      {actions && <div className="ti-row">{actions}</div>}
    </aside>
  );
}
