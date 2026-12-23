// No 'use client': the server uses this too, for the card picture.
import { BROKEN_LOSS_PCT, BROKEN_QUEUE_LOSS_PCT, CRACKING_LOSS_PCT, CRACKING_QUEUE_LOSS_PCT } from '../../lib/thresholds.ts';
import type { Verdict } from '../../src/contracts';

export const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

export const usd = (n: number) => `${Math.round(n) < 0 ? '−' : ''}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
/** Rounded as on screen, so that totals next to it add up. Below half a cent it stays as is: that is not zero. */
export const roundUsd = (n: number) => (n > 0 && n < 1 ? Number(n.toFixed(2)) || n : Math.round(n));
/** "under $1" would read as a bound, while this amount is known. */
export const usdSmall = (n: number) => {
  const shown = roundUsd(n), cents = shown.toFixed(2);
  return shown > 0 && shown < 1 ? (cents === '0.00' ? 'under $0.01' : `$${cents}`) : usd(shown);
};
export const backText = (n: number, atMost?: boolean) => {
  if (!atMost) return usdSmall(n);
  const cents = Math.ceil(n * 100);
  return `under ${cents < 100 ? `$${(cents / 100).toFixed(2)}` : usd(Math.ceil(n))}`;
};
/** 0.18 is "+18%". One decimal below a percent: "0%" next to a loss would be false. */
export const pct = (share: number) => {
  const exact = share * 100;
  const p = Number(exact.toFixed(Math.abs(exact) < 1 ? 1 : 0));
  return p > 0 ? `+${p}%` : p < 0 ? `−${-p}%` : '0%';
};
/** A bound must not overstate the loss, so the fraction is dropped. */
export const lossText = (share: number, atMost?: boolean) => (atMost && share < 0 ? `${pct(Math.ceil(share * 100) / 100)} or worse` : pct(share));
/** In percent. From 1000% on it says how many times larger: "about 100×". atLeast rounds down. */
export const growth = (percent: number, atLeast?: boolean) => (percent < 1_000 ? `${percent.toLocaleString('en-US')}%`
  : `${atLeast ? '' : 'about '}${(1 + percent / 100).toLocaleString('en-US', { maximumSignificantDigits: 2, roundingMode: atLeast ? 'floor' : 'halfExpand' })}×`);
/** In percent. Same rule as `percent` in lib/clusters.ts: the two stand side by side. */
export const sharePct = (n: number) => (n > 0 && n.toFixed(2) === '0.00' ? 'under 0.01%' : `${Number(n.toFixed(2))}%`);
/** found: not every wallet was checked, so this is the share of those found. */
export interface Share { pct: number; found?: boolean }
export const shareOf = (pct: number, found?: boolean): Share | undefined => (pct > 0 ? { pct, found } : undefined);
export const withShare = (words: string, share: Share | undefined, say = (pct: string) => pct) => (share
  ? words.replace(/ sells?\b/, (sells) => `${share.found ? ' we found' : ''}${sells} ${say(sharePct(share.pct))}`) : words);
export const withTheirs = (words: string, share?: Share) => withShare(words, share, (pct) => `${pct.startsWith('under') ? '' : 'their '}${pct} of supply`);
/** In percent, for price shifts and fees: three significant digits, not hundredths as in `sharePct`. */
export const percent = (n: number) => `${n.toLocaleString('en-US', { maximumSignificantDigits: 3 })}%`;
export const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
export const shortAddress = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;

const lostPct = (amountUsd: number, backUsd: number) => ((amountUsd - backUsd) * 100) / amountUsd;
/** Same formula and limits as the verdict. NaN doesn't hold. */
export function lossLevel(amountUsd: number, backUsd: number): Verdict['level'] {
  const lost = lostPct(amountUsd, backUsd);
  return lost <= CRACKING_LOSS_PCT ? 'solid' : lost < BROKEN_LOSS_PCT ? 'cracking' : 'broken';
}
const LEVELS: Verdict['level'][] = ['solid', 'cracking', 'broken'];
/** The queue thresholds, but never milder than your own exit `own`. */
export function queueLevel(amountUsd: number, backUsd: number, own: Verdict['level']): Verdict['level'] {
  const lost = lostPct(amountUsd, backUsd);
  const queue = lost < CRACKING_QUEUE_LOSS_PCT ? 'solid' : lost < BROKEN_QUEUE_LOSS_PCT ? 'cracking' : 'broken';
  return LEVELS[Math.max(LEVELS.indexOf(queue), LEVELS.indexOf(own))]!;
}

export type Ice = 'holds' | 'cracks' | 'through';
/** blocked: the verdict is not solid, so no tick even if the loss itself is small. */
export const iceOf = (level: Verdict['level'], blocked = false): Ice =>
  level === 'broken' ? 'through' : level === 'cracking' || blocked ? 'cracks' : 'holds';
export const iceState = (amountUsd: number, backUsd: number, blocked = false) => iceOf(lossLevel(amountUsd, backUsd), blocked);

/** The handwritten font has no minus, dashes or ellipsis. */
export const penText = (text: string) => text.replace(/[−–—]/g, '-').replace(/…/g, '...');
export const inPen = (value: string | number) => penText(typeof value === 'number' ? usdSmall(value) : value);

export const STROKE = {
  holds: 'M3 93C28 88 60 92 98 87',
  cracks: 'M2 66C24 58 48 60 98 47',
  through: 'M-1 76C9 54 19 36 27 27C25 45 19 66 18 82C29 57 39 37 47 27C45 46 39 66 38 82C49 57 59 37 67 27C65 46 59 66 58 82C69 57 79 37 87 28C85 45 80 62 79 76C86 62 93 51 101 43',
  // below the digits, so their top and bottom stay visible
  throughSmall: 'M-2 68C14 54 30 44 41 40C39 51 35 60 34 68C47 55 61 45 73 40C71 50 67 59 66 66C79 57 91 51 104 46',
  ring: 'M8 22C28 2 78 -4 94 18C106 44 98 88 66 97C38 104 6 100 1 62C-3 26 20 6 52 5',
  around: 'M37 13C162 1 515 -2 698 5C746 12 746 86 706 93C544 102 176 103 29 95C-11 86 -15 24 26 8C103 0 294 -3 441 1',
  old: 'M-2 62C28 52 62 56 102 44',
  cross: 'M3 6C30 34 66 68 97 95M96 3C70 30 34 66 4 97',
  tick: 'M4 50C12 62 18 74 24 88C32 58 48 28 76 2',
} as const;

export const ringAt = (x: number, y: number, rx: number, ry: number) => {
  const q = (a: number, b: number) => `${(x + a * rx).toFixed(1)} ${(y + b * ry).toFixed(1)}`;
  return `M${q(-0.25, -0.92)}C${q(0.65, -1.2)} ${q(1.05, -0.5)} ${q(1, 0.1)}C${q(0.96, 0.8)} ${q(0.5, 1.08)} ${q(-0.02, 1)}C${q(-0.7, 0.9)} ${q(-1, 0.4)} ${q(-0.95, -0.15)}C${q(-0.9, -0.75)} ${q(-0.4, -1.12)} ${q(0.32, -0.98)}`;
};
export const crossAt = (x: number, y: number, r: number) =>
  `M${x - r} ${y - r + 1}l${2 * r} ${2 * r}M${x + r - 1} ${y - r - 1}l${2 - 2 * r} ${2 * r + 3}`;

export type Point = readonly [x: number, y: number];
const bends = (points: Point[]) => points.slice(1).map((c, i): [Point, Point, Point] => {
  const b = points[i]!;
  const a = points[i - 1] ?? b;
  const e = points[i + 2] ?? c;
  const bend = 7;
  return [[b[0] + (c[0] - a[0]) / bend, b[1] + (c[1] - a[1]) / bend], [c[0] - (e[0] - b[0]) / bend, c[1] - (e[1] - b[1]) / bend], c];
});
export function curvePath(points: Point[]): string {
  if (points.length < 2) return '';
  const f = (p: Point) => p.map((n) => n.toFixed(1)).join(' ');
  return `M${f(points[0]!)}${bends(points).map((part) => `C${part.map(f).join(' ')}`).join('')}`;
}
/** The curve bulges before a break, which straight segments would miss. */
export const curveDots = (points: Point[], gap: number): Point[] => [...points.slice(0, 1), ...bends(points).flatMap(([p, q, to], i) => {
  const from = points[i]!;
  const count = Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / gap) + 1;
  const at = (t: number, k: 0 | 1) => (1 - t) ** 3 * from[k] + 3 * (1 - t) ** 2 * t * p[k] + 3 * (1 - t) * t * t * q[k] + t ** 3 * to[k];
  return Array.from({ length: count }, (_, n): Point => [at((n + 1) / count, 0), at((n + 1) / count, 1)]);
})];
