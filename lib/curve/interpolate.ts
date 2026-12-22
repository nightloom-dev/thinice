import { GRID_EDGE_TOLERANCE_PCT } from '../thresholds.ts';

// The same sum in floats may land a hair above the top point and still means it.
export const snapToTop = (x: number, top: number) => (x > top && x <= top * (1 + GRID_EDGE_TOLERANCE_PCT / 100) ? top : x);

// The average price y/x is linear in log x. Where the total barely grows that line overshoots y1, and capping
// it would give a false $0 exit queue; there x/y is linear in x instead.
export function interpolate(points: [x: number, y: number][], x: number): number | null {
  if (x === 0) return 0;
  x = snapToTop(x, points.at(-1)?.[0] ?? 0);
  const i = points.findIndex(([px]) => px >= x);
  const right = points[i];
  if (!right) return null;
  const [x1, y1] = right;
  if (x === x1) return y1;
  const left = points[i - 1];
  if (!left) return null;
  const [x0, y0] = left;
  const slope = (y1 / x1 - y0 / x0) / Math.log(x1 / x0);
  const overshoots = y1 / x1 + slope < 0;
  const y = overshoots
    ? x / (x0 / y0 + ((x - x0) / (x1 - x0)) * (x1 / y1 - x0 / y0))
    : x * (y0 / x0 + slope * Math.log(x / x0));
  return Math.min(y1, Math.max(y0, y));
}

export type Node = [x: number, y: number];

export function linear(nodes: Node[], x: number): number | null {
  const i = nodes.findIndex(([nx]) => nx >= x);
  const right = nodes[i];
  if (!right) return null;
  const left = nodes[i - 1];
  return left ? left[1] + ((x - left[0]) / (right[0] - left[0])) * (right[1] - left[1]) : right[1];
}
