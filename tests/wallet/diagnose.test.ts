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

test('тонкий лёд: сдвиг ровно 5% — ошибка A·(1 − √(p0/p1)), меньше — нет', () => {
  expect(thinIce(buy(), 1000)).toMatchObject({ kind: 'thin_ice', symbol: 'T', estimate: false });
  expect(thinIce(buy(), 1000)!.costUsd).toBeCloseTo(1000 * (1 - Math.sqrt(100 / 105)), 9);
  expect(thinIce(buy({ after: 104.99 }), 1000)).toBeNull();
  expect(thinIce(buy({ after: 90 }, 'sell'), 1000)).toBeNull();
  expect(thinIce(buy(null), 1000)).toBeNull();
});

/** Часы начала относительно часа сделки: сутки с диапазоном low…high, close четырьмя часами раньше, цена через сутки. */
function candles({ low = 3, high = 103, fourHoursAgo = 80, later = 60 } = {}): Candle[] {
  const hour = AT - (AT % HOUR);
  const make = (offset: number, close: number, lo = close, hi = close): Candle =>
    ({ at: new Date(hour + offset * HOUR).toISOString(), open: close, high: hi, low: lo, close });
  return [make(-30, 80), make(-10, 80, low, high), make(-4, fourHoursAgo), make(0, 100), make(23, later), make(24, 1)];
}

const run = (c: Candle[], now = NOW, trade = buy()) =>
  fomo(trade, { amountUsd: 1000, priceUsd: 120, priceBeforeUsd: 100, candles: c }, entryTiming, now);

describe('FOMO', () => {
  test('верхние 3% диапазона и рост 25% — цена ошибки от цены исполнения до close последнего часа к +24ч', () => {
    // Час +24 закрывается позже, чем +24ч: он не в счёт.
    expect(run(candles())).toMatchObject({ kind: 'fomo', costUsd: 500 });
    expect(run(candles({ later: 150 }))).toMatchObject({ costUsd: 0 });
  });

  test('чуть ниже границы диапазона или роста — диагноза нет', () => {
    expect(run(candles({ high: 103.02 }))).toBeNull();
    expect(run(candles({ fourHoursAgo: 80.01 }))).toBeNull();
  });

  test('суток после сделки ещё нет, свечей после неё нет или это продажа — диагноза нет', () => {
    expect(run(candles(), AT + 24 * HOUR - 1)).toBeNull();
    expect(run(candles().slice(0, 3))).toBeNull();
    expect(run([])).toBeNull();
    expect(run(candles(), NOW, buy({}, 'sell'))).toBeNull();
  });
});

describe('тильт', () => {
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
  /** Вход в A за $500, выход за `back`; покупка B через `minute` минут на `size` и продажа B за половину. */
  const story = ({ back = 450, minute = 30, size = 500, paid = 500 } = {}) => [
    deal('in', 'buy', 'A', -60, paid),
    deal('out', 'sell', 'A', 0, back),
    deal('revenge', 'buy', 'B', minute, size),
    deal('exit', 'sell', 'B', minute + 90, size / 2),
  ];

  test('ровно 30 минут, убыток ровно 10% и $50, размер ровно прежний — цена ошибки: убыток этой покупки', () => {
    expect(tilt(story())).toEqual([expect.objectContaining({ kind: 'tilt', digest: 'revenge', costUsd: 250, estimate: false })]);
  });

  test('31-я минута, убыток меньше 10% или $50, размер меньше прежнего — диагноза нет', () => {
    expect(tilt(story({ minute: 30.001 }))).toEqual([]);
    expect(tilt(story({ back: 450.01 }))).toEqual([]);                    // меньше $50 и меньше 10%
    expect(tilt(story({ paid: 600, back: 541, size: 600 }))).toEqual([]); // $59, но меньше 10%
    expect(tilt(story({ paid: 400, back: 355, size: 400 }))).toEqual([]); // 11%, но $45
    expect(tilt(story({ size: 499.99 }))).toEqual([]);
  });

  test('средняя цена входа: докупка и частичная продажа делят убыток пропорционально', () => {
    const [found] = tilt([
      ...story().slice(0, 2),
      deal('held', 'buy', 'B', -90, 100),              // 100 B по $1, ещё до убытка
      deal('revenge', 'buy', 'B', 1, 900),             // 100 B по $9, средняя $5
      deal('exit', 'sell', 'B', 100, 300, 100),        // половина позиции: убыток $200, на покупку — половина
    ]);
    expect(found).toMatchObject({ digest: 'revenge', costUsd: 100 });
  });

  test('не продано или продано в плюс — убыток не реализован; цена входа неизвестна — закрытие не считаем', () => {
    expect(tilt(story().slice(0, 3))).toMatchObject([{ costUsd: 0 }]);
    expect(tilt([...story().slice(0, 3), deal('exit', 'sell', 'B', 100, 900)])).toMatchObject([{ costUsd: 0 }]);
    expect(tilt(story().slice(1))).toEqual([]);
    expect(tilt([story()[0]!, deal('gap', 'buy', 'A', -30, null), ...story().slice(1)])).toEqual([]);
  });

  test('продажу покупки нечем оценить — убыток неизвестен, диагноза нет; уже распроданная остаётся', () => {
    expect(tilt([...story().slice(0, 3), deal('exit', 'sell', 'B', 100, null)])).toEqual([]);
    expect(tilt([...story().slice(0, 3), deal('exit', 'sell', 'B', 100, 100, 50), deal('more', 'buy', 'B', 200, null)])).toEqual([]); // половина не продана
    expect(tilt([...story().slice(0, 3), deal('exit', 'sell', 'B', 100, 250), deal('more', 'buy', 'B', 200, null)]))
      .toMatchObject([{ digest: 'revenge', costUsd: 250 }]);
  });

  test('дробные количества: 0.1 и 0.2, проданные разом на 0.3, распроданы без остатка', () => {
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

  test('лоты по одной штуке при 0 decimals: каждая продажа делится между ними пополам', () => {
    const found = tilt([
      ...story().slice(0, 2),
      deal('first', 'buy', 'B', 1, 500, 1),
      deal('second', 'buy', 'B', 2, 500, 1),
      deal('half', 'sell', 'B', 100, 300, 1),
      deal('rest', 'sell', 'B', 200, 400, 1),
    ]);
    expect(found).toMatchObject([{ digest: 'first', costUsd: 150 }, { digest: 'second', costUsd: 150 }]);
  });

  test('после сделки без цены монета остаётся неизвестной, и новая покупка не начинает позицию с нуля', () => {
    expect(tilt([deal('gap', 'buy', 'A', -90, null), ...story()])).toEqual([]);
  });

  test('цены нужны только монетам пары «продажа — покупка в окне»', () => {
    const trades = [...story(), deal('other', 'buy', 'C', 500, 1)].map((d) => d.trade);
    expect([...tiltTokens(trades)].sort()).toEqual(['A', 'B']);
    expect(tiltTokens(story({ minute: 31 }).map((d) => d.trade)).size).toBe(0);
  });
});

describe('переплата за пул', () => {
  const pool = (address: string, feePct: number | null, tvlUsd: number, pair = 'T / SUI'): Pool =>
    ({ address, dex: 'd', pair, feePct, tvlUsd, volume24hUsd: 0, createdAt: null });

  test('дешёвый пул с 19% ликвидности не в счёт, с 20% — в счёт', () => {
    expect(feeGap([pool('p', 1, 81), pool('cheap', 0.25, 19)], 'p')).toBe(0);
    expect(feeGap([pool('p', 1, 80), pool('cheap', 0.25, 20)], 'p')).toBe(0.75);
    // Монеты в имени другого пула — в обратном порядке; пул чужой пары не считается ни в долю, ни в дешёвые.
    expect(feeGap([pool('p', 1, 80), pool('cheap', 0.25, 20, 'SUI / T'), pool('other', 0.01, 900, 'T / USDC')], 'p'))
      .toBe(0.75);
  });

  test('один пул, свой пул самый дешёвый или его комиссия неизвестна — диагноза нет', () => {
    expect(feeGap([pool('p', 1, 100)], 'p')).toBe(0);
    expect(feeGap([pool('p', 0.25, 50), pool('dear', 1, 50)], 'p')).toBe(0);
    expect(feeGap([pool('p', null, 50), pool('cheap', 0.25, 50)], 'p')).toBe(0);
    expect(feeGap([pool('cheap', 0.25, 100)], 'p')).toBe(0);
  });

  test('цена ошибки — A · разница комиссий, это оценка', () => {
    expect(overpaidPool(buy(), 0.75, 1000)).toMatchObject({ kind: 'overpaid_pool', costUsd: 7.5, estimate: true });
  });
});

test('у сделки с двумя диагнозами в итог идёт самый дорогой', () => {
  const d = (digest: string, kind: Diagnosis['kind'], costUsd: number): Diagnosis =>
    ({ kind, digest, at: '', symbol: 'T', costUsd, estimate: false });
  expect(mistakesUsd([d('a', 'thin_ice', 30), d('a', 'fomo', 100), d('b', 'thin_ice', 5)])).toBe(105);
});
