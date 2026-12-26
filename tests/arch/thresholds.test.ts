import { expect, test } from 'vitest';
import { sources } from './files.ts';

// A numeric constant or a comparison with a fraction outside lib/thresholds.ts is a threshold in the wrong place.
const THRESHOLD = /\bconst [A-Z][A-Z0-9_]*(: number)? = -?[\d._]+|[<>]=?\s*0?\.\d/;
// In lib/ names of any case count. In app/ and components/ lowercase numbers are drawing sizes.
const LIB_CONST = /\bconst \w+(: number)? = -?\d[\d._]*( \* \d[\d._]*)*;/;

// Percent or dollars compared with a number right in a condition. 0, 1 and 100 are not thresholds: sign, "less than a
// dollar", "all of it".
const COMPARED = /(pct|usd)( \?\? \d+)?\)?\s*[<>]=?\s*-?(?!(1|100)(?![\d._]))[1-9]/i;
// tools/ and app/api/ may have their own numbers (launch parameters, maxDuration) but not percentages: those are
// check thresholds.
const PCT_CONST = /\bconst \w*pct\w*(: number)? = -?\d/i;

const rules = (file: string) => file.startsWith('tools/') ? [COMPARED, PCT_CONST]
  : file.startsWith('app/api/') ? [COMPARED, PCT_CONST, THRESHOLD]
  : file.startsWith('lib/') ? [COMPARED, LIB_CONST, THRESHOLD]
  : [COMPARED, THRESHOLD];
const broken = (file: string, line: string) => rules(file).some((rule) => rule.test(line));

test('thresholds are declared only in lib/thresholds.ts', () => {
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
])('the rule catches a threshold: %s %s', (file, line) => expect(broken(file, line)).toBe(true));

test.each([
  ['components/x.tsx', 'const width = 640;'],
  ['components/x.tsx', "lossUsd < 1 ? 'less than $1' : a"],
  ['lib/x.ts', 'rangePct >= 100 - PEAK_TOP_RANGE_PCT'],
  ['tools/x.ts', 'export const MAX_USD = 5;'],
  ['app/api/x/route.ts', 'export const maxDuration = 60;'],
])('not a threshold: %s %s', (file, line) => expect(broken(file, line)).toBe(false));
