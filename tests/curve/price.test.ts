import { describe, expect, test } from 'vitest';
import type { Curves } from '../../src/contracts/curve.ts';
import { depthUsd, priceBands, priceDropAtLeastPct, priceDropPct, priceRisePct, sell } from '../../lib/curve.ts';
import { GRID_MAX_USD, PRICE_BAND_PCT } from '../../lib/thresholds.ts';
import lofi from '../fixtures/lofi/no-tide.json' with { type: 'json' };
import { pool } from './pool.ts';

const feePct = 0.25;
const g = 1 - feePct / 100;
const sweep = (top: number) => Array.from({ length: 401 }, (_, i) => (i === 400 ? top : (top * i) / 400));
const lastSell = (c: Curves) => c.sell.at(-1)!;

// Price is dollars over tokens: on a straight curve it never moves.
const linear: Curves = {
  ...pool({ tokens: 1_000, usd: 1_000, feePct, xMax: 1 }).curves,
  buy: [50, 500, 5_000, 20_000].map((usd) => ({ usd, tokens: usd / 2 })),
  sell: [25, 250, 2_500, 10_000].map((tokens) => ({ tokens, usd: tokens * 2 })),
};
const thin = pool({ tokens: 300_000, usd: 30_000, feePct, xMax: 150_000 }).curves;

describe.each([
  ['linear', linear],
  ['convex', thin],
])('%s curve', (_, c) => {
  test('zero trade gives zero, the last point a number, past it null', () => {
    for (const [f, top] of [[priceDropPct, lastSell(c).tokens], [priceRisePct, GRID_MAX_USD]] as const) {
      expect(f(c, 0)).toBe(0);
      expect(f(c, top)).not.toBeNull();
      expect(f(c, top * 1.001)).toBeNull();
      expect(f(c, -1)).toBeNull();
      expect(f(c, NaN)).toBeNull();
    }
  });

  test('bands are contiguous and add up to S at their end', () => {
    const bands = priceBands(c, PRICE_BAND_PCT);
    for (const [i, band] of bands.entries()) {
      expect(band.fromPct).toBe(i * PRICE_BAND_PCT);
      expect(band.usd).toBeGreaterThan(0);
    }
    const sum = bands.reduce((total, band) => total + band.usd, 0);
    if (bands.length) {
      expect(bands.at(-1)!.toPct).toBe(priceDropPct(c, lastSell(c).tokens));
      expect(sum).toBeCloseTo(lastSell(c).usd, 6);
    }
  });
});

test('a straight curve has no price change and no bands', () => {
  expect(priceDropPct(linear, 7_000)).toBe(0);
  expect(priceRisePct(linear, 7_000)).toBe(0);
  expect(priceBands(linear, PRICE_BAND_PCT)).toEqual([]);
});

// X_max is up to half of the pool's coins.
describe.each([
  [300_000, 30_000, 150_000],
  [1_000_000, 100_000, 500_000],
  [10_000_000, 1_000_000, 100_000],
])('x·y=k pool of %d tokens and $%d', (tokens, usd, xMax) => {
  const c = pool({ tokens, usd, feePct, xMax }).curves;

  test('price drop and rise stay within 3 points of analytics over the whole grid', () => {
    for (const q of sweep(lastSell(c).tokens)) {
      expect(Math.abs(priceDropPct(c, q)! - 100 * (1 - (tokens / (tokens + g * q)) ** 2))).toBeLessThanOrEqual(3);
    }
    for (const a of sweep(GRID_MAX_USD)) {
      expect(Math.abs(priceRisePct(c, a)! - 100 * (((usd + g * a) / usd) ** 2 - 1))).toBeLessThanOrEqual(3);
    }
  });

  test('price at the last point is p² / p_left, monotonic from the last middle', () => {
    const [left, right] = [c.sell.at(-2)!, lastSell(c)];
    const start = c.sell[0]!.usd / c.sell[0]!.tokens;
    const price = (q: number) => start * (1 - priceDropPct(c, q)! / 100);
    const p = (right.usd - left.usd) / (right.tokens - left.tokens);
    expect(price(right.tokens)).toBeCloseTo((p * p) / price(left.tokens), 12);
    const middle = (left.tokens + right.tokens) / 2;
    const tail = sweep(right.tokens - middle).map((q) => price(middle + q));
    expect(tail).toEqual([...tail].sort((a, b) => b - a));
  });
});

test.each([2, 10] as const)('the drop at the depth is %d%%', (dropPct) => {
  const depth = depthUsd(thin, dropPct)!;
  let [low, high] = [thin.sell[0]!.tokens, lastSell(thin).tokens];
  for (let i = 0; i < 60; i++) {
    const middle = (low + high) / 2;
    if (sell(thin, middle)! < depth) low = middle;
    else high = middle;
  }
  expect(priceDropPct(thin, low)).toBeCloseTo(dropPct, 6);
});

test('recorded LOFI curve: 1% of supply and a $2,000 entry give numbers', () => {
  expect(priceDropPct(lofi, 10_000_000)).toBeGreaterThan(0);
  expect(priceRisePct(lofi, 2_000)).toBeGreaterThan(0);
});

// A-43: a thin pool, the router gives no more for a larger amount.
test('flat tails: S falls 100%, B has no price after its last priced middle', () => {
  const flat: Curves = {
    ...thin,
    buy: thin.buy.map((p, i) => ({ ...p, tokens: thin.buy[Math.min(i, 8)]!.tokens })),
    sell: thin.sell.map((p, i) => ({ ...p, usd: thin.sell[Math.min(i, 8)]!.usd })),
  };
  expect(priceDropPct(flat, lastSell(flat).tokens)).toBe(100);
  const priced = (flat.buy[7]!.usd + flat.buy[8]!.usd) / 2;
  expect(priceRisePct(flat, priced)).toBeGreaterThan(0);
  expect(priceRisePct(flat, priced * 1.001)).toBeNull();
  expect(priceRisePct(flat, GRID_MAX_USD)).toBeNull();
  const bands = priceBands(flat, PRICE_BAND_PCT);
  expect(bands.at(-1)!.toPct).toBe(100);
  const numbers = [
    ...bands.flatMap((band) => Object.values(band)),
    ...sweep(lastSell(flat).tokens).map((q) => priceDropPct(flat, q)),
    ...sweep(priced).map((a) => priceRisePct(flat, a)),
  ];
  expect(numbers.every(Number.isFinite)).toBe(true);
});

test('ADR-0037: past the grid the price falls at least this much, inside it there is no limit to give', () => {
  const small = pool({ tokens: 10_000_000, usd: 50_000, feePct, xMax: 1_000_000 });
  const top = lastSell(small.curves).tokens;
  const real = (q: number) => (1 - (1 + (g * q) / 10_000_000) ** -2) * 100;
  // The slope of the last chord, from the pool itself.
  const [first, left] = [small.curves.sell[0]!.tokens, small.curves.sell.at(-2)!.tokens];
  const chord = (1 - (small.sell(top) - small.sell(left)) / (top - left) / (small.sell(first) / first)) * 100;
  let before = chord - 1e-9;
  for (const times of [1.5, 3, 20, 500]) {
    const least = priceDropAtLeastPct(small.curves, times * top, 100_000)!;
    expect(least, `${times} grids`).toBeLessThanOrEqual(real(times * top));
    expect(least, `${times} grids`).toBeGreaterThanOrEqual(before);
    before = least;
  }
  expect(priceDropAtLeastPct(small.curves, 3 * top, 0)).toBeCloseTo(chord, 9);
  expect(priceDropAtLeastPct(small.curves, top, 100_000)).toBeNull();
  expect(priceDropAtLeastPct(small.curves, NaN, 100_000)).toBeNull();
});

// The modelled price at the last point is lower than the real one here: 84.6% instead of 82.9%.
test.each([0.5, 1.42, 4])('ADR-0037: a $10M pool, just past a grid of %s pools — the limit is not above the real fall', (depth) => {
  const [tokens, usd] = [100_000_000, 10_000_000];
  const { curves } = pool({ tokens, usd, feePct: 0.3, xMax: depth * tokens });
  for (const times of [1.00001, 1.01, 1.5, 10]) {
    const q = times * lastSell(curves).tokens;
    const least = priceDropAtLeastPct(curves, q, 2 * usd)!;
    expect(least, `${times} grids`).toBeLessThanOrEqual((1 - (1 + (0.997 * q) / tokens) ** -2) * 100);
    expect(least, `${times} grids`).toBeGreaterThan(40);
  }
});

// thinice-8xf: the first pool pays 1 for one token, the second 0.5 for the next hundred, so the real fall is 50%.
test('ADR-0037: a pool that runs out inside the grid does not push the limit above the real fall', () => {
  const S = (q: number) => Math.min(q, 1) + 0.5 * Math.min(Math.max(q - 1, 0), 100);
  const two = { ...linear, sell: [0.25, 0.5, 1, 2].map((tokens) => ({ tokens, usd: S(tokens) })) };
  expect(priceDropAtLeastPct(two, 3, 50)).toBeCloseTo(50, 9);
  // One point: the slope from zero, which is the start price itself.
  expect(priceDropAtLeastPct({ ...two, sell: two.sell.slice(0, 1) }, 3, 50)).toBe(0);
});

test('ADR-0037: uneven quotes never turn the limit into a rise', () => {
  const uneven = { ...linear, sell: linear.sell.map((p, i) => (i ? p : { ...p, usd: p.usd * 0.9 })) };
  expect(priceDropAtLeastPct(uneven, 20_000, 1_000_000)).toBe(0);
});
