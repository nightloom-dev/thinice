import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { byHour, start } from '../../components/ink/candles.ts';
import { Chart, lastStep } from '../../components/ink/chart.tsx';
import { penWidth, printWidth } from '../../components/ink/marks.tsx';
import { usd, usdSmall } from '../../components/ink/pen.ts';
import { inTurn, runScenario, type ScenarioEvent, steps } from '../../components/token-screen/scenario.ts';
import { buy, priceDropPct, priceRisePct } from '../../lib/curve.ts';
import type { Candle, Curves } from '../../src/contracts';
import { text } from './text';

// Pool x·y=k: $100k against 1M coins, the price is $0.1.
const curves: Curves = {
  coinType: '0x2::a::A',
  buy: [500, 1_000, 5_000, 20_000].map((usd) => ({ usd, tokens: (1e6 * usd) / (1e5 + usd) })),
  sell: [1_000, 10_000, 100_000, 300_000].map((tokens) => ({ tokens, usd: (1e5 * tokens) / (1e6 + tokens) })),
  feePct: 0,
  stamp: { source: 'Cetus', at: '2026-12-22T14:00:00Z' },
};
const candles: Candle[] = Array.from({ length: 168 }, (_, i) => ({
  at: new Date(Date.UTC(2026, 11, 15, i)).toISOString(),
  open: 0.1, high: 0.11, low: 0.09, close: i % 2 ? 0.1 : 0.105, volumeUsd: 100 + i,
}));
const seller = (id: string, title: string, pen: string, tokens: number): ScenarioEvent => ({ id, kind: 'sell', title, pen, tokens });
const linked = seller('linked-1', '14 linked wallets sell', '14 linked wallets', 67_000);
const holder = seller('holder', 'The largest holder sells', 'the largest holder', 50_000);
const creator = seller('creator', 'The creator’s 10 wallets sell', 'the creator’s 10 wallets', 33_000);
/** Ready outcomes: who sells before you. */
const outcomes = { you: [], group: [linked], holder: [holder], all: [linked, holder, creator] };

interface Over { curves?: Curves; candles?: Candle[] | undefined; amountUsd?: number; before?: ScenarioEvent[]; limit?: number; more?: boolean }
/** `limit` is a price bound beyond the grid instead of a computed one: the curve tests cover the bound itself. */
const run = ({ before = [linked], amountUsd = 2_000, limit, more, ...over }: Over = {}) => {
  const scenario = runScenario({ curves: over.curves ?? curves, amountUsd, events: before, at: inTurn(before.map((e) => e.id), lastStep), sellAt: lastStep, more, quoted: () => undefined });
  return limit === undefined ? scenario : { ...scenario, frames: scenario.frames.map((f) => (f.atMost ? { ...f, price: limit } : f)) };
};
const chart = (over: Over = {}, width = 1200) => {
  const { before = [linked] } = over;
  const liquidity = { entry: {}, stamp: curves.stamp, candles: 'candles' in over ? over.candles : candles } as Parameters<typeof Chart>[0]['liquidity'];
  return html(<Chart liquidity={liquidity} curves={over.curves ?? curves} scenario={run(over)} events={before} at={inTurn(before.map((e) => e.id), lastStep)} sellAt={lastStep} width={width} />);
};
/** Candle bodies: left edge and width. */
const bodies = (markup: string) => [...markup.matchAll(/<path class="ti-candle(?: ti-candle-down)?" d="([^"]*)"/g)]
  .flatMap((m) => [...m[1]!.matchAll(/M([\d.-]+) [\d.-]+h([\d.]+)v/g)].map((b) => ({ x: Number(b[1]), w: Number(b[2]) })))
  .sort((a, b) => a.x - b.x);
/** Captions in pen: words and position. */
const notes = (markup: string) => [...markup.matchAll(/ti-chart-note" style="left:([\d.]+)px;top:([\d.]+)px;font-size:(\d+)px"[^>]*>(.*?)<\/p>/gs)].map(([, left, top, size, inner]) => {
  const words = inner!.replace(/<[^>]+>/g, '');
  const w = Math.max(...words.split('\n').map((line) => (line === 'Not checked' ? printWidth(line) : penWidth(line, Number(size)))));
  return { words, x: Number(left), y: Number(top), w, h: words.split('\n').length * Number(size) * 0.8 };
});
const wordsOf = (markup: string) => notes(markup).map((n) => n.words).join(' | ');
/** Points of the price line: from "now" to your sale. */
const line = (markup: string) => markup.match(/<path class="ti-stroke ti-stroke-pen" d="([^"]*)"/)![1]!.match(/[MLCQS]/g)!.length;
const rings = (markup: string) => markup.match(/ti-stroke-ring/g)?.length ?? 0;
/** The stroke over the orders that will be taken before you. */
const taken = (markup: string) => [...markup.matchAll(/ti-stroke-hatch" d="([^"]*)"/g)].some((m) => /^M\d+ [\d.]+L120\d /.test(m[1]!));
const rows = (markup: string) => [...markup.matchAll(/<tr><th scope="row">.*?<\/th><td>(.*?)<\/td><td>(.*?)<\/td><\/tr>/g)].map(([, what, price]) => ({ what, price }));

test('step prices are percentages from the curves relative to P0', () => {
  const [bought, back, sold, out] = steps(curves, 2_000, 67_000, 0.1);
  expect(bought).toBeCloseTo(0.1 * (1 + priceRisePct(curves, 2_000)! / 100), 12);
  expect(back).toBe(0.1);
  expect(sold).toBeCloseTo(0.1 * (1 - priceDropPct(curves, 67_000)! / 100), 12);
  expect(out).toBeCloseTo(0.1 * (1 - priceDropPct(curves, 67_000 + buy(curves, 2_000)!)! / 100), 12);
  expect(steps(curves, 2_000, 0, 0.1)[2]).toBeUndefined();
});

test('candles, pool depth and step captions: the buy, their sale, your sale with an amount', () => {
  const markup = chart();
  expect(bodies(markup).length).toBeGreaterThan(12);
  expect(text(markup)).toContain('Money in the pool');
  expect(taken(markup)).toBe(true);
  expect(wordsOf(markup)).toContain('you buy');
  expect(wordsOf(markup)).toContain('14 linked wallets');
  expect(wordsOf(markup)).toContain(`you sell, ${usd(run().exitUsd!)}`);
  expect(rings(markup)).toBe(1);
  expect(markup).not.toMatch(/NaN|Infinity/);
});

test("'You sell first': nobody sells before you, the pool depth is not hatched", () => {
  const markup = chart({ before: outcomes.you });
  expect(notes(markup)).toHaveLength(2);
  expect(wordsOf(markup)).not.toContain('linked');
  expect(taken(markup)).toBe(false);
});

test('hours are merged, a candle is at least 3 px wide, on a phone too', () => {
  for (const [width, most] of [[335, 9], [760, 18], [1200, 26]] as const) {
    const drawn = bodies(chart({}, width));
    expect(drawn.length).toBeGreaterThan(1);
    expect(drawn.length).toBeLessThanOrEqual(most);
    for (const b of drawn) expect(b.w).toBeGreaterThanOrEqual(3);
  }
});

test('hours without trades keep their place: the same slots as with a trade every hour', () => {
  const sparse = candles.filter((_, i) => i % 7 === 3 || i === candles.length - 1);
  for (const width of [335, 760, 1200]) expect(bodies(chart({ candles: sparse }, width)).map((b) => b.x)).toEqual(bodies(chart({}, width)).map((b) => b.x));
});

describe('byHour', () => {
  const at = (hour: number) => new Date(Date.UTC(2026, 11, 31, hour)).toISOString();
  const trade = (hour: number, open: number, close: number): Candle => ({ at: at(hour), open, high: 9, low: 1, close, volumeUsd: 5 });
  const list = [trade(3, 4, 2), trade(6, 2, 3)];
  const told = (hours: number, now: string) => byHour(list, hours, now).map((c) => [c.at.slice(11, 13), c.open, c.close]);

  test('without trades the price holds, up to the hour of the report; nothing is made up before the first trade', () => {
    expect(told(48, '2026-12-31T08:52:00Z')).toEqual([['03', 4, 2], ['04', 2, 2], ['05', 2, 2], ['06', 2, 3], ['07', 3, 3], ['08', 3, 3]]);
    expect(byHour(list, 48, at(8))[1]).toEqual({ at: at(4), open: 2, high: 2, low: 2, close: 2, volumeUsd: 0 });
  });

  test('the period can start in the middle of a pause or after the last trade', () => {
    expect(told(4, at(8))).toEqual([['05', 2, 2], ['06', 2, 3], ['07', 3, 3], ['08', 3, 3]]);
    expect(told(2, at(23))).toEqual([['22', 3, 3], ['23', 3, 3]]);
  });

  test('a report older than the last candle does not cut it off; no candles, no hours', () => {
    expect(told(2, at(1))).toEqual([['05', 2, 2], ['06', 2, 3]]);
    expect(byHour([], 48, at(1))).toEqual([]);
  });
});

test("no candles: 'Not checked' on the left, prices in percent of 'now'", () => {
  const markup = chart({ candles: undefined });
  expect(text(markup)).toContain('Price history: Not checked');
  expect(bodies(markup)).toHaveLength(0);
  expect(rings(markup)).toBe(1);
  expect(rows(markup)[0]).toEqual({ what: 'you buy', price: `+${priceRisePct(curves, 2_000)!.toFixed(1)}%` });
});

test('beyond the grid priceDropPct = null: the line goes to the sale, the price and the amount are upper bounds, a bound has no percentage', () => {
  const far = [{ ...linked, tokens: 299_000 }];
  expect(priceDropPct(curves, 299_000 + buy(curves, 2_000)!)).toBeNull();
  expect(steps(curves, 2_000, 299_000, 0.1)[3]).toBeGreaterThan(0);
  const markup = chart({ before: far });
  expect(rings(markup)).toBe(1);
  expect(line(markup)).toBe(line(chart()));
  expect(rows(markup).at(-1)!.price).toMatch(/^under \$0\.0/);
  expect(wordsOf(markup)).toMatch(/you sell, under \$\d/);
  expect(rows(chart({ before: far, candles: undefined })).at(-1)!.price).toMatch(/^−\d+\.\d% or worse$/);
  // The second seller is already beyond the grid, and so is the price before it: it has no percentage, the first one
  // has "at least".
  const words = notes(chart({ candles: undefined, before: [{ ...linked, pen: 'the group', tokens: 310_000 }, { ...holder, pen: 'a whale' }] })).map((n) => n.words.replaceAll('\n', ' '));
  expect(words).toContainEqual(expect.stringMatching(/^the group .*% or worse$/));
  expect(words).toContain('a whale sells');
});

test("wallets are not fully checked: the amount has 'under', while the prices inside the grid are the same as for the named sellers", () => {
  const markup = chart({ more: true });
  expect(wordsOf(markup)).toMatch(/you sell, under \$\d/);
  expect(rows(markup).map((r) => r.price)).toEqual(rows(chart()).map((r) => r.price));
  expect(rows(chart({ more: true, candles: undefined })).map((r) => r.price).join()).not.toContain('or worse');
});

test("a bound beyond the grid is rounded up: 'under' and 'or worse' do not promise more than was computed", () => {
  const dollars = start(candles).price;
  expect([dollars(0.0123412), dollars(0.0123412, true), dollars(0.01234, true)]).toEqual(['$0.01234', '$0.01235', '$0.01234']);
  const percents = start(undefined).price;
  expect([percents(15.44), percents(15.44, true), percents(15.5, true)]).toEqual(['−84.6%', '−84.5%', '−84.5%']);

  // Rounding to the nearest would give "$0.07054" and "−29.5%". The price "now" is $0.1.
  const far = { before: [{ ...linked, tokens: 310_000 }], limit: 0.70543 };
  expect(rows(chart(far)).at(-1)!.price).toBe('under $0.07055');
  expect(rows(chart({ ...far, candles: undefined })).at(-1)!.price).toBe('−29.4% or worse');
});

test("the bound is above the price of the previous step: the line does not rise from a sale, the seller has no '+%', the table has the bound itself", () => {
  // The first one takes the price to the end of the grid, the second one goes beyond it.
  const over = { before: [{ ...linked, tokens: 289_000 }, { ...holder, tokens: 20_000 }], limit: 0.70543, candles: undefined };
  const { frames } = run(over);
  const past = frames.findIndex((f) => f.atMost);
  expect(frames[past - 1]!.price).toBeLessThan(over.limit);
  const markup = chart(over);
  // Ends of the line segments by step: the first point is "now". The hand is shaky: adjacent steps differ by up to 8
  // px.
  const ends = markup.match(/<path class="ti-stroke ti-stroke-pen" d="([^"]*)"/)![1]!.split('C').slice(1).map((part) => Number(part.trim().split(' ').at(-1)));
  expect(ends).toHaveLength(12);
  expect(ends[past - 1]! - ends[past]!).toBeLessThanOrEqual(8);
  expect(wordsOf(markup)).not.toContain('+');
  expect(rows(markup)[past]!.price).toBe('−29.4% or worse');
});

test('flat tail of B: only the rise from the buy is missing, the line goes on from the previous price', () => {
  const flat: Curves = { ...curves, buy: [{ usd: 500, tokens: 4_000 }, { usd: 1_000, tokens: 4_000 }, { usd: 20_000, tokens: 4_000 }] };
  expect(priceRisePct(flat, 20_000)).toBeNull();
  const markup = chart({ curves: flat, amountUsd: 20_000 });
  expect(wordsOf(markup)).not.toContain('you buy');
  expect(rows(markup)[0]!.price).toBe('Not checked');
  expect(rings(markup)).toBe(1);
  // From "now" straight to the returned price: one point fewer.
  expect(line(markup)).toBe(line(chart()) - 1);
});

test("the amount is 'Not checked' only when it was not computed", () => {
  expect(text(chart())).not.toContain('Not checked');
  const markup = chart({ before: [{ ...holder, tokens: NaN }] });
  expect(notes(markup)[0]!.words).toBe('you sell\nNot checked');
  expect(markup).toMatch(/aria-label="[^"]*you sell, Not checked/);
});

test('every outcome has its own amount on the chart, and the more is sold before you the smaller it is', () => {
  const sums = Object.values(outcomes).map((before) => {
    const { exitUsd } = run({ before });
    expect(wordsOf(chart({ before }))).toContain(`you sell, ${usd(exitUsd!)}`);
    return exitUsd!;
  });
  const [you, group, one, all] = sums as [number, number, number, number];
  expect(you).toBeGreaterThan(one);
  expect(one).toBeGreaterThan(group);
  expect(group).toBeGreaterThan(all);
});

describe.each([335, 1200])('width %i', (width) => {
  // Almost nothing is sold: the line is flat and the captions are close together, the worst case.
  const close = outcomes.all.map((e) => ({ ...e, tokens: 1 }));
  test.each([['different prices', outcomes.all], ['all at the same price', close]])('captions do not overlap and do not go outside the chart: %s', (_, before) => {
    const drawn = notes(chart({ before }, width));
    expect(drawn.length).toBeGreaterThanOrEqual(2);
    for (const [i, a] of drawn.entries()) {
      expect(a.x).toBeGreaterThanOrEqual(0);
      expect(a.x + a.w).toBeLessThanOrEqual(width);
      expect(a.y).toBeGreaterThanOrEqual(0);
      for (const b of drawn.slice(i + 1)) {
        expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${a.words} / ${b.words}`).toBe(true);
      }
    }
  });
});

test.each([335, 619, 620, 999, 1200])('your own sale is captioned in full at width %i', (width) => {
  const unknown = [{ ...holder, tokens: NaN }];
  for (const over of [{ before: unknown }, { amountUsd: 19_990, before: outcomes.you }, { amountUsd: 0.4, before: outcomes.you }]) {
    const [sale] = notes(chart(over, width));
    expect(sale!.words.replaceAll('\n', ' ')).toBe(over.amountUsd ? `you sell, ${usdSmall(run(over).exitUsd!)}` : 'you sell Not checked');
    expect(sale!.x + sale!.w).toBeLessThanOrEqual(width);
  }
});

describe('captions and the price line', () => {
  /**
   * The curve `M… C…` as points denser than a pixel: a caption is compared with the line itself, not with its
   * corners.
   */
  const spots = (d: string) => {
    const n = [...d.matchAll(/-?[\d.]+/g)].map(Number);
    const found: { x: number; y: number }[] = [];
    for (let i = 0; i + 8 <= n.length; i += 6) {
      for (let t = 0; t <= 1; t += 0.005) {
        const at = (k: number) => (1 - t) ** 3 * n[i + k]! + 3 * (1 - t) ** 2 * t * n[i + k + 2]! + 3 * (1 - t) * t * t * n[i + k + 4]! + t ** 3 * n[i + k + 6]!;
        found.push({ x: at(0), y: at(1) });
      }
    }
    return found;
  };
  const strokes = (markup: string) => [...markup.matchAll(/ti-stroke-(?:pen|hatch)" d="([^"]*)"/g)].map((m) => m[1]!);
  // A grid down to a 99% fall.
  const deep = { ...curves, sell: Array.from({ length: 200 }, (_, i) => 1_000 * 1.05 ** i).map((tokens) => ({ tokens, usd: (1e5 * tokens) / (1e6 + tokens) })) };
  const cases = [335, 1120, 1200].flatMap((width) => [7, 50, 99].flatMap((drop) => ([
    ['ready outcome', undefined, lastStep], ['own, 14 h and 24 h', { 'linked-1': 6 }, lastStep], ['own, two sellers', { 'linked-1': 3, holder: 6 }, lastStep],
  ] as const).map(([name, at, sellAt]) => ({ width, drop, name, at, sellAt }))));

  test.each(cases)('$width px, a $drop% fall, $name: they do not touch the line, a callout does not run along it', ({ width, drop, at, sellAt }) => {
    const group = seller('linked-1', '390 linked wallets sell', '390 linked wallets', 1e6 * (1 / Math.sqrt(1 - drop / 100) - 1));
    const events = at && 'holder' in at ? [group, holder] : [group];
    const steps = at ?? inTurn(['linked-1'], lastStep);
    const scenario = runScenario({ curves: deep, amountUsd: 1_000, events, at: steps, sellAt, quoted: () => undefined });
    const markup = html(<Chart liquidity={{ entry: {}, stamp: curves.stamp, candles } as unknown as Parameters<typeof Chart>[0]['liquidity']}
      curves={deep} scenario={scenario} events={events} at={steps} sellAt={sellAt} width={width} onMove={at && (() => {})} />);
    const price = strokes(markup).filter((d) => /^M[^MLQ]*C/.test(d)).flatMap(spots);
    expect(price.length).toBeGreaterThan(200);
    const placed = notes(markup);
    for (const words of ['390 linked wallets', 'you sell, ']) expect(placed.filter((n) => n.words.replaceAll('\n', ' ').startsWith(words))).toHaveLength(1);
    for (const n of placed) {
      expect(price.filter((p) => p.x > n.x && p.x < n.x + n.w && p.y > n.y && p.y < n.y + n.h), n.words).toEqual([]);
    }
    // The start and the middle of a callout (its last third is supposed to reach the line).
    const leaders = strokes(markup).filter((d) => d.includes('Q')).flatMap((d) => [...d.matchAll(/M([\d.]+) ([\d.]+)Q[\d.-]+ [\d.-]+ ([\d.]+) ([\d.]+)/g)]).map((m) => m.slice(1).map(Number));
    for (const [x0, y0, x1, y1] of leaders) {
      for (const t of [0, 1 / 3]) {
        const [x, y] = [x0! + (x1! - x0!) * t, y0! + (y1! - y0!) * t];
        expect(Math.min(...price.map((p) => Math.hypot(p.x - x, p.y - y)))).toBeGreaterThan(8);
      }
    }
  });

  test.each([335, 1120, 1200].flatMap((width) => [7, 50, 99].map((drop) => ({ width, drop }))))('$width px, a $drop% fall: no short strokes across the line', ({ width, drop }) => {
    const group = seller('linked-1', '390 linked wallets sell', '390 linked wallets', 1e6 * (1 / Math.sqrt(1 - drop / 100) - 1));
    for (const d of strokes(chart({ curves: deep, before: [group] }, width))) {
      const n = [...d.matchAll(/-?[\d.]+/g)].map(Number);
      const end = /l[^A-Za-z]*$/.test(d) ? [n[0]! + n.at(-2)!, n[1]! + n.at(-1)!] : n.slice(-2);
      expect(Math.hypot(end[0]! - n[0]!, end[1]! - n[1]!), d).toBeGreaterThan(40);
    }
  });

  // The post screen: 335 px is the chart on a 375 phone.
  test.each([335, 1120, 1195].flatMap((width) => [7, 50, 99].map((drop) => ({ width, drop }))))('$width px, a $drop% fall: your own sale is captioned at its point', ({ width, drop }) => {
    const group = seller('linked-1', '390 linked wallets sell', '390 linked wallets', 1e6 * (1 / Math.sqrt(1 - drop / 100) - 1));
    const markup = chart({ curves: deep, before: [group] }, width);
    const [sale] = notes(markup);
    expect(sale!.words.replace('\n', ' ')).toMatch(/^you sell, (under )?\$[\d,]+$/);
    const [x, y] = markup.match(/ti-stroke-pen" d="[^"]* ([\d.]+) ([\d.]+)"/)!.slice(1).map(Number) as [number, number];
    const gap = (at: number, from: number, size: number) => Math.max(from - at, 0, at - from - size);
    expect(Math.hypot(gap(x, sale!.x, sale!.w), gap(y, sale!.y, sale!.h))).toBeLessThan(48);
  });
});

test('table for screen readers: time, what happens, price', () => {
  const markup = chart();
  expect(text(markup)).toContain('Time What happens Price');
  const table = rows(markup);
  expect(table).toHaveLength(12);
  expect(table[0]!.what).toBe('you buy');
  expect(table[inTurn(['linked-1'], lastStep)['linked-1']!]!.what).toBe('14 linked wallets sell');
  expect(table[lastStep]!.what).toBe(`you sell, ${usd(run().exitUsd!)}`);
  expect(table[lastStep]!.price).toBe(start(candles).price(start(candles).p0 * run().frames[lastStep]!.price!));
});

test("creator group: the tag is 'creator', the caption and the screen reader say whose group it is and how many it has", () => {
  const at = inTurn([creator.id], lastStep);
  const liquidity = { entry: {}, stamp: curves.stamp, candles } as unknown as Parameters<typeof Chart>[0]['liquidity'];
  const markup = html(<Chart liquidity={liquidity} curves={curves} scenario={run({ before: [creator] })} events={[creator]} at={at} sellAt={lastStep} width={1200} onMove={() => {}} />);
  expect(markup).toMatch(/class="ti-tag" aria-label="When: The creator’s 10 wallets sell"[^>]*>(?:<[^>]+>)*creator</);
  expect(wordsOf(markup).replaceAll('\n', ' ')).toContain('the creator’s 10 wallets');
});
