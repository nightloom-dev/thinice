import { describe, expect, test } from 'vitest';
import type { Curves } from '../../src/contracts/curve.ts';
import {
  bestUsd, breakevenPct, buy, depthUsd, exitAtMostUsd, iceHoldsUsd, queueBestUsd, queueUsd, returnedUsd, sell, soldAtMostUsd, splitPlan,
} from '../../lib/curve.ts';
import snapshot from '../../components/demo/snapshot.json' with { type: 'json' };
import { pool } from './pool.ts';

// $1M per side: the largest trade moves the pool by a few percent, so log-q interpolation keeps S(Q) within 0.1%.
// The queue is a difference S(X + Q) − S(X) and is less accurate, see the sweep below.
const deep = pool({ tokens: 10_000_000, usd: 1_000_000, feePct: 0.25, xMax: 100_000 });
const c = deep.curves;
const g = 1 - 0.25 / 100;
const exactBack = (a: number) => deep.sell(deep.buy(a));
// S(B(A)) = 0.97·A solved for A.
const exactIce = (1_000_000 * (g ** 2 / 0.97 - 1)) / (g + g ** 2);

function close(actual: number | null, expected: number, tolerance = 0.001) {
  expect(actual).not.toBeNull();
  expect(Math.abs(actual! / expected - 1)).toBeLessThanOrEqual(tolerance);
}

// The sellers hold several times the coins of the pool, so the top segments of S are long and almost flat.
test.each([1, 2, 5, 10, 20])('X_max of %d pools: the queue is never a false zero', (pools) => {
  const tokens = 50_000_000;
  const xMax = pools * tokens;
  const drained = pool({ tokens, usd: 300_000, feePct: 0.25, xMax });
  for (const share of [0.2, 0.35, 0.5, 0.65, 0.8, 0.9, 1]) {
    for (const a of [50, 1_000, 20_000]) {
      const x = share * xMax;
      const exact = drained.sell(x + drained.buy(a)) - drained.sell(x);
      const queue = queueUsd(drained.curves, a, x)!;
      expect(queue, `X = ${share} X_max, A = ${a}`).toBeGreaterThan(0);
      expect(Math.abs(queue - exact) / a, `X = ${share} X_max, A = ${a}`).toBeLessThan(0.05);
    }
  }
});

describe('AC-11: constant-product pool matches analytics within 0.1%', () => {
  test.each([50, 100, 500, 1_000, 2_000, 5_000, 10_000, 20_000])('entry $%d', (a) => {
    close(buy(c, a), deep.buy(a));
    close(sell(c, deep.buy(a)), exactBack(a));
    close(bestUsd(c, a), a * g ** 2);
    close(returnedUsd(c, a), exactBack(a));
    // Compared as A / S(Q): a percent close to zero has no meaningful relative error.
    close(1 + breakevenPct(c, a)! / 100, a / exactBack(a));
  });

  test.each([
    [500, 20_000], [2_000, 30_000], [2_000, 50_000], [10_000, 50_000],
  ])('queue: entry $%d behind %d tokens', (a, x) => {
    const q = deep.buy(a);
    close(queueUsd(c, a, x), deep.sell(x + q) - deep.sell(x));
    if (x >= q) close(queueBestUsd(c, a, x), deep.sell(x) - deep.sell(x - q));
  });

  // The formula is exact, the error comes from the §6.1 interpolation: in S(X + Q) − S(X) it is amplified
  // (worst case: a small entry far down the queue). Hence tolerances above the 0.1% of AC-11; on the thin
  // pool exact quotes from /api/stress replace these figures (A-38).
  test.each([
    ['$1M', deep, 0.0032],
    ['$30k', pool({ tokens: 300_000, usd: 30_000, feePct: 0.25, xMax: 100_000 }), 0.04],
  ])('queue over the whole range, %s pool', (_, p, tolerance) => {
    // 51 × 51 points, both axes logarithmic: entries $100–10,000 behind 1k–100k tokens.
    for (let i = 0; i <= 50; i++) {
      for (let j = 0; j <= 50; j++) {
        const a = 100 * 100 ** (i / 50);
        const x = 1_000 * 100 ** (j / 50);
        close(queueUsd(p.curves, a, x), p.sell(x + p.buy(a)) - p.sell(x), tolerance);
      }
    }
  });

  // Near the threshold the ratio barely changes with the amount, so the ratio is held to 0.1%
  // and the amount itself only to 5%.
  test('ice holds up to the amount that gets exactly 97% back', () => {
    const ice = iceHoldsUsd(c)!;
    close(exactBack(ice) / ice, 0.97);
    close(ice, exactIce, 0.05);
  });

  test('split plan', () => {
    const plan = splitPlan(c, 20_000)!;
    expect(plan.steps).toBe(2);
    expect(plan.stepUsd).toBe(10_000);
    // The saving is a small difference of two big numbers: compare the totals.
    close(plan.savingUsd + returnedUsd(c, 20_000)!, 2 * exactBack(10_000));
    expect(plan.savingUsd).toBeGreaterThan(0);
  });

  // Depth is §5.5, not §6.2: the slope is estimated from 12 points, so the tolerance is looser.
  test.each([2, 10] as const)('depth at %d%% drop', (dropPct) => {
    const thin = pool({ tokens: 1_000_000, usd: 100_000, feePct: 0.25, xMax: 100_000 });
    const q = (1_000_000 / g) * (1 / Math.sqrt(1 - dropPct / 100) - 1);
    close(depthUsd(thin.curves, dropPct), thin.sell(q), 0.03);
  });
});

describe('edges', () => {
  test('grid points are returned as is, zero trade gives zero', () => {
    for (const p of c.sell) close(sell(c, p.tokens), p.usd, 1e-12);
    expect(sell(c, 0)).toBe(0);
    close(queueUsd(c, 1_000, 0), exactBack(1_000));
  });

  test('outside the grid: null, no extrapolation', () => {
    for (const a of [20_001, -1, NaN]) {
      expect(buy(c, a)).toBeNull();
      expect(returnedUsd(c, a)).toBeNull();
      expect(breakevenPct(c, a)).toBeNull();
    }
    const last = c.sell.at(-1)!.tokens;
    expect(sell(c, last * 1.001)).toBeNull();
    for (const tokens of [-1, NaN]) expect(sell(c, tokens)).toBeNull();
    expect(queueUsd(c, 1_000, last)).toBeNull();
    expect(queueBestUsd(c, 1_000, last * 1.001)).toBeNull();
    expect(depthUsd(c, 10)).toBeNull();
  });

  test('below the first point S keeps its average price and meets the grid without a step down', () => {
    const { tokens, usd } = c.sell[0]!;
    close(sell(c, tokens / 2), usd / 2, 1e-12);
    const around = [1e-9, 0.5, 0.999, 1 - 1e-12, 1, 1 + 1e-12, 1.001].map((share) => sell(c, share * tokens)!);
    expect(around).toEqual([...around].sort((a, b) => a - b));
    expect(around[0]).toBeGreaterThan(0);
  });

  test('below the first point B keeps its average price and meets the grid without a step down', () => {
    const { usd, tokens } = c.buy[0]!;
    for (const a of [1, 20]) close(buy(c, a), (tokens * a) / usd, 1e-12);
    expect(buy(c, 0)).toBe(0);
    const around = [1e-9, 0.5, 0.999, 1 - 1e-12, 1, 1 + 1e-12, 1.001].map((share) => buy(c, share * usd)!);
    expect(around).toEqual([...around].sort((a, b) => a - b));
    expect(around[0]).toBeGreaterThan(0);
  });

  // On a thin pool the price impact of $50 is visible: the estimate must not promise more than the pool pays.
  test.each([1, 20])('entry $%d loses the same share as $50, never less than the pool really takes', (a) => {
    const thin = pool({ tokens: 300_000, usd: 30_000, feePct: 0.25, xMax: 100_000 });
    close(returnedUsd(thin.curves, a)! / a, returnedUsd(thin.curves, 50)! / 50, 1e-12);
    expect(buy(thin.curves, a)).toBeLessThan(thin.buy(a));
    expect(returnedUsd(thin.curves, a)).toBeLessThan(thin.sell(thin.buy(a)));
  });

  test('a $1 entry has a place in the exit queue', () => {
    const queue = queueUsd(c, 1, 50_000);
    expect(queue).toBeGreaterThan(0);
    expect(queue).toBeLessThan(returnedUsd(c, 1)!);
  });

  // A linked group left with a few coins: selling them first changes nothing for the user.
  test.each([1e-9, 0.2, 1])('queue behind %d tokens is the same sum as selling first', (x) => {
    expect(Math.abs(queueUsd(c, 1_000, x)! - returnedUsd(c, 1_000)!)).toBeLessThan(0.01);
  });

  test.each([1_000, 2_000])('depth below the first grid point is 0, not null: $%d per side', (usd) => {
    const tiny = pool({ tokens: usd * 10, usd, feePct: 0.25, xMax: 100 }).curves;
    expect(depthUsd(tiny, 2)).toBe(0);
  });

  test('best queue case needs x >= Q', () => {
    const q = buy(c, 1_000)!;
    expect(queueBestUsd(c, 1_000, q * 0.99)).toBeNull();
    close(queueBestUsd(c, 1_000, q), returnedUsd(c, 1_000)!, 1e-9);
  });

  test("ice doesn't hold when the pool fee alone eats more than 3%", () => {
    const pricey = pool({ tokens: 10_000_000, usd: 1_000_000, feePct: 2, xMax: 100_000 }).curves;
    expect(iceHoldsUsd(pricey)).toBeNull();
    expect(splitPlan(pricey, 1_000)).toBeNull();
  });

  test('ice holds over the whole grid: capped at the largest point', () => {
    expect(iceHoldsUsd(pool({ tokens: 1e9, usd: 1e8, feePct: 0.25, xMax: 1e5 }).curves)).toBe(20_000);
  });

  test('split plan: no steps smaller than the first grid point', () => {
    const shallow = pool({ tokens: 55_000, usd: 5_500, feePct: 0.25, xMax: 10_000 }).curves;
    const ice = iceHoldsUsd(shallow)!;
    expect(ice).toBeGreaterThan(50);
    expect(ice).toBeLessThan(90);
    expect(splitPlan(shallow, 90)).toBeNull(); // two steps of $45
    expect(splitPlan(shallow, 2 * ice)).toMatchObject({ steps: 2, stepUsd: ice });
  });

  test('split plan: none below the ice, at most 5 steps', () => {
    expect(splitPlan(c, 1_000)).toBeNull();
    const thin = pool({ tokens: 1_000_000, usd: 100_000, feePct: 0.25, xMax: 10_000 }).curves;
    expect(splitPlan(thin, 20_000)).toMatchObject({ steps: 5, stepUsd: 4_000 });
  });
});

describe('ADR-0037: past the grid the exit has an upper limit', () => {
  // The router quotes sales up to a tenth of the pool's coins; the sellers hold up to 500 pools.
  const small = pool({ tokens: 10_000_000, usd: 50_000, feePct: 0.25, xMax: 1_000_000 });
  const top = small.curves.sell.at(-1)!;
  const tvlUsd = 100_000;
  const sellers = [1, 3, 20, 500].map((times) => times * top.tokens);

  test.each([50, 1_000, 5_000])('entry $%d: never below what the pool really pays', (a) => {
    const q = small.buy(a);
    for (const x of sellers) {
      const real = small.sell(x + q) - small.sell(x);
      const limit = exitAtMostUsd(small.curves, q, x, tvlUsd)!;
      expect(limit, `X = ${x}`).toBeGreaterThanOrEqual(real);
      expect(limit, `X = ${x}`).toBeLessThan(a);
      expect(exitAtMostUsd(small.curves, q, x, 0), `X = ${x}, no TVL`).toBeGreaterThanOrEqual(limit);
    }
  });

  // The grid holds several pools of coins: between its last nodes sell() runs well above the real S.
  test.each([1, 2, 3.33, 4])('a grid of %d pools: never below what the pool really pays', (pools) => {
    const tokens = 50_000_000;
    const drained = pool({ tokens, usd: 300_000, feePct: 0.3, xMax: pools * tokens });
    const last = drained.curves.sell.at(-1)!.tokens;
    for (const a of [50, 300, 1_000, 3_000, 10_000, 20_000]) {
      const q = drained.buy(a);
      for (const x of [last - q / 2, last, 1.5 * last, 20 * last]) {
        const real = drained.sell(x + q) - drained.sell(x);
        expect(exitAtMostUsd(drained.curves, q, x, 600_000), `X = ${x}, A = ${a}`).toBeGreaterThanOrEqual(real);
      }
    }
  });

  // Quotes recorded for FUD, the grid cut at one node. The next recorded node tells how much the pools paid past the cut:
  // S is concave, so the first q of that step bring at least q at its average price.
  test.each([4, 5, 6, 7, 8, 9, 10])('recorded FUD quotes cut at %d nodes: never below what the next node proves', (nodes) => {
    const fud: Curves = snapshot.find((coin) => coin.coinType.endsWith('::fud::FUD'))!.curve;
    const [end, next] = [fud.sell[nodes - 1]!, fud.sell[nodes]!];
    const price = (next.usd - end.usd) / (next.tokens - end.tokens);
    const entries = [50, 100, 300, 1_000].filter((a) => buy(fud, a)! <= next.tokens - end.tokens);
    expect(entries).not.toEqual([]);
    for (const a of entries) {
      const q = buy(fud, a)!;
      const limit = exitAtMostUsd({ ...fud, sell: fud.sell.slice(0, nodes) }, q, end.tokens, 46_498)!;
      expect(limit, `A = ${a}`).toBeGreaterThanOrEqual(q * price);
      expect(limit, `A = ${a}`).toBeLessThan(a);
    }
  });

  test('more sellers, less money: the limit falls towards zero', () => {
    const limits = sellers.map((x) => exitAtMostUsd(small.curves, small.buy(1_000), x, tvlUsd)!);
    expect(limits).toEqual(limits.toSorted((l, r) => r - l));
    expect(limits.at(-1)).toBeLessThan(20);
  });

  test("the user's own coins are more than the grid holds", () => {
    for (const q of [1.01, 2, 50].map((times) => times * top.tokens)) {
      expect(soldAtMostUsd(small.curves, q, tvlUsd)).toBeGreaterThanOrEqual(small.sell(q));
      expect(soldAtMostUsd(small.curves, q, tvlUsd)).toBeLessThanOrEqual(top.usd + tvlUsd);
      for (const x of [0, top.tokens / 2, ...sellers]) {
        expect(exitAtMostUsd(small.curves, q, x, tvlUsd), `Q = ${q}, X = ${x}`).toBeGreaterThanOrEqual(small.sell(x + q) - small.sell(x));
      }
    }
    expect(soldAtMostUsd(small.curves, top.tokens, tvlUsd)).toBeNull();
    expect(soldAtMostUsd(small.curves, NaN, tvlUsd)).toBeNull();
  });

  test('null inside the grid and for unknown amounts', () => {
    const q = small.buy(1_000);
    expect(exitAtMostUsd(small.curves, q, top.tokens - q, tvlUsd)).toBeNull();
    expect(exitAtMostUsd(small.curves, NaN, top.tokens, tvlUsd)).toBeNull();
    expect(exitAtMostUsd(small.curves, q, NaN, tvlUsd)).toBeNull();
    expect(exitAtMostUsd({ ...small.curves, sell: [] }, q, top.tokens, tvlUsd)).toBeNull();
  });
});
