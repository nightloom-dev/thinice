import { expect, test } from 'vitest';
import { gesture, hand, writable } from '../../components/ink/hand.ts';
import { LETTERS, space } from '../../components/ink/letters.ts';
import { inPen, STROKE, usdSmall } from '../../components/ink/pen.ts';
import { fontInk, fontWidth } from './font.ts';

type Dot = [number, number];
const numbers = (part: string) => part.match(/-?\d+(\.\d+)?/g)!.map(Number);
/** The corners of an outline: `M` with absolute numbers, `l` with steps. */
const corners = (shape: string) => [...shape.matchAll(/M([^l]+)l([^zM]+)/g)].flatMap(([, from, steps]) => {
  let [x, y] = numbers(from!) as Dot;
  const n = numbers(steps!), dots: Dot[] = [[x, y]];
  for (let i = 0; i < n.length; i += 2) dots.push([x += n[i]!, y += n[i + 1]!]);
  return dots;
});
/** Dots along the curves that the pen really follows. */
const along = (d: string) => {
  const n = numbers(d), dots: Dot[] = [];
  for (let i = 0; i + 7 < n.length; i += 6) {
    const p = n.slice(i, i + 8);
    for (let k = 0; k <= 10; k++) {
      const t = k / 10, u = 1 - t, at = (o: number) => u ** 3 * p[o]! + 3 * u * u * t * p[o + 2]! + 3 * u * t * t * p[o + 4]! + t ** 3 * p[o + 6]!;
      dots.push([at(0), at(1)]);
    }
  }
  return dots;
};
const drawn = (says: string, ...rest: Parameters<typeof hand> extends [unknown, ...infer More] ? More : never) => hand([says], ...rest).words[0]!;
/** The shares of the drawing after equal steps of time. */
const stops = (pace: string) => numbers(pace.replace('linear', ''));

test('the letters belong to the font on the page: the same widths and the same ink', () => {
  const file = 'public/fonts/nanum-pen.ttf', width = fontWidth(file), ink = fontInk(file);
  const chars = Object.keys(LETTERS);
  expect(chars.length).toBeGreaterThan(80);
  expect(chars.map((char) => [char, Number(LETTERS[char]!.split('|')[0])])).toEqual(chars.map((char) => [char, Math.round(width(char) * 1000)]));
  // The font's box also counts the control points of the curves, so it can be a little larger than the ink.
  for (const char of chars) {
    const dots = corners(LETTERS[char]!.split('|')[1]!), [xs, ys] = [dots.map(([x]) => x), dots.map(([, y]) => -y)];
    const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    expect.soft([char, Math.max(...ink(char).map((side, i) => Math.abs(side - box[i]!))) <= 21]).toEqual([char, true]);
  }
  expect(space).toBe(Math.round(width(' ') * 1000));
});

test('the pen reaches every corner of every letter: nothing appears only at the end', () => {
  // A filled letter is drawn 128 units wide, so half of it is 64. 3 more are less than half a pixel in the largest word.
  for (const char of Object.keys(LETTERS)) {
    const letters = drawn(char), lines = letters.flatMap(({ strokes }) => strokes.flatMap(({ d }) => along(d)));
    const far = Math.max(...corners(LETTERS[char]!.split('|')[1]!).map(([x, y]) => Math.min(...lines.map(([a, b]) => Math.hypot(a - x, b - y)))));
    expect.soft([char, far <= 67 ? 'reached' : Math.round(far)]).toEqual([char, 'reached']);
  }
});

test('a word is written letter by letter, each stroke after the one before it', () => {
  const letters = drawn('$707 back'), strokes = letters.flatMap((letter) => letter.strokes);
  // "$" is two drawings: the "S" is covered by its own outline, so the upright doesn't show through early.
  expect(letters.map(({ x }) => x)).toEqual([...letters.map(({ x }) => x)].sort((a, b) => a - b));
  expect(letters).toHaveLength('$707back'.length + 1);
  // An outline is shared by the same letters and only by them.
  expect(letters.map(({ name }) => name).filter((name, i, all) => all.indexOf(name) === i)).toHaveLength(new Set('$707back').size + 1);
  expect(strokes[0]!.at).toBe(0);
  strokes.slice(1).forEach(({ at }, i) => expect(at).toBeGreaterThanOrEqual(strokes[i]!.at + strokes[i]!.for - 1e-3));
  for (const { strokes: own } of letters) for (const { at, for: time, full } of own) expect(at + time).toBeLessThanOrEqual(full + 1e-3);
  // The last letter still has time to be filled to its outline.
  expect(strokes.at(-1)!.full).toBeLessThan(0.95);
});

test('"upright": the upright of "$" is the last stroke and ends exactly at the end', () => {
  const letters = drawn('$1,980', { upright: true }), strokes = letters.flatMap((letter) => letter.strokes);
  const last = strokes.toSorted((a, b) => a.at - b.at).at(-1)!;
  expect(last).toBe(letters[1]!.strokes[0]);
  expect(last.at + last.for).toBeCloseTo(1, 3);
});

test('a line in parts continues from part to part, each part starts from its own beginning', () => {
  const { words } = hand(['$707', ' back']);
  expect(words.map((letters) => letters.length)).toEqual([5, 4]);
  expect(words[1]![0]!.x).toBe(space);
  expect(words[1]![0]!.strokes[0]!.at).toBeGreaterThan(words[0]!.at(-1)!.strokes.at(-1)!.at);
});

test('a wrapped word goes on where its line begins', () => {
  const letters = drawn('if you', { spots: [[{ from: 0, x: 0, y: 0 }, { from: 3, x: -120, y: 800 }]] });
  expect(letters.map(({ y }) => y)).toEqual([0, 0, 800, 800, 800]);
  expect(letters[2]!.x).toBe(-120);
});

test('the hand knows everything the pen says about money, an unknown letter leaves the whole word to the text', () => {
  const says = [inPen('$1,234.56'), inPen(usdSmall(0.4)), 'under $10,690', '−12%', 'don’t buy it', 'reading the pool', '112 linked wallets hold 6.66%', 'if you sell first'];
  expect(says.filter((line) => !writable([inPen(line)]))).toEqual([]);
  expect(['цена', '$5 ₿', '🧊', '', ' '].filter((line) => writable([line]))).toEqual([]);
});

test('the pen has a pace: from 0 to 1, never back, slower at the ends of a stroke', () => {
  for (const pace of [hand(['$707 back']).pace, ...(Object.keys(STROKE) as (keyof typeof STROKE)[]).map((kind) => gesture(kind, 0).pace)]) {
    const all = stops(pace);
    expect([all[0], all.at(-1)]).toEqual([0, 1]);
    all.slice(1).forEach((stop, i) => expect(stop).toBeGreaterThanOrEqual(all[i]!));
  }
  const line = stops(gesture('cracks', 0).pace), middle = line.length >> 1;
  expect(line[1]!).toBeLessThan(line[middle + 1]! - line[middle]!);
});

test('a stroke over print: twelve different ones of each kind, the same for the same attempt, the pieces go in turn', () => {
  for (const kind of Object.keys(STROKE) as (keyof typeof STROKE)[]) {
    const all = Array.from({ length: 13 }, (_, attempt) => gesture(kind, attempt));
    expect([kind, new Set(all.map(({ strokes }) => strokes[0]!.d)).size]).toEqual([kind, 12]);
    expect(all[12]).toBe(all[0]);
    for (const { strokes } of all) {
      const turns = strokes.map(({ at }) => at);
      expect([turns[0], turns.at(-1)! < 1]).toEqual([0, true]);
      turns.slice(1).forEach((at, i) => expect(at).toBeGreaterThan(turns[i]!));
      for (const { press } of strokes) expect(Math.abs(press - 0.95)).toBeLessThan(0.51);
    }
  }
});
