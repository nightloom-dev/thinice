import { expect, test } from 'vitest';
import { claimStatuses } from '../../lib/ai/template.ts';
import type { ExplainInput, Verdict } from '../../src/contracts/index.ts';

type Type = ExplainInput['claims'][number]['type'];

const statuses = (verdict: Partial<Verdict>, types: Type[], quote = 'quote') =>
  claimStatuses({
    verdict: { level: 'solid', reason: { checkId: 'exit', text: '', lossUsd: 1 }, preliminary: false, ...verdict },
    facts: [],
    claims: types.map((type) => ({ quote, type })),
  }).map((claim) => claim.status);

const all: Type[] = ['price_target', 'safety', 'liquidity', 'holders', 'other'];

test('solid: проверяемое подтверждено, прогноз цены и прочее — нет (AC-6)', () => {
  expect(statuses({}, all)).toEqual(['not checkable', 'supported', 'supported', 'supported', 'not checkable']);
});

test('предварительный solid ничего не подтверждает', () => {
  expect(statuses({ preliminary: true }, all)).toEqual(all.map(() => 'not checkable'));
});

test('broken опровергает safety и тему причины, но не прогноз цены', () => {
  expect(statuses({ level: 'broken' }, all))
    .toEqual(['not checkable', 'contradicted', 'contradicted', 'not checkable', 'not checkable']);
  expect(statuses({ level: 'broken', reason: { checkId: 'queue', text: '', lossUsd: 1 } }, ['liquidity', 'holders']))
    .toEqual(['not checkable', 'contradicted']);
});

test('cracking из-за unknown (без суммы) ничего не опровергает', () => {
  expect(statuses({ level: 'cracking', reason: { checkId: 'clusters', text: '', lossUsd: null } }, all))
    .toEqual(all.map(() => 'not checkable'));
});

test.each(['Liquidity is locked', 'LP burned', 'Fully audited'])('«%s» мы не проверяем', (quote) => {
  expect(statuses({}, ['safety', 'liquidity'], quote)).toEqual(['not checkable', 'not checkable']);
});
