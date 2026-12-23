'use client';
import { type CSSProperties, type ReactNode, useState } from 'react';
import { SLIDER_MAX_USD, SLIDER_MIN_USD } from '../../lib/thresholds.ts';
import { Pen, penWidth, Struck, Tick, useFonts } from './marks.tsx';
import { backText, crossAt, cx, growth, type Ice, iceState, inPen, lossText, penText, STROKE, usdSmall } from './pen.ts';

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

/** `--n` is the width in em, used by the CSS to shrink the line on a phone. */
function Said({ busy, done, children }: { busy?: boolean; done?: number; children: string }) {
  // The first browser render has to match the server's, so the width is an estimate until the fonts load.
  const ems = useFonts() ? penWidth(children, 100) / 100 : children.length * 0.38;
  return (
    <Pen size="verdict" tilt className={cx('ti-say', busy && 'ti-busy')} style={{ '--n': (ems + 0.1).toFixed(2) } as CSSProperties} ink={done === undefined}>
      {done === undefined ? children : <>
        <span data-ink="word">{penText(children)}</span>
        <svg className="ti-mark ti-progress" style={{ clipPath: `inset(-1em ${100 - done * 100}% -1em -1em)` }} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path className="ti-stroke" d={STROKE.holds} />
        </svg>
      </>}
    </Pen>
  );
}

/** null for zero and infinity. atMost: the price has to rise at least this much. */
export function evenLine(by: number, atMost?: boolean) {
  const size = Math.abs(by);
  const shown = size < 1 ? Number(size.toFixed(1)) : atMost ? Math.floor(size) : Math.round(size);
  if (!shown || !Number.isFinite(shown)) return null;
  return (
    <span className="ti-even">
      {by > 0 ? 'To break even, the price has to ' : 'You stay in profit until the price '}
      <span className="ti-nowrap">{by > 0 ? 'rise' : 'falls'} {atMost && 'at least '}<Pen size="value">{growth(shown, atMost)}</Pen></span>
    </span>
  );
}

const penSize = (amount: number, back: number, holds: boolean, atMost?: boolean) =>
  atMost ? (amount >= 10_000 ? '.94em' : '1.18em') : amount >= 10_000 ? (holds ? '.94em' : '1.1em') : holds ? '1.18em' : back >= 1_000 ? '1.4em' : '1.8em';

type VerdictProps = {
  reason?: ReactNode;
  breakEven?: number;
  /** The amount is an upper bound. */
  atMost?: boolean;
  long?: boolean;
  as?: 'h1' | 'h2';
} & (
  | {
    title?: ReactNode; action?: string; token?: string;
    amount: number; back: number;
    state?: Ice;
    onAmount?: (amountUsd: number) => void;
    live?: boolean;
    say?: undefined; busy?: undefined;
  }
  /** busy: still loading, not an answer; done: the share of answers received, 0-1. */
  | { title: ReactNode; say: string; busy?: boolean; done?: number; amount?: undefined }
);

export function Verdict({ reason, breakEven = 0, long, atMost, as: As = 'h1', ...p }: VerdictProps) {
  let answer;
  if (p.say !== undefined) answer = <>{p.title}<br /><Said busy={p.busy} done={p.done}>{p.say}</Said></>;
  else {
    const { title, action = 'Buying', token, amount, back, state = iceState(amount, back, atMost), onAmount, live } = p;
    const holds = state === 'holds';
    const struck = <Struck amountUsd={amount} state={state} live={live} />;
    answer = (
      <>
        {title ?? <>{action} {token}<br />for</>}{' '}
        {onAmount ? <Sum value={amount} onChange={onAmount}>{struck}</Sum> : struck}{' '}
        <Pen size="verdict" tilt className={cx(holds && amount >= 10_000 && 'ti-wide')} style={{ fontSize: penSize(amount, back, holds, atMost) }}>
          {inPen(backText(back, atMost))}<Back />{holds && <Tick />}
        </Pen>
      </>
    );
  }
  const even = evenLine(breakEven, atMost);
  return (
    <div className="ti-verdict">
      <As className={cx('print-headline', (long ?? p.say !== undefined) && 'ti-long')}>{answer}</As>
      {(reason || even) && (
        <div className="print-lead" role={p.busy ? 'status' : undefined}>
          {reason && p.amount !== undefined && <><b>{lossText(p.back / p.amount - 1, atMost)}</b>{' '}</>}
          {reason}
          {even}
        </div>
      )}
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
