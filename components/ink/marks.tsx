'use client';
import Link from 'next/link';
import { Children, cloneElement, type CSSProperties, isValidElement, memo, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { type Drawn, type Gesture, gesture, hand } from './hand.ts';
import { cx, type Ice, iceState, penText, usdSmall } from './pen.ts';

/** The same on the server and in the browser, and it stays while the amount changes. */
export const useAttempt = (attempt?: number) => {
  const id = useId();
  return attempt ?? [...id].reduce((sum, char) => (sum * 31 + char.codePointAt(0)!) % 9_973, 7);
};
type Vars = CSSProperties & Record<`--${string}`, string | number>;
export const Pieces = ({ of }: { of: ReturnType<typeof gesture>['strokes'] }) => of.map(({ d, at, press }) => <path key={at} d={d} style={{ '--at': at, '--press': press } as Vars} />);
/**
 * Hidden from screen readers: the new number is always in the text next to it. attempt: which of the ways to draw it,
 * so that rows in a list differ for sure.
 */
export const Over = memo(function Over({ how, width, live, attempt }: { how: Gesture; width?: string; live?: boolean; attempt?: number }) {
  const { box, strokes, pace } = gesture(how, useAttempt(attempt)), ring = how === 'ring' || how === 'around' || how === 'old';
  return (
    <svg className={cx('ti-mark', (how === 'ring' || how === 'old') && 'ti-mark-ring')} data-ink={ring ? 'ring' : 'strike'} data-ink-live={live ? how : undefined} data-how={how}
      viewBox={box} preserveAspectRatio="none" aria-hidden="true" style={{ '--pace': pace, ...(width && { '--wide': width }) } as Vars}><Pieces of={strokes} /></svg>
  );
});
export function Tick() {
  const { box, strokes, pace } = gesture('tick', useAttempt());
  return <svg className="ti-tick" data-ink="strike" viewBox={box} aria-hidden="true" style={{ '--pace': pace } as Vars}><Pieces of={strokes} /></svg>;
}

export function useSize<T extends Element>(first: number) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState<number>();
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(Math.round(el.clientWidth) || first);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [first]);
  return [ref, width ?? first, width === undefined && 'unsized'] as const;
}

let paper: CanvasRenderingContext2D | null = null;
/** Line widths are estimates until the fonts have loaded. */
export function useFonts() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let on = true;
    paper ??= document.createElement('canvas').getContext('2d');
    void Promise.allSettled([document.fonts?.load('36px "Nanum Pen Script"'), document.fonts?.load('700 16px Besley')]).then(() => on && setReady(true));
    return () => { on = false; };
  }, []);
  return ready;
}

/** The first render estimates by letter count, as the server does: hydration would not notice a different value. */
function widthOf(text: string, font: string, letter: number) {
  if (paper) paper.font = font;
  return Math.max(...text.split('\n').map((line) => paper?.measureText(line).width ?? line.length * letter));
}
export const penWidth = (text: string, size: number) => widthOf(penText(text), `${size}px "Nanum Pen Script"`, size * 0.38);
export const printWidth = (text: string, bold = false) => widthOf(text, `${bold ? 700 : 400} 16px Besley, Georgia, serif`, 8.6);
export const heavyWidth = (text: string, size: number) => widthOf(text, `800 ${size}px Besley, Georgia, serif`, size * 0.6);

const stringsOf = (c: ReactNode): string[] => (typeof c === 'string' ? [c] : Array.isArray(c) ? c.flatMap(stringsOf)
  : isValidElement<{ children?: ReactNode }>(c) ? stringsOf(c.props.children) : []);
/** The same as `strokes` in follow.ts. */
const Hand = ({ letters, id }: { letters: Drawn[]; id: string }) => (
  <i className="ti-hand" aria-hidden="true">
    <svg viewBox="0 -1000 1000 1000">
      {[...new Map(letters.map(({ name, shape }) => [name, shape]))].map(([name, shape]) => <clipPath key={name} id={id + name}><path d={shape} /></clipPath>)}
      {letters.flatMap(({ name, x, y, strokes }) => strokes.map((line) => (
        <path key={line.at} d={line.d} pathLength={1} clipPath={`url(#${id}${name})`} transform={`translate(${x} ${y})`} style={{ '--at': line.at, '--for': line.for, '--full': line.full } as Vars} />
      )))}
    </svg>
  </i>
);
/** The strokes in the HTML itself: the first screen is written before any script runs. */
function withHand(children: ReactNode, id: string, upright: boolean) {
  const { words, pace } = hand(stringsOf(children), { upright });
  let i = 0;
  const put = (c: ReactNode): ReactNode => {
    if (typeof c === 'string') return <><Hand letters={words[i]!} id={`${id}${i++}-`} />{c}</>;
    if (Array.isArray(c)) return Children.map(c, put);
    return isValidElement<{ children?: ReactNode }>(c) && c.props.children ? cloneElement(c, undefined, put(c.props.children)) : c;
  };
  return { put: put(children), pace };
}

export type PenSize = 'verdict' | 'amount' | 'total' | 'value' | 'note' | 'small' | 'now';
/**
 * served: for the first screen, the text inside must be known letters. "upright": the upright of "$" is written last.
 * once: see `data-ink-once` in writing.tsx. quiet: hidden from a screen reader, which gets the same words elsewhere.
 */
export function Pen({ as: As = 'span', size = 'note', tilt, ink = true, once, served, quiet, className, style, children }: {
  as?: 'span' | 'p' | 'b' | 'em' | 'td' | 'div'; size?: PenSize; tilt?: boolean; ink?: boolean; once?: boolean; served?: true | 'upright'; quiet?: boolean; className?: string; style?: CSSProperties; children: ReactNode;
}) {
  const id = useId();
  const text = (c: ReactNode): ReactNode => (typeof c === 'string' ? penText(c) : Array.isArray(c) ? c.map(text) : c);
  const drawn = served && withHand(children, id, served === 'upright');
  return (
    <As className={cx('ti-pen', `pen-${size}`, tilt && 'ti-pen-tilt', className)} data-ink={ink ? 'word' : undefined} data-ink-once={once ? '' : undefined} data-hand={drawn ? 'set' : undefined}
      aria-hidden={quiet || undefined} style={drawn ? { ...style, '--pace': drawn.pace } as CSSProperties : style}>{drawn ? drawn.put : text(children)}</As>
  );
}

/** The word alone, for a pen line that has something else in it. */
export function Word({ served, children }: { served?: boolean; children: string }) {
  const id = useId(), drawn = served && withHand(children, id, false);
  return <span data-ink="word" data-hand={drawn ? 'set' : undefined} style={drawn ? { '--pace': drawn.pace } as CSSProperties : undefined}>{drawn ? drawn.put : penText(children)}</span>;
}

// No data is not "holds": without both amounts the gesture has to be named.
type StruckBy =
  | { amountUsd: number; backUsd: number; blocked?: boolean; state?: undefined }
  | { state: Ice | 'ring' | 'around' | 'old'; amountUsd?: number; backUsd?: undefined; blocked?: undefined };
/**
 * live: at most one per `Writing`, it redraws even while dragged. narrow: for words up to four characters,
 * otherwise the scribble would cover the word.
 */
export function Struck({ amountUsd, backUsd, state, blocked, small, narrow, live, attempt, children }: StruckBy & { small?: boolean; narrow?: boolean; live?: boolean; attempt?: number; children?: ReactNode }) {
  const how = state ?? iceState(amountUsd, backUsd, blocked);
  const through = how === 'through';
  return (
    <span className="ti-struck">
      {children ?? (amountUsd === undefined ? null : usdSmall(amountUsd))}
      <Over how={through && (small || narrow) ? 'throughSmall' : how} width={small ? (through ? '1.5px' : '2px') : undefined} live={live} attempt={attempt} />
    </span>
  );
}

export function Wordmark({ href, size, served, className }: { href?: string; size?: number; served?: true; className?: string }) {
  const drawn = withHand('thin', useId(), false);
  const thin = served ? { 'data-hand': 'set', style: { '--pace': drawn.pace } as CSSProperties, children: drawn.put } : { children: 'thin' };
  const inner = <><span className="ti-pen" data-ink="word" aria-hidden="true" {...thin} /><span aria-hidden="true">ICE</span></>;
  const same = { className: cx('ti-wordmark', className), 'aria-label': 'THINICE', style: size ? { fontSize: size } : undefined };
  return href ? <Link href={href} {...same}>{inner}</Link> : <span role="img" {...same}>{inner}</span>;
}
