import { describe, expect, test } from 'vitest';
import { entryTiming } from '../../lib/liquidity.ts';
import { feeGap, fomo, mistakesUsd, overpaidPool, thinIce, tilt, tiltTokens } from '../../lib/wallet/diagnose.ts';
import type { Trade } from '../../lib/wallet/history.ts';
import type { Candle, Pool } from '../../src/contracts/market.ts';
import type { Diagnosis } from '../../src/contracts/wallet.ts';

const HOUR = 3_600_000;
const AT = Date.parse('2026-12-10T12:20:00Z');
const NOW = AT + 48 * HOUR;

const buy = (price: Partial<NonNullable<Trade['price']>> | null = {}, side: Trade['side'] = 'buy'): Trade => ({
  digest: 'd',
  at: new Date(AT).toISOString(),
  side,
  token: { coinType: '0x7::t::T', symbol: 'T', decimals: 6, amount: 1n },
  quote: { coinType: '0x2::sui::SUI', symbol: 'SUI', decimals: 9, amount: 1n },
  price: price && { pool: 'p', before: 100, after: 105, quoteType: '0x2::sui::SUI', ...price },
});

test('thin ice: a move of exactly 5% costs A·(1 − √(p0/p1)), a smaller one is not a mistake', () => {
  expect(thinIce(buy(), 1000)).toMatchObject({ kind: 'thin_ice', symbol: 'T', estimate: false });
  expect(thinIce(buy(), 1000)!.costUsd).toBeCloseTo(1000 * (1 - Math.sqrt(100 / 105)), 9);
  expect(thinIce(buy({ after: 104.99 }), 1000)).toBeNull();
  expect(thinIce(buy({ after: 90 }, 'sell'), 1000)).toBeNull();
  expect(thinIce(buy(null), 1000)).toBeNull();
});

/**
 * Start hours relative to the hour of the trade: a day with the range low…high, close four hours earlier, the
 * price a day later.
 */
function candles({ low = 3, high = 103, fourHoursAgo = 80, later = 60 } = {}): Candle[] {
  const hour = AT - (AT % HOUR);
  const make = (offset: number, close: number, lo = close, hi = close): Candle =>
    ({ at: new Date(hour + offset * HOUR).toISOString(), open: close, high: hi, low: lo, close });
  return [make(-30, 80), make(-10, 80, low, high), make(-4, fourHoursAgo), make(0, 100), make(23, later), make(24, 1)];
}

const run = (c: Candle[], now = NOW, trade = buy()) =>
  fomo(trade, { amountUsd: 1000, priceUsd: 120, priceBeforeUsd: 100, candles: c }, entryTiming, now);

describe('FOMO', () => {
  test('top 3% of the range and 25% growth: the mistake costs from the execution price to the close of the last hour before +24h', () => {
    // Hour +24 closes later than +24h, so it does not count.
    expect(run(candles())).toMatchObject({ kind: 'fomo', costUsd: 500 });
    expect(run(candles({ later: 150 }))).toMatchObject({ costUsd: 0 });
  });

  test('just below the range or growth boundary: no diagnosis', () => {
    expect(run(candles({ high: 103.02 }))).toBeNull();
    expect(run(candles({ fourHoursAgo: 80.01 }))).toBeNull();
  });

  test('a day has not passed since the trade, there are no candles after it, or it is a sale: no diagnosis', () => {
    expect(run(candles(), AT + 24 * HOUR - 1)).toBeNull();
    expect(run(candles().slice(0, 3))).toBeNull();
    expect(run([])).toBeNull();
    expect(run(candles(), NOW, buy({}, 'sell'))).toBeNull();
  });
});

describe('tilt', () => {
  const MIN = 60_000;
  const deal = (digest: string, side: Trade['side'], coin: string, minute: number, usd: number | null, qty = 100, decimals = 0) => ({
    usd,
    trade: {
      ...buy(null, side),
      digest,
      at: new Date(AT + minute * MIN).toISOString(),
      token: { coinType: coin, symbol: coin, decimals, amount: BigInt(qty) },
    },
  });
  /** Enter A for $500, exit for `back`; buy B `minute` minutes later for `size` and sell B for half. */
  const story = ({ back = 450, minute = 30, size = 500, paid = 500 } = {}) => [
    deal('in', 'buy', 'A', -60, paid),
    deal('out', 'sell', 'A', 0, back),
    deal('revenge', 'buy', 'B', minute, size),
    deal('exit', 'sell', 'B', minute + 90, size / 2),
  ];

  test('exactly 30 minutes, a loss of exactly 10% and $50, exactly the previous size: the mistake costs the loss of this buy', () => {
    expect(tilt(story())).toEqual([expect.objectContaining({ kind: 'tilt', digest: 'revenge', costUsd: 250, estimate: false })]);
  });

  test('minute 31, a loss below 10% or $50, a size below the previous one: no diagnosis', () => {
    expect(tilt(story({ minute: 30.001 }))).toEqual([]);
    expect(tilt(story({ back: 450.01 }))).toEqual([]);                    // less than $50 and less than 10%
    expect(tilt(story({ paid: 600, back: 541, size: 600 }))).toEqual([]); // $59, but less than 10%
    expect(tilt(story({ paid: 400, back: 355, size: 400 }))).toEqual([]); // 11%, but $45
    expect(tilt(story({ size: 499.99 }))).toEqual([]);
  });

  test('average entry price: an additional buy and a partial sale split the loss proportionally', () => {
    const [found] = tilt([
      ...story().slice(0, 2),
      deal('held', 'buy', 'B', -90, 100),              // 100 B at $1, before the loss
      deal('revenge', 'buy', 'B', 1, 900),             // 100 B at $9, average $5
      deal('exit', 'sell', 'B', 100, 300, 100),        // half of the position: a $200 loss, half of it goes to the buy
    ]);
    expect(found).toMatchObject({ digest: 'revenge', costUsd: 100 });
  });

  test('not sold or sold at a profit: the loss is not realised; entry price unknown: the closing is not counted', () => {
    expect(tilt(story().slice(0, 3))).toMatchObject([{ costUsd: 0 }]);
    expect(tilt([...story().slice(0, 3), deal('exit', 'sell', 'B', 100, 900)])).toMatchObject([{ costUsd: 0 }]);
    expect(tilt(story().slice(1))).toEqual([]);
    expect(tilt([story()[0]!, deal('gap', 'buy', 'A', -30, null), ...story().slice(1)])).toEqual([]);
  });

  test('the sale of the buy cannot be valued: the loss is unknown and there is no diagnosis; one already sold out stays', () => {
    expect(tilt([...story().slice(0, 3), deal('exit', 'sell', 'B', 100, null)])).toEqual([]);
    expect(tilt([...story().slice(0, 3), deal('exit', 'sell', 'B', 100, 100, 50), deal('more', 'buy', 'B', 200, null)])).toEqual([]); // half is not sold
    expect(tilt([...story().slice(0, 3), deal('exit', 'sell', 'B', 100, 250), deal('more', 'buy', 'B', 200, null)]))
      .toMatchObject([{ digest: 'revenge', costUsd: 250 }]);
  });

  test('fractional amounts: 0.1 and 0.2 sold together as 0.3 leave nothing', () => {
    const found = tilt([
      ...story().slice(0, 2),
      deal('first', 'buy', 'B', 1, 500, 1, 1),
      deal('second', 'buy', 'B', 2, 1000, 2, 1),
      deal('exit', 'sell', 'B', 100, 900, 3, 1),
      deal('gap', 'buy', 'B', 200, null, 1, 1),
    ]);
    expect(found).toMatchObject([{ digest: 'first' }, { digest: 'second' }]);
    expect(found[0]!.costUsd).toBeCloseTo(200, 9);
    expect(found[1]!.costUsd).toBeCloseTo(400, 9);
  });

  test('lots of one unit with 0 decimals: every sale is split evenly between them', () => {
    const found = tilt([
      ...story().slice(0, 2),
      deal('first', 'buy', 'B', 1, 500, 1),
      deal('second', 'buy', 'B', 2, 500, 1),
      deal('half', 'sell', 'B', 100, 300, 1),
      deal('rest', 'sell', 'B', 200, 400, 1),
    ]);
    expect(found).toMatchObject([{ digest: 'first', costUsd: 150 }, { digest: 'second', costUsd: 150 }]);
  });

  test('after a trade without a price the coin stays unknown, and a new buy does not start the position from zero', () => {
    expect(tilt([deal('gap', 'buy', 'A', -90, null), ...story()])).toEqual([]);
  });

  test("prices are needed only for the coins of a 'sale, then buy within the window' pair", () => {
    const trades = [...story(), deal('other', 'buy', 'C', 500, 1)].map((d) => d.trade);
    expect([...tiltTokens(trades)].sort()).toEqual(['A', 'B']);
    expect(tiltTokens(story({ minute: 31 }).map((d) => d.trade)).size).toBe(0);
  });
});

describe('overpaying for the pool', () => {
  const pool = (address: string, feePct: number | null, tvlUsd: number, pair = 'T / SUI'): Pool =>
    ({ address, dex: 'd', pair, feePct, tvlUsd, volume24hUsd: 0, createdAt: null });

  test('a cheap pool with 19% of the liquidity does not count, with 20% it does', () => {
    expect(feeGap([pool('p', 1, 81), pool('cheap', 0.25, 19)], 'p')).toBe(0);
    expect(feeGap([pool('p', 1, 80), pool('cheap', 0.25, 20)], 'p')).toBe(0.75);
    // The coins in the other pool's name are in reverse order; a pool of another pair counts neither in the share nor
    // as a cheap one.
    expect(feeGap([pool('p', 1, 80), pool('cheap', 0.25, 20, 'SUI / T'), pool('other', 0.01, 900, 'T / USDC')], 'p'))
      .toBe(0.75);
  });

  test('a single pool, the own pool is the cheapest or its fee is unknown: no diagnosis', () => {
    expect(feeGap([pool('p', 1, 100)], 'p')).toBe(0);
    expect(feeGap([pool('p', 0.25, 50), pool('dear', 1, 50)], 'p')).toBe(0);
    expect(feeGap([pool('p', null, 50), pool('cheap', 0.25, 50)], 'p')).toBe(0);
    expect(feeGap([pool('cheap', 0.25, 100)], 'p')).toBe(0);
  });

  test('the mistake costs A · the fee difference, and it is an estimate', () => {
    expect(overpaidPool(buy(), 0.75, 1000)).toMatchObject({ kind: 'overpaid_pool', costUsd: 7.5, estimate: true });
  });
});

test('for a trade with two diagnoses the most expensive one goes into the total', () => {
  const d = (digest: string, kind: Diagnosis['kind'], costUsd: number): Diagnosis =>
    ({ kind, digest, at: '', symbol: 'T', costUsd, estimate: false });
  expect(mistakesUsd([d('a', 'thin_ice', 30), d('a', 'fomo', 100), d('b', 'thin_ice', 5)])).toBe(105);
});
