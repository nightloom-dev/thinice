// a is the entry in dollars, x is how many tokens are sold before the user.
import type { Curves } from '../../src/contracts/curve.ts';
import { ICE_HOLDS_RATIO, MAX_SPLIT_STEPS } from '../thresholds.ts';
import { interpolate, linear, type Node } from './interpolate.ts';

// Below the first point every unit trades at that point's average price. The curves are
// concave, so the real price is no worse.
function fromZero(points: Node[], x: number): number | null {
  const first = points[0];
  if (first && x > 0 && x < first[0]) return first[1] * (x / first[0]);
  return interpolate(points, x);
}

export function buy(c: Curves, usd: number): number | null {
  return fromZero(c.buy.map((p) => [p.usd, p.tokens]), usd);
}

export function sell(c: Curves, tokens: number): number | null {
  return fromZero(c.sell.map((p) => [p.tokens, p.usd]), tokens);
}

export function bestUsd(c: Curves, a: number): number {
  return a * (1 - c.feePct / 100) ** 2;
}

export function returnedUsd(c: Curves, a: number): number | null {
  const q = buy(c, a);
  return q === null ? null : sell(c, q);
}

export function breakevenPct(c: Curves, a: number): number | null {
  const back = returnedUsd(c, a);
  return back ? (a / back - 1) * 100 : null;
}

// null: even the smallest entry does not hold.
export function iceHoldsUsd(c: Curves): number | null {
  const holds = (a: number) => (returnedUsd(c, a) ?? 0) >= ICE_HOLDS_RATIO * a;
  const smallest = c.buy[0]?.usd;
  const largest = c.buy.at(-1)?.usd;
  if (smallest === undefined || largest === undefined || !holds(smallest)) return null;
  if (holds(largest)) return largest;
  let low: number = smallest;
  let high: number = largest;
  for (let i = 0; i < 30; i++) {
    const middle = (low + high) / 2;
    if (holds(middle)) low = middle;
    else high = middle;
  }
  return low;
}

// S(X + Q) − S(X): x tokens are sold first, then the user's Q.
export function queueUsd(c: Curves, a: number, x: number): number | null {
  const q = buy(c, a);
  if (q === null) return null;
  const before = sell(c, x);
  const after = sell(c, x + q);
  return before === null || after === null ? null : after - before;
}

// An upper bound past the grid: the average price never rises, and the pools can't pay more than they hold.
// null: inside the grid, or the amount is unknown.
export function soldAtMostUsd(c: Curves, tokens: number, tvlUsd: number): number | null {
  const top = c.sell.at(-1);
  if (!top || !(tokens > top.tokens)) return null;
  const even = (top.usd * tokens) / top.tokens;
  return tvlUsd > 0 ? Math.min(even, top.usd + tvlUsd) : even;
}

// An upper bound of S(X + Q) − S(X) past the grid. S(top − q) is taken along the chords from zero: a concave
// S never goes below them, while sell() may run above S. null: inside the grid.
export function exitAtMostUsd(c: Curves, q: number, x: number, tvlUsd: number): number | null {
  const top = c.sell.at(-1);
  if (!top || !(q > 0 && x >= 0 && x + q > top.tokens)) return null;
  const chords: Node[] = [[0, 0], ...c.sell.map((p): Node => [p.tokens, p.usd])];
  const last = soldAtMostUsd(c, q, tvlUsd) ?? top.usd - linear(chords, top.tokens - q)!;
  if (x === 0) return last;
  return Math.min(last, (q * (soldAtMostUsd(c, x, tvlUsd) ?? sell(c, x)!)) / x);
}

// The best case, S(X) − S(X − Q): the user sells first.
export function queueBestUsd(c: Curves, a: number, x: number): number | null {
  const q = buy(c, a);
  if (q === null || x < q) return null;
  const all = sell(c, x);
  const rest = sell(c, x - q);
  return all === null || rest === null ? null : all - rest;
}

export function splitPlan(c: Curves, a: number): { steps: number; stepUsd: number; savingUsd: number } | null {
  const ice = iceHoldsUsd(c);
  if (ice === null || a <= ice) return null;
  const steps = Math.min(Math.ceil(a / ice), MAX_SPLIT_STEPS);
  const stepUsd = a / steps;
  if (stepUsd < c.buy[0]!.usd) return null;
  const perStep = returnedUsd(c, stepUsd);
  const atOnce = returnedUsd(c, a);
  return perStep === null || atOnce === null ? null : { steps, stepUsd, savingUsd: steps * perStep - atOnce };
}
