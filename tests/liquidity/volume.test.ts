import { expect, test } from 'vitest';
import { volumeQuality } from '../../lib/liquidity.ts';
import type { Trade } from '../../src/contracts/market.ts';

const trade = (address: string, side: Trade['side'], usd: number): Trade =>
  ({ at: '2026-12-22T12:00:00Z', address, side, usd });

test.each([
  [95, 'warn', '100%'],
  [94.9, 'ok', '0%'],
])('зеркальность: купил на 100, продал на %d — %s', (sold, status, share) => {
  const check = volumeQuality([trade('a', 'buy', 100), trade('a', 'sell', sold)]);
  expect(check).toMatchObject({ id: 'volume', status });
  expect(check.detail).toContain(`${share} of volume`);
});

test.each([
  [200, 'warn'],
  [202, 'ok'],
])('порог доли: у зеркального адреса $200 против $%d у остальных — %s', (other, status) => {
  const check = volumeQuality([trade('a', 'buy', 100), trade('a', 'sell', 100), trade('b', 'buy', other)]);
  expect(check.status).toBe(status);
});

test('меньше 500 сделок: считаем по тому, что есть, и называем число', () => {
  const check = volumeQuality([trade('a', 'buy', 10), trade('b', 'sell', 10), trade('c', 'buy', 10)]);
  expect(check.status).toBe('ok');
  expect(check.detail).toContain('last 3 trades');
});

test('чистый поток — только по 10 крупнейшим продавцам, с учётом их покупок', () => {
  const sellers = Array.from({ length: 10 }, (_, i) => trade(`s${i}`, 'sell', 200));
  const check = volumeQuality([...sellers, trade('s0', 'buy', 500), trade('small', 'sell', 100)]);
  expect(check.detail).toContain('The top 10 sellers sold $1,500 more than they bought');
});

test('крупнейшие продавцы купили больше, чем продали', () => {
  expect(volumeQuality([trade('a', 'buy', 300), trade('a', 'sell', 100)]).detail).toContain('sold $200 less than they bought');
});

test('пустая история (и отказ источника) — unknown', () => {
  expect(volumeQuality([])).toMatchObject({ id: 'volume', status: 'unknown' });
});
