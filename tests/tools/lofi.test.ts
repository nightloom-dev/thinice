import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import type { Curves } from '../../src/contracts/curve.ts';
import { compare, REFERENCE } from '../../tools/lofi.ts';

// Кривые, записанные `npm run check -- --record` на живой сети.
const recorded = (name: string) => JSON.parse(readFileSync(`tests/fixtures/lofi/${name}.json`, 'utf8')) as Curves;
const rows = (report: string) => report.split('\n').slice(1);

test.each(['default', 'no-tide'])('записанные кривые %s сходятся с таблицей §6.2', (name) => {
  const { ok, report } = compare(recorded(name));
  expect(ok).toBe(true);
  expect(rows(report)).toHaveLength(REFERENCE.length);
  expect(report).not.toContain('РАСХОЖДЕНИЕ');
});

test('продажа на 5% дешевле — расхождение, строки за допуском помечены', () => {
  const c = recorded('default');
  const { ok, report } = compare({ ...c, sell: c.sell.map((p) => ({ ...p, usd: p.usd * 0.95 })) });
  expect(ok).toBe(false);
  expect(rows(report)[0]).toContain('РАСХОЖДЕНИЕ'); // $100: потеря 6.5% вместо 1.6%
  expect(rows(report).at(-1)).toMatch(/ok$/); // $20,000: +3 п.п. внутри допуска ±4.1
});

test('вход за пределами сетки — расхождение, а не пропуск строки', () => {
  const c = recorded('default');
  const { ok, report } = compare({ ...c, buy: c.buy.slice(0, -1) });
  expect(ok).toBe(false);
  expect(rows(report).at(-1)).toMatch(/—.*РАСХОЖДЕНИЕ$/);
});
