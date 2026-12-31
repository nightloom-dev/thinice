// How a hand writes: in what order, how fast and how hard. No 'use client': the server writes the first screen too.
// Everything is drawn from one number, `--ink-p` in motion.css: 0 is clean paper, 1 is written.
import { DOLLAR_S, LETTERS, space } from './letters.ts';
import { STROKE } from './pen.ts';

type Dot = readonly [x: number, y: number];
type Curve = readonly [Dot, Dot, Dot, Dot];
/** `d` is rounded to whole units; `dots` are at equal distances, `at` is how far along the line each one is. */
interface Line { d: string; dots: Dot[]; at: number[]; length: number }

const far = (a: Dot, b: Dot) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const between = (a: Dot, b: Dot, share: number): Dot => [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share];
const text = (dots: readonly Dot[], digits: number) => dots.flat().map((n) => Number(n.toFixed(digits))).join(' ');
function lengths(dots: Dot[]) {
  const at = [0];
  for (let i = 1; i < dots.length; i++) at.push(at[i - 1]! + far(dots[i - 1]!, dots[i]!));
  return at;
}
/** The place of `want` in a growing list: the index before it and the share of the way to the next one. */
function find(list: number[], want: number): [number, number] {
  let i = 1;
  while (i < list.length - 1 && list[i]! < want) i++;
  return [i - 1, Math.min(1, Math.max(0, (want - list[i - 1]!) / (list[i]! - list[i - 1]! || 1)))];
}

function lineOf(curves: Curve[], count: number): Line {
  const raw = [curves[0]![0]];
  for (const [a, b, c, d] of curves) {
    for (let i = 1; i <= 16; i++) {
      const t = i / 16, [ab, bc, cd] = [between(a, b, t), between(b, c, t), between(c, d, t)];
      raw.push(between(between(ab, bc, t), between(bc, cd, t), t));
    }
  }
  const way = lengths(raw);
  const dots = Array.from({ length: count + 1 }, (_, k) => {
    const [i, share] = find(way, (k / count) * way.at(-1)!);
    return between(raw[i]!, raw[i + 1]!, share);
  });
  const at = lengths(dots);
  return { d: `M${text([curves[0]![0]], 0)}${curves.map(([, ...rest]) => `C${text(rest, 0)}`).join('')}`, dots, at, length: at.at(-1) || 1 };
}
/** A smooth line through the dots. */
const smooth = (dots: Dot[]) => lineOf(dots.slice(1).map((c, i): Curve => {
  const b = dots[i]!, a = dots[i - 1] ?? b, e = dots[i + 2] ?? c;
  return [b, [b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6], [c[0] - (e[0] - b[0]) / 6, c[1] - (e[1] - b[1]) / 6], c];
}), 32);

/**
 * A hand slows down in the bends and at the ends; a flick leaves the paper at full speed.
 * speed: 0 to 1 at every dot. ways: how much is drawn after equal steps of time.
 */
interface Pace { speed: number[]; ways: number[]; time: number }
function paceOf({ dots, at, length }: Line, size: number, flick = false): Pace {
  const reach = size * 0.12, last = dots.length - 1;
  const speed = dots.map((dot, i) => {
    let [a, b] = [i, i];
    while (a > 0 && at[i]! - at[a]! < reach) a--;
    while (b < last && at[b]! - at[i]! < reach) b++;
    const [from, to] = [dots[a]!, dots[b]!];
    const turned = a === i || b === i ? 0 : Math.abs(Math.atan2(to[1] - dot[1], to[0] - dot[0]) - Math.atan2(dot[1] - from[1], dot[0] - from[0]));
    const bend = 1 / (1 + 1.5 * Math.min(turned, 2 * Math.PI - turned));
    const start = Math.min(1, 0.4 + (0.6 * at[i]!) / (length * 0.22)), end = flick ? 1 : Math.min(1, 0.35 + (0.65 * (length - at[i]!)) / (length * 0.25));
    return bend * start * end;
  });
  const clock = [0];
  for (let i = 1; i <= last; i++) clock.push(clock[i - 1]! + ((at[i]! - at[i - 1]!) * 2) / (speed[i]! + speed[i - 1]!));
  const time = clock.at(-1) || 1, steps = 12;
  const ways = Array.from({ length: steps + 1 }, (_, k) => {
    const [i, share] = find(clock, (k / steps) * time);
    return (at[i]! + (at[i + 1]! - at[i]!) * share) / length;
  });
  // Longer strokes are drawn faster, but not by as much as they are longer.
  return { speed, ways, time: (time / size) ** 0.7 };
}
/** From one stroke to the next the pen is lifted and carried over. */
const lift = (from: Dot, to: Dot, size: number) => (1 + 3 * (far(from, to) / size) ** 0.6) / 10;

/** The turns of the strokes as shares of the whole, and an easing in which the pen slows down and is lifted. */
function turns(strokes: { lift: number; pace: Pace }[], rest: number) {
  let now = 0;
  const spans = strokes.map(({ lift: before, pace }) => {
    const from = now + before;
    now = from + pace.time;
    return { from, for: pace.time, ways: pace.ways };
  });
  const whole = now / (1 - rest), steps = Math.min(96, Math.max(24, strokes.length * 6));
  const stops = Array.from({ length: steps + 1 }, (_, k) => {
    const at = (k / steps) * whole, span = spans.findLast(({ from }) => from <= at);
    if (!span || at >= span.from + span.for) return at / whole;
    const way = ((at - span.from) / span.for) * (span.ways.length - 1), i = Math.floor(way);
    return (span.from + span.for * (span.ways[i]! + ((span.ways[i + 1] ?? 1) - span.ways[i]!) * (way - i))) / whole;
  });
  return { spans: spans.map((span) => [span.from / whole, span.for / whole] as const), stops, pace: `linear(${stops.map((stop) => Number(stop.toFixed(3))).join(',')})` };
}

// ---------------------------------------------------------------------------------------------------------- words

interface Letter { width: number; shape: string; strokes: { line: Line; pace: Pace }[] }
/** The size of a letter in font units: speeds and distances are measured by it. */
const letterSize = 420;
const known = new Map<string, Letter>();
function letterOf(char: string): Letter | undefined {
  const found = known.get(char);
  if (found || !Object.hasOwn(LETTERS, char)) return found;
  const [width, shape, ...lines] = LETTERS[char]!.split('|');
  const letter = {
    width: Number(width), shape: shape!,
    strokes: lines.map((steps) => {
      const n = steps.match(/-?\d+/g)!.map(Number), dots: Dot[] = [];
      for (let i = 0, x = 0, y = 0; i < n.length; i += 2) dots.push([x += n[i]!, y += n[i + 1]!]);
      const line = smooth(dots);
      return { line, pace: paceOf(line, letterSize) };
    }),
  };
  known.set(char, letter);
  return letter;
}
const blank = (char: string) => /\s/.test(char);
/** In font units, for text the hand knows. */
export const wide = (text: string) => [...text].reduce((sum, char) => sum + (letterOf(char)?.width ?? space), 0);

/** The width of a line in em. Letters that the hand doesn't know are estimated. */
export const emsOf = (text: string) => (writable([text]) ? wide(text) / 1_000 : text.length * 0.5);
/** Whether there is something to write and the hand knows every letter of it. */
export const writable = (pieces: string[]) => pieces.some((piece) => piece.trim()) && pieces.every((piece) => [...piece].every((char) => blank(char) || Object.hasOwn(LETTERS, char)));

/** Where the text goes on from this letter, in font units: a word in a narrow place is wrapped. */
export interface Spot { from: number; x: number; y: number }

/**
 * name: of the outline, the same for the same letter. full: when the whole letter is drawn. Only then it is filled to its
 * outline, a crossing would show a piece of the next stroke.
 */
export interface Drawn { name: string; shape: string; x: number; y: number; strokes: { d: string; at: number; for: number; full: number }[] }

/**
 * The letters for the pieces of a `writable` line, each from the start of its piece.
 * stops: how much is written after equal steps of time, pace: the same for the CSS.
 * upright: the last stroke is the upright of "$", which goes on as the price line.
 */
export function hand(pieces: string[], { upright = false, spots = [] }: { upright?: boolean; spots?: (Spot[] | undefined)[] } = {}) {
  let before = 0;
  const letters = pieces.flatMap((piece, part) => {
    const starts = spots[part] ?? [{ from: 0, x: 0, y: 0 }];
    let x = 0, start: Spot | undefined;
    const row = [...piece].map((char, i) => {
      const here = starts.findLast(({ from }) => from <= i);
      if (here !== start) x = (start = here)?.x ?? 0;
      const letter = letterOf(char), place = { part, char, letter, x, y: start?.y ?? 0, along: before };
      const wide = letter?.width ?? space;
      x += wide;
      before += wide;
      return place;
    });
    return row.flatMap(({ letter, ...place }) => (letter ? [{ ...place, letter }] : []));
  });
  const queue = letters.flatMap(({ letter, along }, i) => letter.strokes.map(({ line, pace }, n) => ({ i, n, line, pace, along })));
  const held = upright ? queue.findIndex(({ i, n }) => n === 1 && letters[i]!.char === '$') : -1;
  if (held >= 0) queue.push(...queue.splice(held, 1));
  // The rest is for the last letter to fill up; the upright of "$" has nothing left to fill.
  const { spans, stops, pace } = turns(queue.map(({ line, pace: own, along }, k) => {
    const last = queue[k - 1];
    const end = last && ([last.line.dots.at(-1)![0] + last.along, last.line.dots.at(-1)![1]] as const);
    return { pace: own, lift: end ? lift(end, [line.dots[0]![0] + along, line.dots[0]![1]], letterSize) : 0 };
  }), held < 0 ? 0.08 : 0);
  const at = (n: number) => Number(n.toFixed(4));
  const strokes = letters.map((_, i) => queue.flatMap((stroke, k) => (stroke.i === i ? [{ ...stroke, from: at(spans[k]![0]), for: at(spans[k]![1]) }] : [])).sort((a, b) => a.n - b.n));
  const words = pieces.map((_, part) => letters.flatMap(({ letter, char, x, y, part: own }, i): Drawn[] => {
    if (own !== part) return [];
    const full = at(Math.max(...strokes[i]!.map((stroke) => stroke.from + stroke.for)));
    const lines = strokes[i]!.map(({ line, from, for: time }) => ({ d: line.d, at: from, for: time, full }));
    const letterIn = (more: string, shape: string, mine: typeof lines) => ({ name: `${char.codePointAt(0)!.toString(36)}${more}`, shape, x: Math.round(x), y: Math.round(y), strokes: mine });
    return char === '$' ? [letterIn('-s', DOLLAR_S, lines.slice(0, 1)), letterIn('', letter.shape, lines.slice(1))] : [letterIn('', letter.shape, lines)];
  }));
  return { words, stops, pace };
}

// ---------------------------------------------------------------------------------------------- strokes over print

export type Gesture = keyof typeof STROKE;
/** The box of the drawing, its usual size on the screen and how far another try differs. */
const BOX: Partial<Record<Gesture, { box: Dot; size: Dot; wild: number }>> = {
  around: { box: [735, 100], size: [900, 110], wild: 0.7 },
  ring: { box: [100, 100], size: [420, 70], wild: 0.7 },
  cross: { box: [100, 100], size: [420, 200], wild: 0.7 },
  tick: { box: [80, 92], size: [80, 92], wild: 0.6 },
};
/** So many different strokes of a kind: two rows next to each other must not look copied. */
const tries = 12;

const random = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32 - 0.5;
};
/** From this turn on (in radians) a bend is a corner. */
const corner = 0.9;
const turn = ([, , c, d]: Curve, [, b]: Curve) => {
  const by = Math.abs(Math.atan2(b[1] - d[1], b[0] - d[0]) - Math.atan2(d[1] - c[1], d[0] - c[0]));
  return Math.min(by, 2 * Math.PI - by);
};
const gestures = new Map<string, { box: string; strokes: { d: string; at: number; press: number }[]; pace: string }>();
/**
 * In short pieces, each with its own width: a slow line is thick, a fast one is thin. The drawing is stretched to the
 * word, and dashes don't work in it: with non-scaling-stroke they are measured in screen pixels.
 */
export function gesture(kind: Gesture, attempt: number) {
  const key = `${kind} ${attempt % tries}`, found = gestures.get(key);
  if (found) return found;
  const { box, size, wild } = BOX[kind] ?? { box: [100, 100], size: [330, 110], wild: 1 }, zigzag = kind.startsWith('through');
  const next = random((attempt % tries) * 7919 + 13), scale = [size[0] / box[0], size[1] / box[1]] as const;
  const curves = STROKE[kind].split('M').filter(Boolean).map((part) => {
    const n = part.match(/-?\d+(\.\d+)?/g)!.map(Number), dots = Array.from({ length: n.length / 2 }, (_, i): Dot => [n[i * 2]!, n[i * 2 + 1]!]);
    // The bends move together with their corner, so the line stays smooth.
    for (let bend = 0; bend < dots.length; bend += 3) {
      const by: Dot = [next() * (zigzag ? 7 : 3) * wild, next() * (zigzag ? 15 : 10) * wild];
      for (const i of [bend - 1, bend, bend + 1]) if (dots[i]) dots[i] = [dots[i]![0] + by[0], dots[i]![1] + by[1]];
    }
    const seen = dots.map(([x, y]): Dot => [x * scale[0], y * scale[1]]);
    return Array.from({ length: (seen.length - 1) / 3 }, (_, i) => seen.slice(i * 3, i * 3 + 4) as unknown as Curve);
  });
  // A sharp corner starts a new stroke that goes on without lifting the pen.
  const runs = curves.flatMap((part) => part.reduce<{ joined: boolean; curves: Curve[] }[]>((all, curve, i) => {
    if (i && turn(part[i - 1]!, curve) <= corner) all.at(-1)!.curves.push(curve);
    else all.push({ joined: i > 0, curves: [curve] });
    return all;
  }, []));
  const strokes = runs.map(({ joined, curves: run }, i) => {
    const long = lineOf(run, 8).length, count = Math.max(3, Math.round(long / (kind === 'tick' ? 14 : kind === 'around' ? 70 : 38)));
    const line = lineOf(run, count * 2), flick = i === runs.length - 1 && kind !== 'holds';
    return { joined, line, count, flick, pace: paceOf(line, 90, flick) };
  });
  const { spans, pace } = turns(strokes.map((stroke, i) => ({
    pace: stroke.pace, lift: i && !stroke.joined ? lift(strokes[i - 1]!.line.dots.at(-1)!, stroke.line.dots[0]!, 90) : 0,
  })), 0);
  const drawn = strokes.flatMap(({ line, count, flick, pace: { speed } }, i) => Array.from({ length: count }, (_, k) => {
    const [a, mid, b] = [line.dots[k * 2]!, line.dots[k * 2 + 1]!, line.dots[k * 2 + 2]!].map(([x, y]): Dot => [x / scale[0], y / scale[1]]) as [Dot, Dot, Dot];
    const near = speed.slice(Math.max(0, k * 2 - 2), k * 2 + 5), pressed = 1.395 - 0.55 * (near.reduce((sum, one) => sum + one) / near.length);
    const share = (k + 0.5) / count, wide = pressed * (flick ? 1 - 0.45 * Math.max(0, (share - 0.8) / 0.2) ** 1.6 : 1);
    const [from, time] = spans[i]!;
    return {
      d: `M${text([a], 2)}Q${text([[2 * mid[0] - (a[0] + b[0]) / 2, 2 * mid[1] - (a[1] + b[1]) / 2], b], 2)}`,
      at: Number((from + (time * k) / count).toFixed(3)), press: Number(wide.toFixed(2)),
    };
  }));
  const made = { box: `0 0 ${box[0]} ${box[1]}`, strokes: drawn, pace };
  gestures.set(key, made);
  return made;
}
