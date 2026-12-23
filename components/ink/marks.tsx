'use client';
// Перо: штрихи, рукописный текст и измерение ширины строк. Печатью — чужие слова, пером — то, что посчитали мы (ADR-0031).
import Link from 'next/link';
import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BROKEN_LOSS_PCT, CRACKING_LOSS_PCT } from '../../lib/thresholds.ts';

export const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

export const usd = (n: number) => `${Math.round(n) < 0 ? '−' : ''}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
/** Доля со знаком: 0.18 — «+18%». */
export const pct = (share: number) => {
  const p = Math.round(share * 100);
  return p > 0 ? `+${p}%` : p < 0 ? `−${-p}%` : '0%';
};

export type Ice = 'holds' | 'cracks' | 'through';
/** Чем зачеркнуть сумму. Границы — те же, что у вердикта. */
export function iceState(amountUsd: number, backUsd: number): Ice {
  const loss = amountUsd > 0 ? (1 - backUsd / amountUsd) * 100 : 0;
  return loss < CRACKING_LOSS_PCT ? 'holds' : loss < BROKEN_LOSS_PCT ? 'cracks' : 'through';
}

/** В рукописном шрифте нет минуса, тире и многоточия. */
export const penText = (text: string) => text.replace(/[−–—]/g, '-').replace(/…/g, '...');
export const inPen = (value: string | number) => penText(typeof value === 'number' ? usd(value) : value);

export const STROKE = {
  holds: 'M3 93C28 88 60 92 98 87',
  cracks: 'M2 66C24 58 48 60 98 47',
  through: 'M-1 76C9 54 19 36 27 27C25 45 19 66 18 82C29 57 39 37 47 27C45 46 39 66 38 82C49 57 59 37 67 27C65 46 59 66 58 82C69 57 79 37 87 28C85 45 80 62 79 76C86 62 93 51 101 43',
  throughSmall: 'M-2 80C14 54 30 36 41 28C39 48 35 66 34 80C47 56 61 38 73 28C71 46 67 64 66 76C79 60 91 48 104 40',
  ring: 'M8 22C28 2 78 -4 94 18C106 44 98 88 66 97C38 104 6 100 1 62C-3 26 20 6 52 5',
  old: 'M-2 62C28 52 62 56 102 44',
  group: 'M15.6 12.5C44.4 -2.5 91.9 0 100 36.3C106.7 73.8 76.3 100 45.2 100C15.6 100 -1.5 82.5 0 52.5C1.5 23.8 26.7 5 61.5 8.8',
  tick: 'M4 50C12 62 18 74 24 88C32 58 48 28 76 2',
} as const;

/** Штрих поверх текста. Для чтения с экрана его нет: новое число всегда написано рядом. */
export const Over = ({ d, ring, width }: { d: string; ring?: boolean; width?: string }) => (
  <svg className="ti-mark" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
    <path className={cx('ti-stroke', ring && 'ti-stroke-ring')} d={d} style={width ? { strokeWidth: width } : undefined} />
  </svg>
);
export const Tick = () => (
  <svg className="ti-tick" viewBox="0 0 80 92" aria-hidden="true"><path className="ti-stroke" d={STROKE.tick} /></svg>
);

/** Кольцо и крест в координатах графика. */
export const ringAt = (x: number, y: number, rx: number, ry: number) => {
  const q = (a: number, b: number) => `${(x + a * rx).toFixed(1)} ${(y + b * ry).toFixed(1)}`;
  return `M${q(-0.25, -0.92)}C${q(0.65, -1.2)} ${q(1.05, -0.5)} ${q(1, 0.1)}C${q(0.96, 0.8)} ${q(0.5, 1.08)} ${q(-0.02, 1)}C${q(-0.7, 0.9)} ${q(-1, 0.4)} ${q(-0.95, -0.15)}C${q(-0.9, -0.75)} ${q(-0.4, -1.12)} ${q(0.32, -0.98)}`;
};
export const crossAt = (x: number, y: number, r: number) =>
  `M${x - r} ${y - r + 1}l${2 * r} ${2 * r}M${x + r - 1} ${y - r - 1}l${2 - 2 * r} ${2 * r + 3}`;

/** Плавная линия через точки. */
export function curvePath(points: (readonly [number, number])[]): string {
  if (points.length < 2) return '';
  const f = (n: number) => n.toFixed(1);
  const bend = 7;
  let d = `M${f(points[0]![0])} ${f(points[0]![1])}`;
  for (let i = 0; i < points.length - 1; i++) {
    const b = points[i]!;
    const c = points[i + 1]!;
    const a = points[i - 1] ?? b;
    const e = points[i + 2] ?? c;
    d += `C${f(b[0] + (c[0] - a[0]) / bend)} ${f(b[1] + (c[1] - a[1]) / bend)} ${f(c[0] - (e[0] - b[0]) / bend)} ${f(c[1] - (e[1] - b[1]) / bend)} ${f(c[0])} ${f(c[1])}`;
  }
  return d;
}

/** Ширина блока в пикселях; до первого измерения — `first`. */
export function useSize<T extends HTMLElement>(first: number) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(first);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(Math.round(el.clientWidth) || first);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [first]);
  return [ref, width] as const;
}

/** Перерисовать, когда шрифты загрузились: до этого ширина строк измерена по запасным. */
export function useFonts() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let on = true;
    // jsdom и старые браузеры: document.fonts нет.
    void Promise.all([document.fonts?.load('36px "Nanum Pen Script"'), document.fonts?.load('700 16px Besley')]).then(() => on && setReady(true));
    return () => { on = false; };
  }, []);
  return ready;
}

let paper: CanvasRenderingContext2D | null | undefined;
/** На сервере и без canvas — оценка по числу букв: в браузере строка измерится заново. */
function widthOf(text: string, font: string, letter: number) {
  if (typeof document !== 'undefined' && paper === undefined) paper = document.createElement('canvas').getContext('2d');
  if (paper) paper.font = font;
  return Math.max(...text.split('\n').map((line) => paper?.measureText(line).width ?? line.length * letter));
}
export const penWidth = (text: string, size: number) => widthOf(penText(text), `${size}px "Nanum Pen Script"`, size * 0.38);
export const printWidth = (text: string, bold = false) => widthOf(text, `${bold ? 700 : 400} 16px Besley, Georgia, serif`, 8.6);

export type PenSize = 'verdict' | 'amount' | 'total' | 'value' | 'note' | 'small' | 'now';
export function Pen({ as: As = 'span', size = 'note', tilt, className, style, children }: {
  as?: 'span' | 'p' | 'b' | 'em' | 'td' | 'div'; size?: PenSize; tilt?: boolean; className?: string; style?: CSSProperties; children: ReactNode;
}) {
  const text = (c: ReactNode): ReactNode => (typeof c === 'string' ? penText(c) : Array.isArray(c) ? c.map(text) : c);
  return <As className={cx('ti-pen', `pen-${size}`, tilt && 'ti-pen-tilt', className)} style={style}>{text(children)}</As>;
}

/** Сумма или слова, зачёркнутые по тому, сколько из них осталось. Новое число — всегда текстом рядом. */
export function Struck({ amountUsd, backUsd, state, small, children }: {
  amountUsd?: number; backUsd?: number; state?: Ice | 'ring' | 'old'; small?: boolean; children?: ReactNode;
}) {
  const how = state ?? iceState(amountUsd ?? 0, backUsd ?? 0);
  return (
    <span className="ti-struck">
      {children ?? usd(amountUsd ?? 0)}
      <Over d={STROKE[small && how === 'through' ? 'throughSmall' : how]} ring={how === 'ring'} width={small ? '2px' : undefined} />
    </span>
  );
}

export function Wordmark({ href, size, className }: { href?: string; size?: number; className?: string }) {
  const inner = <><span className="ti-pen" aria-hidden="true">thin</span><span aria-hidden="true">ICE</span></>;
  const same = { className: cx('ti-wordmark', className), 'aria-label': 'THINICE', style: size ? { fontSize: size } : undefined };
  return href ? <Link href={href} {...same}>{inner}</Link> : <span role="img" {...same}>{inner}</span>;
}
