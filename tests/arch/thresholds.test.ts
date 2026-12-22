import { expect, test } from 'vitest';
import { sources } from './files.ts';

// INV-12: числовая константа (в любом регистре) или сравнение с дробью вне lib/thresholds.ts — это порог не на своём месте.
const THRESHOLD = /\bconst \w+(: number)? = -?\d[\d._]*( \* \d[\d._]*)*;|[<>]=?\s*0?\.\d/;

test('пороги объявлены только в lib/thresholds.ts', () => {
  const found = sources('lib', 'app', 'components')
    .filter(([file]) => file !== 'lib/thresholds.ts')
    .flatMap(([file, text]) => text.split('\n').flatMap((line, i) => (THRESHOLD.test(line) ? [`${file}:${i + 1} ${line.trim()}`] : [])));
  expect(found).toEqual([]);
});

test('правило видит порог', () => {
  expect(THRESHOLD.test('const BROKEN_PCT = 15;')).toBe(true);
  expect(THRESHOLD.test('const weekHours = 7 * 24;')).toBe(true);
  expect(THRESHOLD.test('if (loss > 0.15) return')).toBe(true);
});
