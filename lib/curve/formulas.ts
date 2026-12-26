// Stress-test formulas over ready curves: SPEC §6.2, §7.1, contracts/curve.md. Runs in the browser.
// a is the entry amount in dollars, x is how many tokens are sold before the user.
import type { Curves } from '../../src/contracts/curve.ts';
import { ICE_HOLDS_RATIO, MAX_SPLIT_STEPS } from '../thresholds.ts';
import { interpolate, linear, type Node } from './interpolate.ts';

// B(0) = S(0) = 0 is known, so below the first point every unit trades at that point's average price: no extrapolation.
// Both curves are concave, so a smaller trade really gets a price no worse than that (A-50).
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

// Price held: only the route fee is lost, once on each side.
export function bestUsd(c: Curves, a: number): number {
  return a * (1 - c.feePct / 100) ** 2;
}

// Price went back: S(Q).
export function returnedUsd(c: Curves, a: number): number | null {
  const q = buy(c, a);
  return q === null ? null : sell(c, q);
}

// Approximation: A / S(Q) − 1.
export function breakevenPct(c: Curves, a: number): number | null {
  const back = returnedUsd(c, a);
  return back ? (a / back - 1) * 100 : null;
}

// Largest entry that still gets ICE_HOLDS_RATIO back, within the buy grid. null: even the smallest one does not.
export function iceHoldsUsd(c: Curves): number | null {
  const holds = (a: number) => (returnedUsd(c, a) ?? 0) >= ICE_HOLDS_RATIO * a;
  const smallest = c.buy[0]?.usd;
  const largest = c.buy.at(-1)?.usd;
  if (smallest === undefined || largest === undefined || !holds(smallest)) return null;
  if (holds(largest)) return largest;
  let low: number = smallest;
  let high: number = largest;
  // 30 halvings shrink any grid span far below a cent.
  for (let i = 0; i < 30; i++) {
    const middle = (low + high) / 2;
    if (holds(middle)) low = middle;
    else high = middle;
  }
  return low;
}

// Exit queue: x tokens are sold first, then the user's Q. S(X + Q) − S(X).
export function queueUsd(c: Curves, a: number, x: number): number | null {
  const q = buy(c, a);
  if (q === null) return null;
  const before = sell(c, x);
  const after = sell(c, x + q);
  return before === null || after === null ? null : after - before;
}

// Past the grid (ADR-0037): the most S(tokens) can be. Selling more never raises the average price, and the pools cannot
// pay more than they hold on top of what is already quoted. null: inside the grid, or the amount is unknown.
export function soldAtMostUsd(c: Curves, tokens: number, tvlUsd: number): number | null {
  const top = c.sell.at(-1);
  if (!top || !(tokens > top.tokens)) return null;
  const even = (top.usd * tokens) / top.tokens;
  return tvlUsd > 0 ? Math.min(even, top.usd + tvlUsd) : even;
}

// The most S(X + Q) − S(X) can be for a user with q tokens. S is concave, so they get no more than the last q of the grid
// bring, and no better average price than the x tokens sold before them. S(top − q) is taken along the chords from zero:
// a concave S never goes below them, while sell() may run above S. null: inside the grid, where queueUsd answers.
export function exitAtMostUsd(c: Curves, q: number, x: number, tvlUsd: number): number | null {
  const top = c.sell.at(-1);
  if (!top || !(q > 0 && x >= 0 && x + q > top.tokens)) return null;
  const chords: Node[] = [[0, 0], ...c.sell.map((p): Node => [p.tokens, p.usd])];
  const last = soldAtMostUsd(c, q, tvlUsd) ?? top.usd - linear(chords, top.tokens - q)!;
  if (x === 0) return last;
  return Math.min(last, (q * (soldAtMostUsd(c, x, tvlUsd) ?? sell(c, x)!)) / x);
}

// Best case of the queue: S(X) − S(X − Q), defined only for X ≥ Q.
export function queueBestUsd(c: Curves, a: number, x: number): number | null {
  const q = buy(c, a);
  if (q === null || x < q) return null;
  const all = sell(c, x);
  const rest = sell(c, x - q);
  return all === null || rest === null ? null : all - rest;
}

// SPEC §7.1: entering in steps, if the price recovers between them. null: no split needed or possible.
export function splitPlan(c: Curves, a: number): { steps: number; stepUsd: number; savingUsd: number } | null {
  const ice = iceHoldsUsd(c);
  if (ice === null || a <= ice) return null;
  const steps = Math.min(Math.ceil(a / ice), MAX_SPLIT_STEPS);
  const stepUsd = a / steps;
  if (stepUsd < c.buy[0]!.usd) return null; // a step is never smaller than the smallest quoted entry
  const perStep = returnedUsd(c, stepUsd);
  const atOnce = returnedUsd(c, a);
  return perStep === null || atOnce === null ? null : { steps, stepUsd, savingUsd: steps * perStep - atOnce };
}
