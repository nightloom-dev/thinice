import type { Curves } from '../../src/contracts/curve.ts';
import type { Quote, Quoter } from '../../src/contracts/market.ts';
import { USDC } from '../../src/contracts/network.ts';
import { CURVE_RISE_MAX_PCT, GRID_MAX_USD, GRID_MIN_USD, GRID_POINTS } from '../thresholds.ts';

// x goes in and y comes out, both in whole units; raw is x in minimal units.
type Input = { x: number; raw: bigint };
type Point = Input & { y: number; quote: Quote };

const toRaw = (x: number, decimals: number) => BigInt(Math.round(x * 10 ** decimals));

const grid = (from: number, to: number) =>
  Array.from({ length: GRID_POINTS }, (_, i) =>
    i === 0 ? from : i === GRID_POINTS - 1 ? to : from * (to / from) ** (i / (GRID_POINTS - 1)));

// Drops the fewest points. Of equally long runs the one with the lower prices wins: it promises less.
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

// The average price must not grow with x: a rise above CURVE_RISE_MAX_PCT is a wrong quote and is dropped, a
// smaller one is capped, so the user is never promised more than a smaller trade gets.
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

/** xMaxTokens is in whole tokens. null: no market. */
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

  // S must start exactly at B of the smallest entry, otherwise S(B($50)) is outside the grid. x comes from
  // the quoted amounts, not from the capped buy curve.
  const bottom = low.quote.amountOut;
  const top = high.quote.amountOut + toRaw(xMaxTokens, coin.decimals);
  const whole = (raw: bigint) => Number(raw) / 10 ** coin.decimals;
  const raws = grid(whole(bottom), whole(top)).map((x, i) =>
    i === 0 ? bottom : i === GRID_POINTS - 1 ? top : toRaw(x, coin.decimals));
  const inputs = [...new Set(raws)].map((raw) => ({ x: whole(raw), raw }));
  const sells = await sample(inputs, asker(coin.type, USDC.type, USDC.decimals));
  if (sells.length < 2 || sells[0]!.x !== low.y) return null;

  return {
    coinType: coin.type,
    buy: buys.map((p) => ({ usd: p.x, tokens: p.y })),
    sell: sells.map((p) => ({ tokens: p.x, usd: p.y })),
    feePct: low.quote.feePct, // the smallest entry: larger ones are pushed to other pools by price impact
    stamp: { source: 'Cetus Aggregator', at: low.quote.at },
  };
}
