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

/** The words of the pen with their width in em, used by the CSS to shrink the line on a phone. */
function useWidth(text: string) {
  // The first browser render has to match the server's, so for unknown letters the width is an estimate until the fonts load.
  const fonts = useFonts(), words = penText(text);
  const ems = writable([words]) ? wide(words) / 1_000 : fonts ? penWidth(words, 100) / 100 : words.length * 0.38;
  return { '--n': (ems + 0.1).toFixed(2) } as CSSProperties;
}

/** What the pen writes while the answer is awaited. next: for a screen reader, what comes after it. */
export interface Wait { say: string; next?: string; line?: Awaited }
/** gone: the answer has come, and the pen erases the phrase in its place. */
function Waiting({ say, line, gone, quiet }: Wait & { gone: boolean; quiet?: boolean }) {
  // Another phrase is another wait: its line starts anew.
  const [phrase, setPhrase] = useState(say);
  if (!gone && phrase !== say) setPhrase(say);
  return (
    <Pen size="verdict" tilt className="ti-busy" style={useWidth(phrase)} ink={false} quiet={quiet}>
      <Word served={!gone}>{gone ? '' : say}</Word>
      {line && <Line key={phrase} {...line} />}
    </Pen>
  );
}

/** null: not known yet, its line is kept. */
const Said = ({ children }: { children: string | null }) => (
  <Pen size="verdict" tilt className="ti-say" style={useWidth(children ?? '')} ink={children !== null}>{children ?? '\u00a0'}</Pen>
);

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
const kinds = [
  [/[ ,.:]/, 0.31], [/[ijltf]/, 0.42], [/[Isz_-]/, 0.55], [/[\dacegorv]/, 0.65], [/[$SJbdhknpquxy]/, 0.72],
  [/[BCEFLPTYZ]/, 0.83], [/[ADGHKNOQRUVXw]/, 0.95], [/[Mm]/, 1.13],
] as const;
/**
 * The width of the headline's print in em, as if every letter were the widest of its kind. The server and the browser get the
 * same number: a line that is measured later changes its size in front of the reader.
 */
export const printed = (text: string) => [...text].reduce((ems, char) => ems + (kinds.find(([kind]) => kind.test(char))?.[1] ?? 1.3), 0);

/** One line, however long the name in it is: its letters get smaller. The name comes with the answer and moves nothing. */
export const OneLine = ({ text, children = text }: { text: string; children?: ReactNode }) => (
  <span className="one-line" style={{ '--n': printed(text).toFixed(2) } as CSSProperties}>{children}</span>
);

type VerdictProps = {
  reason?: ReactNode;
  /** In percent. null: not known yet, Infinity: no price is high enough. */
  breakEven?: number | null;
  /** The amount is an upper bound. */
  atMost?: boolean;
  long?: boolean;
  as?: 'h1' | 'h2';
  /** The longest reason there can be. Its space is kept, so an answer moves nothing below it. */
  room?: string;
  /** Also with the answer, so that the pen can erase the phrase. */
  wait?: Wait;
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
    say?: undefined;
  }
  /** say null: not known yet. */
  | { title: ReactNode; say: string | null; amount?: undefined; back?: undefined }
);

export function Verdict({ reason, breakEven = 0, long, atMost, as: As = 'h1', room, wait, ...p }: VerdictProps) {
  let answer;
  const { amount, back, say } = p, known = amount !== undefined && back !== undefined, form = say === undefined && !!wait && !known;
  if (say !== undefined) answer = <>{p.title}<br />{wait && <Waiting {...wait} gone={say !== null} />}<Said>{say}</Said></>;
  else {
    const { title, action = 'Buying', token, verb = 'for', state = known ? iceState(amount, back, atMost) : undefined, onAmount, live } = p;
    const holds = state === 'holds';
    const struck = amount === undefined ? <><Blank /><span className="ti-sr">…</span></> : known && state ? <Struck amountUsd={amount} state={state} live={live} /> : <span className="ti-struck">{usdSmall(amount)}</span>;
    const said = known ? inPen(backText(back, atMost)) : '\u00a0';
    // Behind the printed amount the pen gets as small as it takes: from a line of its own it would push the page down.
    const fit = {
      '--size': known ? penSize(amount, back, holds, atMost) : '1.8em', '--used': `${(verbs[verb] + printed(usdSmall(amount ?? 0))).toFixed(2)}em`,
      '--n': (emsOf(said) + (known ? 0.62 * emsOf(' back') + (holds ? 0.66 : 0) : 0) + 0.05).toFixed(2),
    } as CSSProperties;
    const sum = onAmount && amount !== undefined ? <Sum value={amount} onChange={onAmount}>{struck}</Sum> : struck;
    answer = (
      <>
        {title ?? <>{action} {token}</>}{' '}<br />{verb}{' '}
        {wait ? <span className="ti-shown">{sum}{' '}<Waiting {...wait} gone={known} quiet={form && !wait.next} /></span> : sum}{' '}
        {/* Its line is there from the start, however many lines are above it. */}
        <Pen size="verdict" tilt ink={known} className="ti-answer" style={fit}>
          {said}{known && <Back />}{holds && <Tick />}
        </Pen>
      </>
    );
  }
  const even = breakEven === Infinity ? <span className="ti-even">A higher price changes nothing.</span> : evenLine(breakEven, atMost);
  const why = reason && <>{say === undefined && <><b>{known ? lossText(back / amount - 1, atMost) : <Blank like="−50%" />}</b>{' '}</>}{reason}</>;
  return (
    <div className="ti-verdict">
      <As className={cx('print-headline', (long ?? say !== undefined) && 'ti-long')}>{answer}</As>
      {(reason || even) && (
        // Read out loud, a sentence with empty lines makes no sense.
        <div className="print-lead" role={say === null ? 'status' : undefined} aria-hidden={form || undefined}>
          {room ? <div data-room={room}><div>{why}</div></div> : why}
          {even}
        </div>
      )}
      {form && <p className="ti-sr" role="status">{wait.next ?? `${wait.say}…`}</p>}
    </div>
  );
}

/** back missing: not known yet, an empty line in its place. */
export function Amount({ label, amount, back, atMost, state }: { label?: ReactNode; amount: number; back?: number; atMost?: boolean; state?: Ice }) {
  const how = state ?? (back === undefined ? undefined : iceState(amount, back, atMost));
  return (
    <div className="ti-amount">
      {label && <p className="print-text">{label}</p>}
      <p className="ti-amount-line print-amount">{how ? <Struck amountUsd={amount} state={how} /> : <span className="ti-struck">{usdSmall(amount)}</span>}{how === 'holds' && <Tick />}</p>
      <Pen as="p" size="amount">{back === undefined ? <Blank /> : <>{inPen(backText(back, atMost))}<Back /></>}</Pen>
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
