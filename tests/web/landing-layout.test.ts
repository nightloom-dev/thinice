import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { covered, digit, hang, layout, type Measure, type Measured } from '../../components/landing/layout.ts';
import type { Step } from '../../components/landing/model.ts';
import { fontWidth } from './font';

const besley = fontWidth('public/fonts/besley-800.ttf'), nanum = fontWidth('public/fonts/nanum-pen.ttf');
/** As on the page: print has a letter spacing of −0.03em. */
const measure: Measure = (text, font) => (font === 'pen' ? nanum(text) : besley(text) - 0.03 * text.length);

const dollar = { lean: 0.158, reach: 0.12, ink: 0.061 };
/**
 * Sizes of the first screen in 1280×720, 1200×800, 390×844, 375×812 and 320×568 windows and in portrait 1024×1366
 * and 1440×2560.
 */
const desktop: Measured = { width: 1195, edge: 42.6, hero: 648, sum: 185.6, level: 374, window: 720, narrow: false, portrait: false, still: false, tip: { x: 485, y: 346, em: 359, ...dollar } };
const laptop: Measured = { width: 1120, edge: 40, hero: 728, sum: 174, level: 416, window: 800, narrow: false, portrait: false, still: false, tip: { x: 454.7, y: 327.7, em: 336.9, ...dollar } };
const phone: Measured = { width: 350, edge: 20, hero: 780, sum: 96, level: 506, window: 844, narrow: true, portrait: true, still: false, tip: { x: 40.7, y: 373, em: 176.7, ...dollar } };
const small: Measured = { width: 335, edge: 20, hero: 748, sum: 96, level: 487, window: 812, narrow: true, portrait: true, still: false, tip: { x: 39.1, y: 358.7, em: 170, ...dollar } };
const least: Measured = { width: 280, edge: 20, hero: 504, sum: 96, level: 341, window: 568, narrow: true, portrait: true, still: false, tip: { x: 32.9, y: 298.4, em: 142.8, ...dollar } };
const tablet: Measured = { width: 956, edge: 34.1, hero: 1294, sum: 148.5, level: 710, window: 1366, narrow: false, portrait: true, still: false, tip: { x: 107, y: 951, em: 464, ...dollar } };
const monitor: Measured = { width: 1344, edge: 48, hero: 2488, sum: 208.8, level: 1331, window: 2560, narrow: false, portrait: true, still: false, tip: { x: 150.4, y: 1325, em: 652.6, ...dollar } };

const steps = (...pairs: [sold: number, usd: number][]): Step[] => pairs.map(([sold, usd]) => ({ sold, usd }));
const lofi = steps([84, 1507], [87, 1110], [91, 644], [95, 379], [103, 120], [112, 19]);
const pair = steps([1, 1100], [2, 707]);
const groups: [string, Step[]][] = [['LOFI', lofi], ['group of two', pair], ['tiny first dump', steps([1, 1990], [2, 1000], [3, 950])]];
const fall = (page: Measured, sold: Step[]) => layout(page, 2_000, sold, measure)!;

/** Phrase k is next to dump k. */
const names = ['Alerts', 'Holders', 'X posts', 'Bad price', 'Agents'];

interface Box { left: number; top: number; width: number; height: number }
const overlap = (a: Box, b: Box) => a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
/** Distance from a point to the nearest place of a rectangle. */
const away = ({ left, top, width, height }: Box, x: number, y: number) =>
  Math.hypot(Math.max(left - x, 0, x - left - width), Math.max(top - y, 0, y - top - height));

describe.each([['1280 px', desktop], ['1200 px', laptop], ['390 px', phone], ['375 px', small], ['320 px', least], ['1024×1366', tablet], ['1440×2560', monitor]])('fall, %s', (_, page) => {
  describe.each(groups)('%s', (_name, sold) => {
    const g = fall(page, sold);

    test('height is proportional to dollars, a dot is at the amount before its own sale', () => {
      const before = [2_000, ...sold.map((s) => s.usd)];
      g.dots.forEach((dot, k) => expect(dot.y).toBeCloseTo(g.top + (2_000 - before[k]!) * g.pxPerUsd, 6));
      expect(g.end).toBeCloseTo(g.top + (2_000 - before.at(-1)!) * g.pxPerUsd, 6);
      // A dot shows how many wallets sell at this step: together they are as many as in the group.
      expect(g.dots.map((dot) => dot.label.startsWith('+'))).toEqual(sold.map((_, k) => k > 0));
      expect(g.dots.reduce((sum, dot) => sum + Number(dot.label), 0)).toBe(sold.at(-1)!.sold);
    });

    test('the line and the dots go down and to the right, the dots are on the line and inside the page width, the end of the line is at the edge of the window', () => {
      g.dots.forEach((dot, k) => {
        const next = g.dots[k + 1] ?? { x: Infinity, y: g.end };
        expect(next.x).toBeGreaterThan(dot.x);
        expect(next.y).toBeGreaterThan(dot.y);
        expect(dot.x - dot.r).toBeGreaterThanOrEqual(0);
        expect(dot.x + dot.r).toBeLessThanOrEqual(page.width);
        expect(g.points.some(([x, y]) => Math.hypot(x - dot.x, y - dot.y) < 0.01)).toBe(true);
      });
      g.points.slice(1).forEach(([x, y], i) => {
        expect(x).toBeGreaterThanOrEqual(g.points[i]![0] - 1e-6);
        expect(y).toBeGreaterThanOrEqual(g.points[i]![1] - 1e-6);
      });
      expect(g.points.at(-1)![0]).toBeGreaterThanOrEqual(page.width + page.edge);
      expect(g.d).toMatch(/^M[\d.]+ [\d.]+(?:[LC][\d. ]+)+$/);
    });

    test('phrases and the caption do not overlap each other, the dots or the line and stay inside the edge', () => {
      const boxes: Box[] = [g.note, ...g.phrases];
      boxes.forEach((box, i) => {
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.left + box.width).toBeLessThanOrEqual(page.width + 1e-6);
        boxes.slice(i + 1).forEach((other) => expect(overlap(box, other)).toBe(false));
        g.dots.forEach((dot) => expect(away(box, dot.x, dot.y)).toBeGreaterThan(dot.r));
        g.points.forEach(([x, y]) => expect(away(box, x, y)).toBeGreaterThan(g.stroke / 2));
      });
    });

    test('the words have enough space: the frame is at least as wide as the print and the edit', () => {
      for (const { way, plain, struck, truth, size, pen, indent, width } of g.phrases) {
        const parts = plain ? [plain, struck.join(' ')] : struck, print = (text: string) => measure(text, 'print') * size, said = measure(truth, 'pen') * pen;
        const needs = way === 'row' ? print(parts.join(' ')) + said : Math.max(...(way === 'tall' ? parts : [parts.join(' ')]).map(print), indent + said);
        expect(width).toBeGreaterThanOrEqual(needs - 1e-6);
      }
    });

    test('the large amount on its way down does not cover a phrase that is already visible', () => {
      for (let y = page.hero; y <= g.end; y++) {
        const { from, to } = g.endAt(y), sum: Box = { left: from, top: y + hang, width: to - from, height: page.sum * 0.8 };
        for (const phrase of g.phrases) {
          const height = phrase.height - Math.max(0, covered(phrase, y));
          if (height > 0) expect(overlap(sum, { ...phrase, height }), `${phrase.struck.join(' ')} at height ${y}`).toBe(false);
        }
      }
    });

    test('the amount at the end of the line equals its height, and the line gets longer with it', () => {
      const before = [2_000, ...sold.map((s) => s.usd)];
      g.dots.forEach((dot, k) => {
        const at = g.endAt(dot.y);
        expect(at.sumUsd).toBeCloseTo(before[k]!, 6);
        expect(at.x).toBeCloseTo(dot.x, 0);
      });
      expect(g.endAt(g.end).sumUsd).toBeCloseTo(before.at(-1)!, 6);
      for (let y = page.hero; y < g.end; y += 10) expect(g.endAt(y + 10).length).toBeGreaterThan(g.endAt(y).length + 9.9);
      expect(g.length).toBeGreaterThan(g.endAt(g.end).length);
    });

    test('a phrase is crossed out by the seller at the start of its dump: while it is in the window, fully open, and before the next seller', () => {
      g.phrases.slice(0, -1).forEach((phrase) => {
        const { name, top, height, crossedAt } = phrase, k = names.indexOf(name!), onScreen = page.level + top - crossedAt;
        expect(crossedAt).toBeGreaterThanOrEqual(g.dots[k]!.y);
        // The last seller has no phrase of its own: the previous one may go down to the end of the line.
        expect(crossedAt).toBeLessThan(k === sold.length - 2 ? g.end : g.dots[k + 1]!.y);
        expect(covered(phrase, crossedAt)).toBeLessThanOrEqual(0);
        expect(onScreen).toBeGreaterThanOrEqual(0);
        expect(onScreen + height).toBeLessThanOrEqual(page.window);
      });
      expect(g.phrases.at(-1)!.crossedAt).toBe(g.end - 1);
    });

    test('a waiting phrase opens from top to bottom after the amount and closes back, the others are always visible', () => {
      for (const phrase of g.phrases) {
        const from = covered(phrase, page.hero), to = covered(phrase, g.end - 1);
        expect(to).toBeLessThanOrEqual(0);
        if (!phrase.waits) expect(from).toBeLessThanOrEqual(0);
        else {
          expect(from).toBeGreaterThanOrEqual(phrase.height);
          const half = phrase.top + phrase.height / 2 - hang + 12;
          expect(covered(phrase, half)).toBeCloseTo(phrase.height / 2, 6);
        }
      }
    });
  });

  test('LOFI: all six phrases and our edits to them', () => {
    expect(fall(page, lofi).phrases.map((p) => [p.name, [p.plain, ...p.struck].filter(Boolean).join(' '), p.truth])).toEqual([
      ['Alerts', 'HODL', '84 of 112 sold'], ['Holders', 'You’re early', 'last'], ['X posts', 'Trust me, bro', 'fact-checked'],
      ['Bad price', 'Buy the dip', 'cancelled'], ['Agents', 'Let AI trade', 'ask us first'], [undefined, '100x', '0.01x'],
    ]);
  });

  test("the counter at 'HODL' has enough space at every step", () => {
    const { pen, size, way, width, struck } = fall(page, lofi).phrases[0]!;
    for (const { sold } of lofi) {
      const said = pen * (String(sold).length * digit + measure(' of 112 sold', 'pen'));
      expect(said + (way === 'row' ? measure(struck[0]!, 'print') * size : 0)).toBeLessThanOrEqual(width + 1e-6);
    }
    for (const c of '0123456789') expect(measure(c, 'pen')).toBeLessThanOrEqual(digit);
  });

  test("fewer steps, fewer phrases; '100x' is always at the end", () => {
    expect(fall(page, pair).phrases.map((p) => p.truth)).toEqual(['1 of 2 sold', '0.35x']);
    expect(fall(page, steps([2, 900])).phrases.map((p) => p.struck)).toEqual([['100x']]);
    for (const sold of [lofi, pair]) expect(fall(page, sold).phrases.at(-1)!.top).toBeGreaterThan(fall(page, sold).end);
  });

  test('a dump without enough space has no phrase next to it, the others are in place', () => {
    const g = fall(page, steps([1, 1100], [2, 1090], [3, 700]));
    expect(g.phrases.map((p) => p.struck[0])).toEqual(['HODL', '100x']);
    expect(g.phrases.every((p) => p.size >= g.lead)).toBe(true);
  });

  test('a dot fits its number and grows with the square root of what was sold at the step', () => {
    const { dots } = fall(page, lofi);
    expect(dots.map((dot) => dot.label)).toEqual(['84', '+3', '+4', '+4', '+8', '+9']);
    dots.forEach((dot) => expect(dot.r).toBeGreaterThan((measure(dot.label, 'print') * 20) / 2 + 4));
    expect(Math.max(...dots.map((dot) => dot.r))).toBe(dots[0]!.r);
    const [third, rest] = fall(page, steps([5, 1500], [15, 900])).dots;
    expect(rest!.r / third!.r).toBeCloseTo(Math.sqrt(2), 6);
  });
});

describe.each([['1280×720', desktop], ['1200×800', laptop], ['390×844', phone], ['375×812', small], ['320×568', least], ['1024×1366', tablet], ['1440×2560', monitor]])('without motion, %s', (_, page) => {
  test.each([...groups, ['one wallet', steps([2, 900])]] as typeof groups)('%s: both amounts, the caption and the phrases do not overlap each other, the dots or the line', (_name, sold) => {
    const g = fall({ ...page, still: true }, sold), put = g.put!, rest = g.endAt(g.end);
    expect(put.width).toBeCloseTo(measure('$2,000 in', 'pen') * put.size, 6);
    expect(put.left + put.width).toBeLessThanOrEqual(page.width);
    g.dots.forEach((dot) => expect(away(put, dot.x, dot.y)).toBeGreaterThan(dot.r));
    g.points.forEach(([x, y]) => expect(away(put, x, y)).toBeGreaterThan(g.stroke / 2));
    const boxes: Box[] = [put, { left: rest.from, top: g.end + hang, width: rest.to - rest.from, height: page.sum * 0.8 }, g.note, ...g.phrases];
    boxes.forEach((box, i) => boxes.slice(i + 1).forEach((other) => expect(overlap(box, other)).toBe(false)));
  });

  test('LOFI: the invested amount does not push phrases out', () => {
    const texts = (still: boolean) => fall({ ...page, still }, lofi).phrases.map((p) => p.truth);
    expect(texts(true)).toEqual(texts(false));
  });
});

test('the last phrase is next to the remainder, on a phone under it, and its space is accounted for', () => {
  const wide = fall(desktop, lofi), small = fall(phone, lofi), last = small.phrases.at(-1)!;
  expect(wide.below).toBe(0);
  expect(last.top).toBeGreaterThan(small.end + phone.sum * 0.8);
  expect(small.below).toBeGreaterThanOrEqual(last.height);
});

test('the height of the fall in CSS equals the computed one: the space is reserved before the script', () => {
  const css = readFileSync('components/landing/fall.css', 'utf8');
  for (const page of [desktop, phone]) {
    const { end } = fall(page, lofi);
    expect(css).toContain(`height: calc(${Math.round(end - page.hero)}px + ${hang}px + var(--sum) * .8)`);
  }
  const [, share, rest] = css.match(/padding-bottom: min\(([\d.]+)vw \+ ([\d.]+)px/)!;
  expect(Math.abs(fall(phone, lofi).below - 3.9 * Number(share) - Number(rest))).toBeLessThan(1);
  // And up to the same window width at which the phrase is under the remainder. On a phone the first screen grows
  // with the width.
  const below = (screen: number) => {
    const by = screen / 390, { x, y, em } = phone.tip;
    return fall({ ...phone, width: screen - 40, tip: { ...phone.tip, x: x * by, y: y * by, em: em * by } }, lofi).below;
  };
  const widest = Number(css.match(/max-width: (\d+)px\) \{\s*\.drop \{ padding-bottom/)![1]);
  expect(below(widest)).toBeGreaterThan(0);
  expect(below(widest + 1)).toBe(0);
});

test("remainder to invested: two significant digits, not less than '0.01x'", () => {
  const truth = (usd: number) => fall(desktop, steps([2, usd])).phrases.at(-1)!.truth;
  expect([1, 19, 109, 707, 1_900].map(truth)).toEqual(['0.01x', '0.01x', '0.055x', '0.35x', '0.95x']);
});

test('there is no group or it takes nothing away: nothing to draw', () => {
  expect(layout(desktop, 2_000, [], measure)).toBeNull();
  expect(layout(desktop, 2_000, steps([2, 2_000]), measure)).toBeNull();
});
