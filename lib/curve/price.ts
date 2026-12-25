// Marginal price along the curves: contracts/curve.md, ADR-0027. One walk over the grid serves the price change,
// the depth and the bands.
import type { Curves } from '../../src/contracts/curve.ts';
import { sell, soldAtMostUsd } from './formulas.ts';
import { snapToTop } from './interpolate.ts';

type Node = [x: number, price: number];

// Between nodes the price is linear in x, before the first one it is flat. Past the last one: null.
function priceAt(nodes: Node[], x: number): number | null {
  const i = nodes.findIndex(([nx]) => nx >= x);
  const right = nodes[i];
  if (!right) return null;
  const left = nodes[i - 1];
  return left ? left[1] + ((x - left[0]) / (right[0] - left[0])) * (right[1] - left[1]) : right[1];
}

// A chord's slope is the price near its middle; the chord from zero gives the price of the first point.
// The last point gets p² / p_left, which is exact for constant liquidity (SPEC §11.2); edge keeps it from
// crossing the start price on uneven quotes. A chord without a price (flat tail of B) gives no node.
function priceNodes(
  points: Node[], price: (dx: number, dy: number) => number, edge: (end: number, start: number) => number,
): Node[] {
  const nodes: Node[] = [];
  let [x0, y0] = [0, 0];
  let p = NaN;
  for (const [x, y] of points) {
    p = price(x - x0, y - y0);
    if (Number.isFinite(p)) nodes.push([(x0 + x) / 2, p]);
    [x0, y0] = [x, y];
  }
  const start = nodes[0]?.[1];
  if (start !== undefined && Number.isFinite(p)) {
    // p = 0 is the flat tail of S, where p_left may be 0 too.
    const end = p === 0 ? 0 : (p * p) / priceAt(nodes, points.at(-2)?.[0] ?? 0)!;
    nodes.push([x0, edge(end, start)]);
  }
  return nodes;
}

const sellNodes = (c: Curves) => priceNodes(c.sell.map((p) => [p.tokens, p.usd]), (tokens, usd) => usd / tokens, Math.min);
const buyNodes = (c: Curves) => priceNodes(c.buy.map((p) => [p.usd, p.tokens]), (usd, tokens) => usd / tokens, Math.max);

// Price after trading x, as a share of the price before. 0 traded changes nothing.
function priceRatio(nodes: Node[], x: number): number | null {
  if (x === 0) return 1;
  if (!(x > 0)) return null;
  const price = priceAt(nodes, snapToTop(x, nodes.at(-1)?.[0] ?? 0));
  return price === null ? null : price / nodes[0]![1];
}

export function priceDropPct(c: Curves, tokens: number): number | null {
  const ratio = priceRatio(sellNodes(c), tokens);
  return ratio === null ? null : (1 - ratio) * 100;
}

// Past the grid (ADR-0037): the price falls at least this much, by the same two limits as exitAtMostUsd.
// null: inside the grid, or the amount is unknown.
export function priceDropAtLeastPct(c: Curves, tokens: number, tvlUsd: number): number | null {
  const nodes = sellNodes(c);
  const top = nodes.at(-1);
  if (!top || !(tokens > top[0])) return null;
  return (1 - Math.min(top[1], soldAtMostUsd(c, tokens, tvlUsd)! / tokens) / nodes[0]![1]) * 100;
}

export function priceRisePct(c: Curves, usd: number): number | null {
  const ratio = priceRatio(buyNodes(c), usd);
  return ratio === null ? null : (ratio - 1) * 100;
}

// The inverse of priceDropPct: tokens sold when the price first falls by dropPct. null: deeper than the grid.
function tokensAtDrop(nodes: Node[], dropPct: number): number | null {
  const target = (nodes[0]?.[1] ?? 0) * (1 - dropPct / 100);
  const i = nodes.findIndex(([, price]) => price <= target);
  const left = nodes[i - 1];
  const right = nodes[i];
  if (!left || !right) return null;
  return left[0] + ((left[1] - target) / (left[1] - right[1])) * (right[0] - left[0]);
}

// SPEC §5.5, A-30: dollars sold before the price falls by dropPct from the start.
// 0: it falls that far before the first grid point. null: deeper than the grid, or no curve (ADR-0012).
export function depthUsd(c: Curves, dropPct: 2 | 10): number | null {
  const tokens = tokensAtDrop(sellNodes(c), dropPct);
  if (tokens === null) return null;
  return tokens < c.sell[0]!.tokens ? 0 : sell(c, tokens);
}

// Dollars the pool pays while the price falls from fromPct to toPct. The last band ends at the last grid point.
export function priceBands(c: Curves, stepPct: number): { fromPct: number; toPct: number; usd: number }[] {
  const nodes = sellNodes(c);
  const last = c.sell.at(-1);
  if (!last) return [];
  const end = priceDropPct(c, last.tokens)!;
  const bands = [];
  let paid = 0;
  for (let i = 0; i * stepPct < end; i++) {
    const toPct = Math.min((i + 1) * stepPct, end);
    const total = toPct < end ? sell(c, tokensAtDrop(nodes, toPct)!)! : last.usd;
    bands.push({ fromPct: i * stepPct, toPct, usd: total - paid });
    paid = total;
  }
  return bands;
}
