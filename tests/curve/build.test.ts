import { describe, expect, test } from 'vitest';
import { buildCurves, buy, iceHoldsUsd, queueBestUsd, queueUsd, returnedUsd, sell } from '../../lib/curve.ts';
import type { Quoter } from '../../src/contracts/market.ts';

const COIN = { type: '0x2::test::TEST', decimals: 9 };
const X_MAX = 10_000_000;
const AT = '2026-12-22T00:00:00.000Z';

// Constant-product pool in minimal units: $1M (6 decimals) against 1e9 tokens (9 decimals), fee 0.25%.
const USD = 10n ** 12n;
const TOKENS = 10n ** 18n;

type Call = { buying: boolean; amountIn: bigint; amountOut: bigint };
// tune gets the honest output and may change it; null is "no route".
function quoter(tune: (c: Call, seen: number) => bigint | null = (c) => c.amountOut, tokens = TOKENS) {
  const calls: Call[] = [];
  const q: Quoter = {
    async quote(from, to, amountIn) {
      const buying = to === COIN.type;
      expect(buying ? from : to).toMatch(/::usdc::USDC$/);
      const [reserveIn, reserveOut] = buying ? [USD, tokens] : [tokens, USD];
      const net = (amountIn * 9975n) / 10_000n;
      const call = { buying, amountIn, amountOut: (reserveOut * net) / (reserveIn + net) };
      const seen = calls.filter((c) => c.buying === buying && c.amountIn === amountIn).length;
      calls.push(call);
      const amountOut = tune(call, seen);
      return amountOut === null ? null : { amountIn, amountOut, feePct: 0.25, dexes: ['CETUS'], router: null, at: AT };
    },
  };
  return { q, calls };
}

const usd = (dollars: number) => BigInt(dollars) * 10n ** 6n;
const build = (q: Quoter) => buildCurves(q, COIN, X_MAX);

describe('buildCurves', () => {
  test('12 points on each curve, from $50 to B($20,000) + X_max', async () => {
    const { q, calls } = quoter();
    const c = (await build(q))!;
    expect(calls).toHaveLength(24);
    expect(c.buy).toHaveLength(12);
    expect(c.sell).toHaveLength(12);
    expect([c.buy[0]!.usd, c.buy.at(-1)!.usd]).toEqual([50, 20_000]);
    expect(c.sell[0]!.tokens).toBe(c.buy[0]!.tokens);
    expect(c.sell.at(-1)!.tokens).toBe(c.buy.at(-1)!.tokens + X_MAX);
    expect(c).toMatchObject({ coinType: COIN.type, feePct: 0.25, stamp: { source: 'Cetus Aggregator', at: AT } });
    expect(returnedUsd(c, 50)).not.toBeNull();
    expect(iceHoldsUsd(c)).not.toBeNull();
  });

  test('ends of S are quoted in exact minimal units', async () => {
    const { q, calls } = quoter();
    await build(q);
    const bought = calls.filter((c) => c.buying);
    const sold = calls.filter((c) => !c.buying);
    expect(bought[0]!.amountIn).toBe(usd(50));
    expect(bought.at(-1)!.amountIn).toBe(usd(20_000));
    expect(sold[0]!.amountIn).toBe(bought[0]!.amountOut);
    expect(sold.at(-1)!.amountIn).toBe(bought.at(-1)!.amountOut + BigInt(X_MAX) * 10n ** 9n);
  });

  test('the queue behind X_max has a value for the largest entry, whatever the rounding', async () => {
    for (let i = 1; i <= 100; i++) {
      const xMax = (12_345_678 * i) / 7;
      const c = (await buildCurves(quoter().q, COIN, xMax))!;
      expect(queueUsd(c, 20_000, xMax), `X = ${xMax}`).not.toBeNull();
      expect(sell(c, c.sell.at(-1)!.tokens * 1.001)).toBeNull();
    }
  });

  test('the queue behind X_max is priced when X_max drains the pool', async () => {
    const xMax = 5e9; // five times the coins of the pool
    const c = (await buildCurves(quoter().q, COIN, xMax))!;
    expect(c.sell).toHaveLength(12);
    const sold = (tokens: number) => (1e6 * tokens * 0.9975) / (1e9 + tokens * 0.9975);
    for (const a of [1000, 5000, 20_000]) {
      const exact = sold(xMax + buy(c, a)!) - sold(xMax);
      expect(Math.abs(queueUsd(c, a, xMax)! / exact - 1), `A = ${a}`).toBeLessThan(0.02);
    }
  });

  test('no route at all is null', async () => {
    expect(await build(quoter(() => null).q)).toBeNull();
  });

  test('no route for selling is null', async () => {
    expect(await build(quoter((c) => (c.buying ? c.amountOut : null)).q)).toBeNull();
  });

  test('a missing point is covered by its neighbours', async () => {
    const full = (await build(quoter().q))!;
    let buys = 0;
    let sells = 0;
    const holed = (await build(quoter((c) => ((c.buying ? ++buys : ++sells) === 6 ? null : c.amountOut)).q))!;
    expect(holed.buy).toHaveLength(11);
    expect(holed.sell).toHaveLength(11);
    const q = full.sell[5]!.tokens;
    expect(sell(holed, q)! / sell(full, q)!).toBeCloseTo(1, 3);
  });

  test('without a route above some size the curves end earlier', async () => {
    const c = (await build(quoter((call) => (call.buying && call.amountIn > usd(5_000) ? null : call.amountOut)).q))!;
    const top = c.buy.at(-1)!;
    expect(top.usd).toBeLessThanOrEqual(5_000);
    expect(c.sell.at(-1)!.tokens).toBe(top.tokens + X_MAX);
  });

  test('a point that breaks the average price is quoted again', async () => {
    const honest = (await build(quoter().q))!;
    let buys = 0;
    const { q, calls } = quoter((c, seen) => (c.buying && ++buys === 6 && !seen ? c.amountOut * 2n : c.amountOut));
    expect(await build(q)).toEqual(honest);
    expect(calls).toHaveLength(26);
  });

  test('a point that stays 0.1% above the previous average is capped and kept', async () => {
    let previous: Call | undefined;
    let target: bigint | undefined;
    let buys = 0;
    const { q } = quoter((c) => {
      if (!c.buying) return c.amountOut;
      if (++buys === 5) previous = c;
      if (buys === 6) target = c.amountIn;
      return c.amountIn === target ? (previous!.amountOut * c.amountIn * 1001n) / (previous!.amountIn * 1000n) : c.amountOut;
    });
    const { buy } = (await build(q))!;
    expect(buy).toHaveLength(12);
    expect(buy[5]!.tokens / buy[5]!.usd).toBeCloseTo(buy[4]!.tokens / buy[4]!.usd, 6);
  });

  test('an overpriced inner point is dropped, its neighbours cover it', async () => {
    const full = (await build(quoter().q))!;
    let target: bigint | undefined;
    let buys = 0;
    const { q } = quoter((c) => {
      if (c.buying && ++buys === 6) target = c.amountIn;
      return c.buying && c.amountIn === target ? c.amountOut * 2n : c.amountOut;
    });
    const c = (await build(q))!;
    expect(c.buy).toEqual(full.buy.filter((_, i) => i !== 5));
    expect(buy(c, full.buy[5]!.usd)! / full.buy[5]!.tokens).toBeCloseTo(1, 2);
  });

  // A wrong quote that stays after the retry costs only its own point.
  test.each([
    ['underpriced first', 0, 5n, 6n],
    ['underpriced middle', 5, 5n, 6n],
    ['overpriced last', 11, 6n, 5n],
  ])('an %s buy is the only one dropped', async (_, index, mul, div) => {
    const honest = quoter();
    const full = (await build(honest.q))!;
    const target = honest.calls.filter((c) => c.buying)[index]!.amountIn;
    const { q } = quoter((c) => (c.buying && c.amountIn === target ? (c.amountOut * mul) / div : c.amountOut));
    expect((await build(q))!.buy).toEqual(full.buy.filter((_, i) => i !== index));
  });

  test.each([0, X_MAX])('an overpriced top buy is dropped, S ends at the last kept B, X_max = %i', async (xMax) => {
    const overpriced = (c: Call) => (c.buying && c.amountIn === usd(20_000) ? (c.amountOut * 6n) / 5n : c.amountOut);
    const { q, calls } = quoter(overpriced);
    const c = (await buildCurves(q, COIN, xMax))!;
    expect(c.buy).toHaveLength(11);
    expect(returnedUsd(c, 20_000)).toBeNull();
    const kept = calls.find((call) => call.buying && Math.abs(Number(call.amountOut) / 1e9 - c.buy.at(-1)!.tokens) < 1e-6)!;
    const sold = calls.filter((call) => !call.buying).map((call) => call.amountIn);
    expect(sold).toContain(kept.amountOut + BigInt(xMax) * 10n ** 9n);
    expect(c.sell.map((p) => p.tokens)).toEqual(sold.slice(0, c.sell.length).map((raw) => Number(raw) / 1e9));
  });

  // A flat tail: above $900 the router pays `tail` dollars, less for the biggest sales when they fall.
  test.each([
    ['flat', () => 900n],
    ['falling', (tokens: bigint) => (tokens > 5_000_000n * 10n ** 9n ? 880n : 900n)],
  ])('with a %s tail of S selling more never returns less', async (_, tail) => {
    const { q } = quoter((c) => {
      const paid = usd(Number(tail(c.amountIn)));
      return c.buying || c.amountOut < usd(900) ? c.amountOut : paid;
    });
    const c = (await build(q))!;
    const top = c.sell.at(-1)!.tokens;
    let previous = 0;
    for (let i = 0; i <= 2_000; i++) {
      const tokens = c.sell[0]!.tokens * (top / c.sell[0]!.tokens) ** (i / 2_000);
      const got = sell(c, Math.min(tokens, top))!;
      expect(got).toBeGreaterThanOrEqual(previous);
      previous = got;
    }
    for (const x of [2_000_000, 3_000_000, 6_000_000, 9_000_000]) {
      expect(queueUsd(c, 1_000, x)).toBeGreaterThanOrEqual(0);
      expect(queueBestUsd(c, 1_000, x)).toBeGreaterThanOrEqual(0);
    }
  });

  test('grid points that round to the same amount are quoted once', async () => {
    // 0 decimals and no buy route above $100: S spans only a few whole tokens. A token is $10 to buy, $8 to sell.
    const { q } = quoter((c) => (!c.buying ? c.amountIn * usd(8) : c.amountIn > usd(100) ? null : c.amountIn / usd(10)));
    const c = (await buildCurves(q, { ...COIN, decimals: 0 }, 0))!;
    c.sell.slice(1).forEach((p, i) => expect(p.tokens).toBeGreaterThan(c.sell[i]!.tokens));
  });

  test('an error of the source is passed up', async () => {
    const q: Quoter = { quote: () => Promise.reject(new Error('UPSTREAM_UNAVAILABLE')) };
    await expect(build(q)).rejects.toThrow('UPSTREAM_UNAVAILABLE');
  });
});
