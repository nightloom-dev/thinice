import { expect, test } from 'vitest';
import { decide } from '../../lib/verdict.ts';
import { input } from './helpers.ts';

test('всё чисто — solid с причиной в долларах', () => {
  expect(decide(input())).toEqual({
    level: 'solid',
    preliminary: false,
    reason: { checkId: 'exit', text: 'If price returns to where it was before you bought, you lose $10 of your $1,000', lossUsd: 10 },
  });
});

test.each([
  [970, 'solid'],
  [969.99, 'cracking'],
  [850.01, 'cracking'],
  [850, 'broken'],
])('S(Q) = %d из 1000 — %s', (returnedUsd, level) => {
  expect(decide(input({ returnedUsd })).level).toBe(level);
});

test('сумма известна как предел — потеря «at least», уровень тот же', () => {
  expect(decide(input({ clusterQueueUsd: 33 }), { queue: true })).toMatchObject({
    level: 'broken', reason: { checkId: 'queue', text: 'If linked wallets sell first, you lose at least $967 of your $1,000', lossUsd: 967 },
  });
  expect(decide(input({ returnedUsd: 600 }), { returned: true }).reason.text).toContain('you lose at least $400 of your $1,000');
});

// Как `usdSmall` на экране: рядом стоит «$0.40», и «$0» с ним спорит.
test.each([
  [1, 0.96, '$0.04 of your $1'],
  [1, 0.004, '$1 of your $1'],
  [1, 0.996, 'under $0.01 of your $1'],
  [1, 1, '$0 of your $1'],
  [0.5, 0.1, '$0.40 of your $0.50'],
  [2.4, 1, '$1 of your $2'],
  [20000, 18765.4, '$1,235 of your $20,000'],
])('вход %d, вернётся %d — теряете %s', (entryUsd, returnedUsd, lose) => {
  expect(decide(input({ entryUsd, returnedUsd })).reason.text).toBe(`If price returns to where it was before you bought, you lose ${lose}`);
});

test('очередь: потеря меньше доллара — тоже с центами', () => {
  const lose = (clusterQueueUsd: number, queue?: boolean) => decide(input({ entryUsd: 1, returnedUsd: 1, clusterQueueUsd }), { queue }).reason;
  expect(lose(0.6)).toMatchObject({ checkId: 'queue', text: 'If linked wallets sell first, you lose $0.40 of your $1' });
  expect(lose(0.04, true)).toMatchObject({ checkId: 'queue', text: 'If linked wallets sell first, you lose at least $0.96 of your $1' });
});

test.each([
  [850.01, 'solid'],
  [850, 'cracking'],
  [500.01, 'cracking'],
  [500, 'broken'],
])('остаётся за кластером %d из 1000 — %s', (clusterQueueUsd, level) => {
  expect(decide(input({ clusterQueueUsd })).level).toBe(level);
});

test.each([
  [4.99, 'solid'],
  [5, 'cracking'],
])('кластеры держат %d%% — %s', (clustersSupplyPct, level) => {
  expect(decide(input({ clustersSupplyPct })).level).toBe(level);
});

test.each([
  [6.6912, '6.69%'],
  [12.345, '12.35%'],
])('доля кластеров %d в причине — как на экране, до сотых: %s', (clustersSupplyPct, share) => {
  expect(decide(input({ clustersSupplyPct })).reason.text).toBe(`Linked wallets hold ${share} of supply and can sell before your $1,000`);
});

// AC-2: TreasuryCap у обычного адреса приходит как mint = danger.
test.each(['mint', 'freeze', 'upgrade', 'sellable'] as const)('%s danger — broken', (id) => {
  expect(decide(input({}, { [id]: 'danger' }))).toMatchObject({ level: 'broken', reason: { checkId: id, lossUsd: 1000 } });
});

test('продать нельзя и права danger — главная sellable (ADR-0027: No way out)', () => {
  expect(decide(input({}, { mint: 'danger', sellable: 'danger' })).reason).toMatchObject({ checkId: 'sellable', lossUsd: 1000 });
});

test('вход на пике — cracking; комиссия пула и warn в правах цвет не меняют', () => {
  expect(decide(input({}, { entry: 'warn' }))).toMatchObject({ level: 'cracking', reason: { checkId: 'entry' } });
  expect(decide(input({}, { entry: 'unknown', mint: 'warn', pool_fee: 'warn' })).level).toBe('solid');
});

test('главная причина — самая дорогая', () => {
  const v = decide(input({ returnedUsd: 800, clusterQueueUsd: 300 }));
  expect(v.reason).toMatchObject({ checkId: 'queue', lossUsd: 700 });
});

test('причина объясняет итоговый уровень, а не более мягкий', () => {
  const v = decide(input({ returnedUsd: 800, clusterQueueUsd: 600 }, { mint: 'unknown' }));
  expect(v).toMatchObject({ level: 'broken', reason: { checkId: 'exit', lossUsd: 200 } });
});
