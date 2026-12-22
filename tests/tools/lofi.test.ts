import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import type { Curves } from '../../src/contracts/curve.ts';
import { compare, REFERENCE } from '../../tools/lofi.ts';

// Curves recorded with `npm run check -- --record` on the live network.
const recorded = (name: string) => JSON.parse(readFileSync(`tests/fixtures/lofi/${name}.json`, 'utf8')) as Curves;
const rows = (report: string) => report.split('\n').slice(1);

test.each(['default', 'no-tide'])('recorded %s curves match the reference table', (name) => {
  const { ok, report } = compare(recorded(name));
  expect(ok).toBe(true);
  expect(rows(report)).toHaveLength(REFERENCE.length);
  expect(report).not.toContain('MISMATCH');
});

test('a sale 5% cheaper is a mismatch, rows outside the tolerance are marked', () => {
  const c = recorded('default');
  const { ok, report } = compare({ ...c, sell: c.sell.map((p) => ({ ...p, usd: p.usd * 0.95 })) });
  expect(ok).toBe(false);
  expect(rows(report)[0]).toContain('MISMATCH'); // $100: a 6.5% loss instead of 1.6%
  expect(rows(report).at(-1)).toMatch(/ok$/); // $20,000: +3 pp is within the ±4.1 tolerance
});

test('an entry beyond the grid is a mismatch, not a skipped row', () => {
  const c = recorded('default');
  const { ok, report } = compare({ ...c, buy: c.buy.slice(0, -1) });
  expect(ok).toBe(false);
  expect(rows(report).at(-1)).toMatch(/—.*MISMATCH$/);
});
