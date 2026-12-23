import { GRID_EDGE_TOLERANCE_PCT } from '../thresholds.ts';

// The top point of S is B($20,000) + X_max: the same sum in floats may land a hair above it and still means that point.
export const snapToTop = (x: number, top: number) => (x > top && x <= top * (1 + GRID_EDGE_TOLERANCE_PCT / 100) ? top : x);

// SPEC §6.1: between grid points the average price y/x is linear in log x. Outside the grid: null.
// That line overshoots y1 where the total barely grows, so it is capped at y1: more in never means less out.
export function interpolate(points: [x: number, y: number][], x: number): number | null {
  if (x === 0) return 0; // nothing traded, nothing received
  x = snapToTop(x, points.at(-1)?.[0] ?? 0);
  const i = points.findIndex(([px]) => px >= x);
  const right = points[i];
  if (!right) return null;
  const [x1, y1] = right;
  if (x === x1) return y1;
  const left = points[i - 1];
  if (!left) return null;
  const [x0, y0] = left;
  const t = Math.log(x / x0) / Math.log(x1 / x0);
  return Math.min(y1, x * (y0 / x0 + t * (y1 / x1 - y0 / x0)));
}
