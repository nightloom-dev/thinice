import { expect, test } from 'vitest';
import { sources } from './files.ts';

// INV-12: числовая константа или сравнение с дробью вне lib/thresholds.ts — это порог не на своём месте.
const THRESHOLD = /\bconst [A-Z][A-Z0-9_]*(: number)? = -?[\d._]+|[<>]=?\s*0?\.\d/;
// В lib/ — в любом регистре. В app/ и components/ строчные числа — размеры рисунков (ADR-0013).
const LIB_CONST = /\bconst \w+(: number)? = -?\d[\d._]*( \* \d[\d._]*)*;/;

// Процент или доллары против числа прямо в условии. 0, 1 и 100 — не пороги: знак, «меньше доллара», «всё целиком».
const COMPARED = /(pct|usd)( \?\? \d+)?\)?\s*[<>]=?\s*-?(?!(1|100)(?![\d._]))[1-9]/i;
// В tools/ и app/api/ свои числа бывают (параметры запуска, maxDuration), проценты — нет: это пороги проверок.
const PCT_CONST = /\bconst \w*pct\w*(: number)? = -?\d/i;

const rules = (file: string) => file.startsWith('tools/') ? [COMPARED, PCT_CONST]
  : file.startsWith('app/api/') ? [COMPARED, PCT_CONST, THRESHOLD]
  : file.startsWith('lib/') ? [COMPARED, LIB_CONST, THRESHOLD]
  : [COMPARED, THRESHOLD];
const broken = (file: string, line: string) => rules(file).some((rule) => rule.test(line));

test('пороги объявлены только в lib/thresholds.ts', () => {
  const found = sources('lib', 'app', 'components', 'tools')
    .filter(([file]) => file !== 'lib/thresholds.ts')
    .flatMap(([file, text]) => text.split('\n').flatMap((line, i) => (broken(file, line) ? [`${file}:${i + 1} ${line.trim()}`] : [])));
  expect(found).toEqual([]);
});

test.each([
  ['components/x.tsx', 'const BROKEN_PCT = 15;'],
  ['lib/x.ts', 'const weekHours = 7 * 24;'],
  ['lib/x.ts', 'if (loss > 0.15) return'],
  ['lib/verdict.ts', "if (pct >= 15) return 'broken';"],
  ['components/x.tsx', 'lossPct > 3 ? a : b'],
  ['components/x.tsx', 'lossPct > 1.5 ? a : b'],
  ['components/x.tsx', '(lossPct ?? 0) >= 15 ? a : b'],
  ['app/api/full.ts', 'const brokenPct = 15;'],
  ['tools/check.ts', 'const LIMIT_PCT = 15;'],
])('правило видит порог: %s %s', (file, line) => expect(broken(file, line)).toBe(true));

test.each([
  ['components/x.tsx', 'const width = 640;'],
  ['components/x.tsx', "lossUsd < 1 ? 'less than $1' : a"],
  ['lib/x.ts', 'rangePct >= 100 - PEAK_TOP_RANGE_PCT'],
  ['tools/x.ts', 'export const MAX_USD = 5;'],
  ['app/api/x/route.ts', 'export const maxDuration = 60;'],
])('не порог: %s %s', (file, line) => expect(broken(file, line)).toBe(false));
