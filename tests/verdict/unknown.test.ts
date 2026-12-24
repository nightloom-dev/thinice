import { describe, expect, test } from 'vitest';
import { decide } from '../../lib/verdict.ts';
import { input } from './helpers.ts';

// INV-14, AC-13: «не удалось проверить» никогда не зелёное.
describe.each(['mint', 'freeze', 'upgrade', 'sellable'] as const)('%s', (id) => {
  test.each(['unknown', null] as const)('%s не даёт solid', (status) => {
    const v = decide(input({}, { [id]: status }));
    expect(v.level).toBe('cracking');
    expect(v.reason).toMatchObject({ checkId: id, lossUsd: null });
    expect(v.reason.text).toContain('$1,000');
  });
});

test('кластеры unknown — cracking, не preliminary (A-17)', () => {
  expect(decide(input({}, { clusters: 'unknown' }))).toMatchObject({ level: 'cracking', preliminary: false });
});

test('нет кривой — cracking (A-17)', () => {
  expect(decide(input({ returnedUsd: null }))).toMatchObject({ level: 'cracking', reason: { checkId: 'exit', lossUsd: null } });
});

test('кластеры ещё считаются — preliminary и не solid (A-27)', () => {
  expect(decide(input({}, { clusters: null }))).toMatchObject({ level: 'cracking', preliminary: true, reason: { checkId: 'clusters' } });
});

// Нечисловой вход — то же, что «нет кривой» (A-17).
test.each([
  [{ returnedUsd: NaN }, 'exit'],
  [{ returnedUsd: Infinity }, 'exit'],
  [{ entryUsd: 0, returnedUsd: 0 }, 'exit'],
  [{ entryUsd: NaN }, 'exit'],
  [{ clusterQueueUsd: NaN }, 'queue'],
  [{ clustersSupplyPct: NaN }, 'clusters'],
])('%o — cracking без NaN в причине', (over, checkId) => {
  const v = decide(input(over));
  expect(v).toMatchObject({ level: 'cracking', reason: { checkId, lossUsd: null } });
  expect(v.reason.text).not.toContain('NaN');
});

test('проверка кластеров неполная: найденная группа названа, пустая — «не смогли проверить»', () => {
  const text = (clustersSupplyPct: number | null) => decide(input({ clustersSupplyPct }, { clusters: 'unknown' })).reason.text;
  expect(text(1.2)).toBe('Linked wallets were only partly checked for your $1,000');
  expect(text(0)).toBe('Could not check linked wallets for your $1,000');
  expect(text(null)).toBe('Could not check linked wallets for your $1,000');
});
