// Coordinates start at the top left corner of the fall block; a dollar is always the same number of pixels.
import { usd } from '../ink/pen.ts';
import type { Step } from './model.ts';

/** Width at font size 1, including letter spacing from the CSS. */
export type Measure = (text: string, font: 'print' | 'pen') => number;

export interface Measured {
  width: number;
  edge: number;
  hero: number;
  sum: number;
  level: number;
  window: number;
  narrow: boolean;
  portrait: boolean;
  still: boolean;
  /** The point inside the last stroke of "$". em is in pixels, the rest are shares of it. */
  tip: { x: number; y: number; em: number; lean: number; reach: number; ink: number };
}

type Point = [x: number, y: number];
/** live: a correction with a counter, taken at its widest. */
interface Words { name?: string; plain?: string; struck: string[]; truth: string; live?: string }

type Way = 'row' | 'stack' | 'tall';
interface Fitted { way: Way; size: number; pen: number; indent: number; width: number; height: number; printBottom: number }

export interface Phrase extends Words, Omit<Fitted, 'printBottom'> {
  left: number;
  top: number;
  waits: boolean;      // in the way of the large amount: only the part the amount has passed is visible, see `covered`
  crossedAt: number;
}

/** The gap and the pen's line height are shares of their own size. */
const penScale = 1.3, gap = 0.3, penLine = 0.82;
/** How the amount hangs below the line. fall.css has the same numbers. */
export const hang = 34;
const dollar = 0.23, small = 0.97, digits = 0.8;
/** The widest pen digit, "4": the words after the counter must not move. */
export const digit = 0.464;
/**
 * reveal: between the visible part of a phrase and the amount that uncovers it; spare:
 * for what sticks out of the phrase's box.
 */
const reveal = 12, spare = 60;

const clamp = (min: number, n: number, max: number) => Math.max(min, Math.min(max, n));
/** Pixels at the bottom still covered with the line's end at `tip`. Negative: all visible. */
export const covered = ({ waits, top, height }: Pick<Phrase, 'waits' | 'top' | 'height'>, tip: number) =>
  (waits ? clamp(-spare, top + height + reveal - hang - tip, height + spare) : -spare);

const largest = <T extends { size: number }>(all: T[], margin = 1) =>
  all.reduce<T | undefined>((best, one) => (best && one.size <= best.size * margin ? best : one), undefined);

/** At least "0.01x". A bound is not rounded down: "under 0.015x". */
export const times = (share: number, atMost?: boolean) =>
  `${atMost ? 'under ' : ''}${Math.max(0.01, share).toLocaleString('en-US', { maximumSignificantDigits: 2, roundingMode: atMost ? 'ceil' : 'halfExpand' })}x`;

function heard(steps: Step[], putUsd: number, leftUsd: number): { beside: Words[]; last: Words } {
  const total = steps.at(-1)!.sold, sold = (n: number | string) => `${n} of ${total} sold`;
  const beside = [
    { name: 'Alerts', struck: ['HODL'], truth: sold(steps[0]!.sold), live: sold(String(total).replace(/\d/g, '4')) },
    { name: 'Holders', plain: 'You’re', struck: ['early'], truth: 'last' },
    { name: 'X posts', struck: ['Trust', 'me, bro'], truth: 'fact-checked' },
    { name: 'Bad price', struck: ['Buy', 'the dip'], truth: 'cancelled' },
    { name: 'Agents', plain: 'Let AI', struck: ['trade'], truth: 'ask us first' },
  ];
  return { beside: beside.slice(0, steps.length - 1), last: { struck: ['100x'], truth: times(leftUsd / putUsd) } };
}

function trace(start: Point) {
  const at = (p: Point) => p.map((n) => n.toFixed(1)).join(' ');
  const line = { d: `M${at(start)}`, points: [start], length: 0 }, lengths = [0];
  const add = (p: Point) => {
    const [x, y] = line.points.at(-1)!;
    lengths.push(line.length += Math.hypot(p[0] - x, p[1] - y));
    line.points.push(p);
  };
  return {
    line,
    along(y: number) {
      const found = line.points.findIndex((p) => p[1] >= y - 0.1), i = found < 0 ? line.points.length - 1 : found;
      const b = line.points[i]!, a = line.points[i - 1] ?? b, from = lengths[i - 1] ?? 0;
      const share = b[1] > a[1] ? clamp(0, (y - a[1]) / (b[1] - a[1]), 1) : 1;
      return { x: a[0] + (b[0] - a[0]) * share, length: from + (lengths[i]! - from) * share };
    },
    to(p: Point) {
      add(p);
      line.d += `L${at(p)}`;
    },
    curve(b: Point, c: Point, end: Point) {
      const a = line.points.at(-1)!, parts = 30;
      const mix = (t: number, i: 0 | 1) => (1 - t) ** 3 * a[i] + 3 * (1 - t) ** 2 * t * b[i] + 3 * (1 - t) * t ** 2 * c[i] + t ** 3 * end[i];
      for (let i = 1; i <= parts; i++) add([mix(i / parts, 0), mix(i / parts, 1)]);
      line.d += `C${[b, c, end].map(at).join(' ')}`;
    },
  };
}

function fit(words: Words, room: { width: number; height: number }, cap: number, lead: number, penMost: number, measure: Measure): Fitted {
  const print = (text: string) => measure(text, 'print');
  const { name, plain, struck } = words, truth = measure(words.live ?? words.truth, 'pen');
  const parts = plain ? [plain, struck.join(' ')] : struck;
  const all = print(parts.join(' ')), widest = Math.max(...parts.map(print)), above = name ? lead * 1.5 : 0;
  const under = (rows: number) => rows + penScale * penLine;
  // Down to 0.7 of its size, otherwise a long correction would shrink a short phrase.
  const ways: { way: Way; rows: number; wide: number; tall: number }[] = [
    { way: 'row', rows: 1, wide: all + gap + penScale * truth, tall: 1.12 },
    { way: 'stack', rows: 1, wide: Math.max(all, truth * 0.7), tall: under(1) },
    { way: 'tall', rows: parts.length, wide: Math.max(widest, truth * 0.7), tall: under(parts.length) },
  ];
  const fitted = ways.map(({ way, rows, wide, tall }) => {
    const size = Math.min(cap, room.width / wide, (room.height - above) / tall), row = way === 'row';
    const pen = Math.min(size * penScale, penMost, row ? Infinity : room.width / truth);
    const indent = way === 'stack' && plain ? clamp(0, print(`${plain} `) * size, room.width - pen * truth) : 0;
    const used = row ? (all + gap) * size + pen * truth : Math.max((way === 'stack' ? all : widest) * size, indent + pen * truth);
    const printBottom = above + size * rows;
    return {
      way, size, pen, indent, printBottom,
      width: Math.max(used, name ? print(name) * lead : 0),
      height: row ? above + size * tall : printBottom + pen * penLine,
    };
  });
  return fitted.find((f) => f.size >= cap * 0.92) ?? largest(fitted)!;
}

export function layout(page: Measured, putUsd: number, steps: Step[], measure: Measure) {
  const { width, edge, hero, narrow, tip } = page;
  const final = steps.at(-1);
  if (!final || final.usd >= putUsd) return null;

  const stroke = tip.em * tip.ink, half = stroke / 2;
  const leave: Point = [tip.x + tip.lean * tip.reach * tip.em, tip.y + tip.reach * tip.em];
  const top = hero + (narrow ? 130 : 200), before = top - leave[1];
  const turn = Math.max(tip.em * 0.1, before * (narrow ? 0.2 : 0.45)), x0 = leave[0] + tip.lean * turn;
  const stride = Math.min((width + edge - (page.portrait ? 8 : 100) - x0) / steps.length, narrow ? 52 : 118);
  const pxPerUsd = (narrow ? 1300 : 1500) / (putUsd - final.usd);
  const left = [putUsd, ...steps.map((s) => s.usd)];
  const at = left.map((sum, k): Point => [x0 + k * stride, top + (putUsd - sum) * pxPerUsd]);
  const end = at.at(-1)![1];

  const { line, along, to, curve } = trace([tip.x, tip.y]);
  to(leave);
  curve([x0, leave[1] + turn], [x0, top - before * 0.5], at[0]!);
  at.slice(1).forEach(([x, y], k) => {
    const [a, b] = at[k]!;
    if (k === steps.length - 1) curve([a + stride * 0.6, b], [a + stride * 0.4, y], [x, y]);
    else curve([a + stride * 0.95, b], [x, b + (y - b) * 0.22], [x, y]);
  });

  const biggest = narrow ? 36 : Math.max(42, stroke * 1.7);
  const dots = steps.map(({ sold }, k) => {
    const now = sold - (steps[k - 1]?.sold ?? 0), label = k ? `+${now}` : String(now);
    const least = Math.hypot(measure(label, 'print') * 20, 14) / 2 + 6;
    return { x: at[k]![0], y: at[k]![1], label, r: Math.max(least, biggest * Math.sqrt(now / final.sold)) };
  });

  const screen = width + 2 * edge, off = half + (narrow ? 12 : 28), airy = narrow ? 8 : 14;
  const noteRight = width - x0 - off >= x0 - off, noteTop = hero + (narrow ? 34 : 50);
  const said = [`if ${final.sold} linked wallets sell,`, 'smallest first'];
  const note = largest([said, [said.join(' ')]].map((rows) => {
    const longest = Math.max(...rows.map((r) => measure(r, 'pen'))), tall = rows.length * digits;
    const size = Math.min(clamp(42, screen * 0.065, 96), (noteRight ? width - x0 - off : x0 - off) / longest, (top - dots[0]!.r - airy - noteTop) / tall);
    return { rows, size, left: noteRight ? x0 + off : x0 - off - longest * size, top: noteTop, width: longest * size, height: size * tall };
  }))!;

  const endAt = (y: number) => {
    const { x, length } = along(y), sumUsd = clamp(final.usd, putUsd - (y - top) / pxPerUsd, putUsd);
    const wide = page.sum * (measure(usd(sumUsd), 'pen') + small), from = clamp(0, x - dollar * page.sum, width - wide);
    return { x, length, sumUsd, from, to: from + wide };
  };
  const sumTall = page.sum * digits, rest = endAt(end), way: { y: number; from: number; to: number }[] = [];
  for (let y = hero; y < end; y += 5) way.push({ y: y + hang, ...endAt(y) });
  way.push({ y: end + hang, ...rest });
  const passing = (roof: number, floor: number) => {
    const near = way.filter((s) => s.y + sumTall > roof && s.y < floor);
    return { from: Math.min(...near.map((s) => s.from)), to: Math.max(...near.map((s) => s.to)) };
  };

  const putLeft = Math.max(along(top + 90).x + half, dots[0]!.x + dots[0]!.r) + 16, putWide = measure(`${usd(putUsd)} in`, 'pen');
  const putSize = Math.min(clamp(44, screen * 0.05, 80), (width - putLeft) / putWide);
  const put = page.still ? { left: putLeft, top: top + 16, size: putSize, width: putSize * putWide, height: putSize * digits } : null;

  const { beside, last } = heard(steps, putUsd, final.usd);
  const lead = narrow ? 17 : clamp(18, screen * 0.0167, 28), most = clamp(84, width * 0.13, 230), view = page.level - 20;
  const deepest = Math.max(...steps.map((s, k) => left[k]! - s.usd));
  /** The line and the dots only move right on the way down. */
  const freeLeft = (y: number) => Math.min(along(y).x - half - 2 * airy, ...dots.filter((d) => d.y + d.r > y).map((d) => d.x - d.r - airy));
  const taken = { left: 0, right: put ? put.top + put.height : 0 };   // bottom of the last phrase on each side

  const phrases = beside.flatMap((words, k): Phrase[] => {
    const y0 = at[k]![1], [x1, y1] = at[k + 1]!, cap = most * Math.sqrt((left[k]! - left[k + 1]!) / deepest);
    /** clear: also out of the way of the large amount. */
    const place = (side: 'left' | 'right', clear: boolean) => {
      const right = side === 'right';
      const roof = Math.max(right ? y0 : y0 - dots[k]!.r, taken[side] + 1.5 * airy, y1 - view);
      const floor = right ? y1 - half - 14 : k === beside.length - 1 ? end : y1 + 8;
      // On the left, the lower the start the wider the spot.
      const tries = right ? 1 : 12;
      return largest(Array.from({ length: tries }, (_, i) => i).flatMap((i) => {
        const y = roof + ((floor - roof) * i) / tries, sum = clear ? passing(y, floor) : { from: Infinity, to: -Infinity };
        const start = right ? Math.max(x1 + Math.max(half + 2 * airy, dots[k + 1]!.r + airy), sum.to + 30) : 0;
        const room = right ? width - start : Math.min(freeLeft(y), sum.from - 30);
        const f = fit(words, { width: room, height: Math.min(floor - y, view) }, cap, lead, page.sum * 0.72, measure);
        if (f.size < lead || measure(words.name!, 'print') * lead > room) return [];
        return [{ ...f, side, clear, left: start, top: Math.max(y, (roof + floor - f.height) / 2) }];
      }));
    };

    const places = [place('left', true), place('right', true), place('left', false), place('right', false)].filter((p) => p !== undefined);
    const best = places.find((p) => p.clear && p.size >= Math.max(cap * 0.68, 30)) ?? largest(places, 1.02);
    if (!best) return [];
    const { side, clear, printBottom, ...box } = best, bottom = box.top + box.height;
    taken[side] = bottom;
    // Not before the amount has passed the phrase and the print has reached the line's end.
    const ready = clear ? Math.max(box.top + printBottom - box.size / 2 - page.window * 0.22, bottom + 12 - (page.window - page.level)) : bottom + reveal - hang;
    return [{ ...words, ...box, waits: !clear, crossedAt: Math.min(Math.max(y0, ready), end - 1) }];
  });

  const lastWide = measure(last.struck.join(' '), 'print') + gap + penScale * measure(last.truth, 'pen');
  // Just above the line's end the amount can be further left than the remainder.
  const free = Math.min(...way.map((s) => Math.max((s.from - 40) / lastWide, (end + hang - s.y - airy) / 1.2)));
  const under = free < 52, size = under ? Math.min(width / lastWide, most) : Math.min(free, page.sum * 0.62);
  phrases.push({
    ...last, way: 'row', size, pen: size * penScale, indent: 0, left: 0, top: end + hang + sumTall + (under ? 30 : -size * 1.2),
    width: size * lastWide, height: size * 1.12, waits: false, crossedAt: end - 1,
  });

  to([width + edge, end]);
  return {
    ...line, hero, stroke, top, end, pxPerUsd, dots, note, put, lead, phrases, endAt,
    below: under ? size * 1.12 + 30 : 0,
  };
}
