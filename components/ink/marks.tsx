'use client';
// Перо: штрихи, рукописный текст и измерение ширины строк. Печатью — чужие слова, пером — то, что посчитали мы (ADR-0031).
import Link from 'next/link';
import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cx, type Ice, iceState, penText, STROKE, usdSmall } from './pen.ts';

/** Штрих поверх текста. Для чтения с экрана его нет: новое число всегда написано рядом. */
export const Over = ({ d, ring, width, live }: { d: string; ring?: boolean; width?: string; live?: string }) => (
  <svg className="ti-mark" data-ink={ring ? 'ring' : 'strike'} data-ink-live={live} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
    <path className={cx('ti-stroke', ring && 'ti-stroke-ring')} d={d} style={width ? { strokeWidth: width } : undefined} />
  </svg>
);
export const Tick = () => (
  <svg className="ti-tick" data-ink="strike" viewBox="0 0 80 92" aria-hidden="true"><path className="ti-stroke" d={STROKE.tick} /></svg>
);

/** Ширина блока в пикселях; до первого измерения — `first`, и `unsized` прячет то, что стоит по этой ширине (screens.css). */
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

/** Кольцо вокруг целой фразы идёт по контуру, а не открывается слева направо, как `Over`. Рисунок растянут, поэтому пунктир motion.css
 *  браузер меряет в пикселях экрана, а контур — в своих единицах: `pathLength` переводит одно в другое. */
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
/** Включить измерение строк и перерисовать, когда шрифты загрузились. Без этого хука ширина строк — оценка. */
export function useFonts() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let on = true;
    paper ??= document.createElement('canvas').getContext('2d');
    // jsdom и старые браузеры: document.fonts нет.
    void Promise.allSettled([document.fonts?.load('36px "Nanum Pen Script"'), document.fonts?.load('700 16px Besley')]).then(() => on && setReady(true));
    return () => { on = false; };
  }, []);
  return ready;
}

/** На сервере и в первом рендере — оценка по числу букв: другой ответ гидрация не заметит и оставит в разметке серверный. */
function widthOf(text: string, font: string, letter: number) {
  if (paper) paper.font = font;
  return Math.max(...text.split('\n').map((line) => paper?.measureText(line).width ?? line.length * letter));
}
export const penWidth = (text: string, size: number) => widthOf(penText(text), `${size}px "Nanum Pen Script"`, size * 0.38);
export const printWidth = (text: string, bold = false) => widthOf(text, `${bold ? 700 : 400} 16px Besley, Georgia, serif`, 8.6);
/** Самая жирная печать: крупные слова лендинга. */
export const heavyWidth = (text: string, size: number) => widthOf(text, `800 ${size}px Besley, Georgia, serif`, size * 0.6);

export type PenSize = 'verdict' | 'amount' | 'total' | 'value' | 'note' | 'small' | 'now';
/** `ink={false}` — подпись, которая внутри `Writing` не пишется, а сразу стоит на месте. */
export function Pen({ as: As = 'span', size = 'note', tilt, ink = true, className, style, children }: {
  as?: 'span' | 'p' | 'b' | 'em' | 'td' | 'div'; size?: PenSize; tilt?: boolean; ink?: boolean; className?: string; style?: CSSProperties; children: ReactNode;
}) {
  const text = (c: ReactNode): ReactNode => (typeof c === 'string' ? penText(c) : Array.isArray(c) ? c.map(text) : c);
  return <As className={cx('ti-pen', `pen-${size}`, tilt && 'ti-pen-tilt', className)} data-ink={ink ? 'word' : undefined} style={style}>{text(children)}</As>;
}

// Нет данных — не «держит»: без обеих сумм жест называют явно.
type StruckBy =
  | { amountUsd: number; backUsd: number; blocked?: boolean; state?: undefined }
  | { state: Ice | 'ring' | 'around' | 'old'; amountUsd?: number; backUsd?: undefined; blocked?: undefined };
/**
 * Сумма или слова, зачёркнутые по тому, сколько из них осталось. Новое число — всегда текстом рядом.
 * `live` — сумма на линейке, одна на `Writing`: сменился вид штриха — он рисуется и пока человек тянет.
 * `narrow` — слово до четырёх знаков: у росчерка меньше изгибов, иначе он закрасит слово целиком.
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
