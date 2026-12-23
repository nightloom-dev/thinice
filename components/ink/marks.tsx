'use client';
import Link from 'next/link';
import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cx, type Ice, iceState, penText, STROKE, usdSmall } from './pen.ts';

/** Hidden from screen readers: the new number is always in the text next to it. */
export const Over = ({ d, ring, width, live }: { d: string; ring?: boolean; width?: string; live?: string }) => (
  <svg className="ti-mark" data-ink={ring ? 'ring' : 'strike'} data-ink-live={live} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
    <path className={cx('ti-stroke', ring && 'ti-stroke-ring')} d={d} style={width ? { strokeWidth: width } : undefined} />
  </svg>
);
export const Tick = () => (
  <svg className="ti-tick" data-ink="strike" viewBox="0 0 80 92" aria-hidden="true"><path className="ti-stroke" d={STROKE.tick} /></svg>
);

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

/**
 * The drawing is stretched: the browser measures dashes in screen pixels but the outline in its own units,
 * and `pathLength` converts between them.
 */
function Around() {
  const wide = 735;
  const [ref, width] = useSize<SVGSVGElement>(wide);
  return (
    <svg ref={ref} className="ti-mark" viewBox={`0 0 ${wide} 100`} preserveAspectRatio="none" aria-hidden="true">
      <path className="ti-stroke" d={STROKE.around} pathLength={wide / width} data-ink="ring" />
    </svg>
  );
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

export type PenSize = 'verdict' | 'amount' | 'total' | 'value' | 'note' | 'small' | 'now';
export function Pen({ as: As = 'span', size = 'note', tilt, ink = true, className, style, children }: {
  as?: 'span' | 'p' | 'b' | 'em' | 'td' | 'div'; size?: PenSize; tilt?: boolean; ink?: boolean; className?: string; style?: CSSProperties; children: ReactNode;
}) {
  const text = (c: ReactNode): ReactNode => (typeof c === 'string' ? penText(c) : Array.isArray(c) ? c.map(text) : c);
  return <As className={cx('ti-pen', `pen-${size}`, tilt && 'ti-pen-tilt', className)} data-ink={ink ? 'word' : undefined} style={style}>{text(children)}</As>;
}

// No data is not "holds": without both amounts the gesture has to be named.
type StruckBy =
  | { amountUsd: number; backUsd: number; blocked?: boolean; state?: undefined }
  | { state: Ice | 'ring' | 'around' | 'old'; amountUsd?: number; backUsd?: undefined; blocked?: undefined };
/**
 * live: at most one per `Writing`, it redraws even while dragged. narrow: for words up to four characters,
 * otherwise the scribble would cover the word.
 */
export function Struck({ amountUsd, backUsd, state, blocked, small, narrow, live, children }: StruckBy & { small?: boolean; narrow?: boolean; live?: boolean; children?: ReactNode }) {
  const how = state ?? iceState(amountUsd, backUsd, blocked);
  const through = how === 'through';
  return (
    <span className="ti-struck">
      {children ?? (amountUsd === undefined ? null : usdSmall(amountUsd))}
      {how === 'around' ? <Around /> : <Over d={STROKE[through && (small || narrow) ? 'throughSmall' : how]} ring={how === 'ring'} width={small ? (through ? '1.5px' : '2px') : undefined} live={live ? how : undefined} />}
    </span>
  );
}

export function Wordmark({ href, size, className }: { href?: string; size?: number; className?: string }) {
  const inner = <><span className="ti-pen" data-ink="word" aria-hidden="true">thin</span><span aria-hidden="true">ICE</span></>;
  const same = { className: cx('ti-wordmark', className), 'aria-label': 'THINICE', style: size ? { fontSize: size } : undefined };
  return href ? <Link href={href} {...same}>{inner}</Link> : <span role="img" {...same}>{inner}</span>;
}
