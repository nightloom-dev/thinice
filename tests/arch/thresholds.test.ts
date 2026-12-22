import { expect, test } from 'vitest';
import { sources } from './files.ts';

// INV-12: числовая константа или сравнение с дробью вне lib/thresholds.ts — это порог не на своём месте.
const THRESHOLD = /\bconst [A-Z][A-Z0-9_]*(: number)? = -?[\d._]+|[<>]=?\s*0?\.\d/;
// В lib/ — в любом регистре. В app/ и components/ строчные числа — размеры рисунков (ADR-0013).
const LIB_CONST = /\bconst \w+(: number)? = -?\d[\d._]*( \* \d[\d._]*)*;/;

test('пороги объявлены только в lib/thresholds.ts', () => {
  const found = sources('lib', 'app', 'components')
    .filter(([file]) => file !== 'lib/thresholds.ts')
    .flatMap(([file, text]) => text.split('\n').flatMap((line, i) => (THRESHOLD.test(line) || (file.startsWith('lib/') && LIB_CONST.test(line)) ? [`${file}:${i + 1} ${line.trim()}`] : [])));
  expect(found).toEqual([]);
});

test('правило видит порог', () => {
  expect(THRESHOLD.test('const BROKEN_PCT = 15;')).toBe(true);
  expect(LIB_CONST.test('const weekHours = 7 * 24;')).toBe(true);
  expect(THRESHOLD.test('if (loss > 0.15) return')).toBe(true);
});
