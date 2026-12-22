import { expect, test } from 'vitest';
import { claimStatuses } from '../../lib/ai/template.ts';
import type { CheckId, ExplainInput, Status } from '../../src/contracts/index.ts';

type Type = ExplainInput['claims'][number]['type'];

const ALL: CheckId[] = ['mint', 'freeze', 'upgrade', 'sellable', 'clusters'];
const checks = (over: Partial<Record<CheckId, Status>> = {}) =>
  ALL.map((id) => ({ id, status: over[id] ?? ('ok' as Status), title: '', detail: '', source: '' }));
const status = (type: Type, list?: ExplainInput['checks']) =>
  claimStatuses({
    verdict: { level: 'solid', reason: { checkId: 'entry', text: '', lossUsd: 1 }, preliminary: false },
    facts: [],
    claims: [{ quote: 'q', type }],
    checks: list,
  })[0]!.status;

const TOPICS: [Type, CheckId[]][] = [
  ['safety', ['mint', 'freeze', 'upgrade', 'sellable']],
  ['holders', ['clusters']],
  ['liquidity', ['sellable']],
];

test.each(TOPICS)('%s: every check of the topic is ok, so supported', (type) => {
  expect(status(type, checks())).toBe('supported');
});

test.each(TOPICS)('%s: danger or warn on its own check gives contradicted, even next to unknown', (type, ids) => {
  for (const id of ids) {
    expect(status(type, checks({ [id]: 'danger' }))).toBe('contradicted');
    expect(status(type, checks({ [ids[0]!]: 'unknown', [id]: 'warn' }))).toBe('contradicted');
  }
});

test.each(TOPICS)('%s: an unknown or missing check of the topic gives not checkable', (type, ids) => {
  for (const id of ids) {
    expect(status(type, checks({ [id]: 'unknown' }))).toBe('not checkable');
    expect(status(type, checks().filter((check) => check.id !== id))).toBe('not checkable');
  }
  expect(status(type, [])).toBe('not checkable');
  expect(status(type)).toBe('not checkable');
});

test.each(TOPICS)('%s: checks of other topics do not change the status', (type, ids) => {
  const others = Object.fromEntries(ALL.filter((id) => !ids.includes(id)).map((id) => [id, 'danger']));
  expect(status(type, checks(others))).toBe('supported');
});

test('a price prediction and other are always not checkable', () => {
  for (const type of ['price_target', 'other'] as const) {
    expect(status(type, checks())).toBe('not checkable');
    expect(status(type, checks({ mint: 'danger', sellable: 'danger', clusters: 'danger' }))).toBe('not checkable');
  }
});
