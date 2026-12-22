// Stress-test formulas over ready curves: SPEC §6.2, §7.1, contracts/curve.md. Runs in the browser.
// a is the entry amount in dollars, x is how many tokens are sold before the user.
import type { Curves } from '../../src/contracts/curve.ts';
import { ICE_HOLDS_RATIO, MAX_SPLIT_STEPS } from '../thresholds.ts';
import { interpolate } from './interpolate.ts';

export function buy(c: Curves, usd: number): number | null {
  return interpolate(c.buy.map((p) => [p.usd, p.tokens]), usd);
}

export function sell(c: Curves, tokens: number): number | null {
  return interpolate(c.sell.map((p) => [p.tokens, p.usd]), tokens);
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

// Best case of the queue: S(X) − S(X − Q), defined only for X ≥ Q.
export function queueBestUsd(c: Curves, a: number, x: number): number | null {
  const q = buy(c, a);
  if (q === null || x < q) return null;
  const all = sell(c, x);
  const rest = sell(c, x - q);
  return all === null || rest === null ? null : all - rest;
}

// SPEC §5.5, A-30: dollars sold before the marginal price (slope of S) falls by dropPct from the start.
// 0: it falls that far before the first grid point. null: deeper than the grid, or no curve (ADR-0012).
export function depthUsd(c: Curves, dropPct: 2 | 10): number | null {
  const first = c.sell[0];
  if (!first) return null;
  const start = first.usd / first.tokens;
  const target = start * (1 - dropPct / 100);
  // A chord's slope is the marginal price near the middle of the chord.
  let prev = { tokens: first.tokens / 2, price: start };
  for (const [i, right] of c.sell.entries()) {
    const left = c.sell[i - 1];
    if (!left) continue;
    const next = { tokens: (left.tokens + right.tokens) / 2, price: (right.usd - left.usd) / (right.tokens - left.tokens) };
    if (next.price <= target) {
      const t = (prev.price - target) / (prev.price - next.price);
      const tokens = prev.tokens + t * (next.tokens - prev.tokens);
      return tokens < first.tokens ? 0 : sell(c, tokens);
    }
    prev = next;
  }
  return null;
}

// SPEC §7.1: entering in steps, if the price recovers between them. null: no split needed or possible.
export function splitPlan(c: Curves, a: number): { steps: number; stepUsd: number; savingUsd: number } | null {
  const ice = iceHoldsUsd(c);
  if (ice === null || a <= ice) return null;
  const steps = Math.min(Math.ceil(a / ice), MAX_SPLIT_STEPS);
  const stepUsd = a / steps;
  const perStep = returnedUsd(c, stepUsd);
  const atOnce = returnedUsd(c, a);
  return perStep === null || atOnce === null ? null : { steps, stepUsd, savingUsd: steps * perStep - atOnce };
}
