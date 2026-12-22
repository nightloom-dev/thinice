// Synthetic curves of a constant-product pool, plus the exact functions they are sampled from.
import type { Curves } from '../../src/contracts/curve.ts';
import { GRID_MAX_USD, GRID_MIN_USD, GRID_POINTS } from '../../lib/thresholds.ts';

export function pool({ tokens, usd, feePct, xMax }: { tokens: number; usd: number; feePct: number; xMax: number }) {
  const g = 1 - feePct / 100;
  const buy = (a: number) => (tokens * g * a) / (usd + g * a);
  const sell = (q: number) => (usd * g * q) / (tokens + g * q);
  const grid = (from: number, to: number) =>
    Array.from({ length: GRID_POINTS }, (_, i) => (i === GRID_POINTS - 1 ? to : from * (to / from) ** (i / (GRID_POINTS - 1))));
  const curves: Curves = {
    coinType: '0x2::test::TEST',
    buy: grid(GRID_MIN_USD, GRID_MAX_USD).map((a) => ({ usd: a, tokens: buy(a) })),
    sell: grid(buy(GRID_MIN_USD), buy(GRID_MAX_USD) + xMax).map((q) => ({ tokens: q, usd: sell(q) })),
    feePct,
    stamp: { source: 'synthetic', at: '2026-12-22T00:00:00Z' },
  };
  return { curves, buy, sell };
}
