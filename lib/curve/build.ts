// Samples B(usd) and S(q) from the router: SPEC §6.1, ADR-0006. The Quoter limits the concurrency.
import type { Curves } from '../../src/contracts/curve.ts';
import type { Quote, Quoter } from '../../src/contracts/market.ts';
import { USDC } from '../../src/contracts/network.ts';
import { CURVE_RISE_MAX_PCT, GRID_MAX_USD, GRID_MIN_USD, GRID_POINTS } from '../thresholds.ts';

// x is what goes in, in whole units (raw is the same in minimal units); y is what comes out.
type Input = { x: number; raw: bigint };
type Point = Input & { y: number; quote: Quote };

const toRaw = (x: number, decimals: number) => BigInt(Math.round(x * 10 ** decimals));

// Log grid with exact ends.
const grid = (from: number, to: number) =>
  Array.from({ length: GRID_POINTS }, (_, i) =>
    i === 0 ? from : i === GRID_POINTS - 1 ? to : from * (to / from) ** (i / (GRID_POINTS - 1)));

// The longest run of points where the average price y/x never grows by more than CURVE_RISE_MAX_PCT from the
// previous kept one, so that the fewest points are dropped. Of equally long runs the one with the lower prices
// wins: it promises less.
function longestRun(points: Point[]): Point[] {
  type Run = { run: Point[]; sum: number };
  const better = (a: Run, b: Run) => a.run.length > b.run.length || (a.run.length === b.run.length && a.sum < b.sum);
  const average = (p: Point) => p.y / p.x;
  let longest: Run = { run: [], sum: 0 };
  const endingAt: Run[] = [];
  for (const p of points) {
    let head: Run = { run: [], sum: 0 };
    for (const r of endingAt) {
      if (average(p) <= average(r.run.at(-1)!) * (1 + CURVE_RISE_MAX_PCT / 100) && better(r, head)) head = r;
    }
    const next = { run: [...head.run, p], sum: head.sum + average(p) };
    endingAt.push(next);
    if (better(next, longest)) longest = next;
  }
  return longest.run;
}

// The average price y/x must not grow with x. A pair that breaks this is quoted again. Points that still rise
// by more than CURVE_RISE_MAX_PCT are wrong quotes and are dropped (longestRun). A smaller rise is capped at
// the previous average, so the user is never promised more than a smaller trade gets. The total y must not fall
// either (a flat tail of router quotes does): such a point is raised to the previous one, since selling only the
// smaller amount already gets that much.
async function sample(inputs: Input[], ask: (i: Input) => Promise<Point | null>): Promise<Point[]> {
  const points = (await Promise.all(inputs.map(ask))).filter((p) => p !== null);
  const grows = (i: number) => i > 0 && i < points.length && points[i]!.y / points[i]!.x > points[i - 1]!.y / points[i - 1]!.x;
  const fresh = await Promise.all(points.map(async (p, i) => (grows(i) || grows(i + 1) ? ((await ask(p)) ?? p) : p)));
  let average = Infinity;
  let total = 0;
  return longestRun(fresh).map((p) => {
    const y = Math.max(total, Math.min(p.y, p.x * average));
    average = y / p.x;
    total = y;
    return { ...p, y };
  });
}

/**
 * xMaxTokens is in whole tokens. A point without a route is skipped, its neighbours cover it.
 * null: no market, that is fewer than two points on a curve or no quote for the smallest sale.
 * Errors of the Quoter are not caught.
 */
export async function buildCurves(
  q: Quoter, coin: { type: string; decimals: number }, xMaxTokens: number,
): Promise<Curves | null> {
  const asker = (from: string, to: string, decimalsOut: number) => async ({ x, raw }: Input): Promise<Point | null> => {
    const quote = await q.quote(from, to, raw);
    return quote && quote.amountOut > 0n ? { x, raw, y: Number(quote.amountOut) / 10 ** decimalsOut, quote } : null;
  };

  const buys = await sample(
    grid(GRID_MIN_USD, GRID_MAX_USD).map((x) => ({ x, raw: toRaw(x, USDC.decimals) })),
    asker(USDC.type, coin.type, coin.decimals),
  );
  const low = buys[0];
  const high = buys.at(-1);
  if (!low || !high || low === high) return null;

  // S starts exactly at B of the smallest entry, otherwise S(B($50)) is outside the grid. Its x comes from the
  // quoted amounts, not from the capped buy curve: x and what is quoted must not differ.
  const bottom = low.quote.amountOut;
  const ahead = toRaw(xMaxTokens, coin.decimals);
  const top = high.quote.amountOut + ahead;
  const whole = (raw: bigint) => Number(raw) / 10 ** coin.decimals;
  const raws = grid(whole(bottom), whole(top)).map((x, i) =>
    i === 0 ? bottom : i === GRID_POINTS - 1 ? top : toRaw(x, coin.decimals));
  // S(X_max + Q) − S(X_max) lies between X_max and the top. Without a point at X_max it is a part of one long chord,
  // and in a drained pool the interpolation gives it $0: the nearest inner point moves there.
  const gap = (raw: bigint) => Math.abs(Math.log(Number(raw) / Number(ahead)));
  const nearest = raws.slice(1, -1).sort((a, b) => gap(a) - gap(b))[0]!;
  if (ahead > bottom) raws[raws.indexOf(nearest)] = ahead;
  // With few decimals neighbours round to the same amount.
  const inputs = [...new Set(raws)].map((raw) => ({ x: whole(raw), raw }));
  const sells = await sample(inputs, asker(coin.type, USDC.type, USDC.decimals));
  if (sells.length < 2 || sells[0]!.x !== low.y) return null;

  return {
    coinType: coin.type,
    buy: buys.map((p) => ({ usd: p.x, tokens: p.y })),
    sell: sells.map((p) => ({ tokens: p.x, usd: p.y })),
    feePct: low.quote.feePct, // the route of the smallest entry: price impact does not push it to other pools
    stamp: { source: 'Cetus Aggregator', at: low.quote.at },
  };
}
