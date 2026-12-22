import { describe, expect, test } from 'vitest';
import { decide } from '../../lib/verdict.ts';
import { input } from './helpers.ts';

// "Could not check" is never green.
describe.each(['mint', 'freeze', 'upgrade', 'sellable'] as const)('%s', (id) => {
  test.each(['unknown', null] as const)('%s does not give solid', (status) => {
    const v = decide(input({}, { [id]: status }));
    expect(v.level).toBe('cracking');
    expect(v.reason).toMatchObject({ checkId: id, lossUsd: null });
    expect(v.reason.text).toContain('$1,000');
  });
});

test('clusters unknown: cracking, not preliminary', () => {
  expect(decide(input({}, { clusters: 'unknown' }))).toMatchObject({ level: 'cracking', preliminary: false });
});

test('no curve: cracking', () => {
  expect(decide(input({ returnedUsd: null }))).toMatchObject({ level: 'cracking', reason: { checkId: 'exit', lossUsd: null } });
});

test('clusters are still being computed: preliminary and not solid', () => {
  expect(decide(input({}, { clusters: null }))).toMatchObject({ level: 'cracking', preliminary: true, reason: { checkId: 'clusters' } });
});

// Non-numeric input is the same as no curve.
test.each([
  [{ returnedUsd: NaN }, 'exit'],
  [{ returnedUsd: Infinity }, 'exit'],
  [{ entryUsd: 0, returnedUsd: 0 }, 'exit'],
  [{ entryUsd: NaN }, 'exit'],
  [{ clusterQueueUsd: NaN }, 'queue'],
  [{ clustersSupplyPct: NaN }, 'clusters'],
])('%o is cracking without NaN in the reason', (over, checkId) => {
  const v = decide(input(over));
  expect(v).toMatchObject({ level: 'cracking', reason: { checkId, lossUsd: null } });
  expect(v.reason.text).not.toContain('NaN');
});
