import { expect, test } from 'vitest';
import { claimStatuses } from '../../lib/ai/template.ts';
import type { ExplainInput, Verdict } from '../../src/contracts/index.ts';

type Type = ExplainInput['claims'][number]['type'];
type CheckId = Verdict['reason']['checkId'];

const status = (quote: string, verdict: Partial<Verdict> = {}, type: Type = 'safety') =>
  claimStatuses({
    verdict: { level: 'solid', reason: { checkId: 'exit', text: '', lossUsd: 1 }, preliminary: false, ...verdict },
    facts: [],
    claims: [{ quote, type }],
  })[0]!.status;
const because = (checkId: CheckId, level: Verdict['level'] = 'broken', lossUsd: number | null = 1) =>
  ({ level, reason: { checkId, text: '', lossUsd } });

test.each(['No honeypot!', 'You can sell', 'fully sellable'])('solid доказывает «%s» (AC-6)', (quote) => {
  expect(status(quote)).toBe('supported');
  expect(status(quote, { preliminary: true })).toBe('not checkable');
});

test.each([
  '$50M liquidity', '100,000 holders', 'top 10 hold only 5%', 'team is doxxed', 'backed by Binance',
  'team tokens vested', 'ликвидность заблокирована', 'Liquidity is locked', 'LP locking next week',
  'burning the LP', 'timelocked liquidity', 'Fully audited', 'mint is disabled', 'safe',
  'no honeypot, LP locked',
])('solid не подтверждает «%s»', (quote) => {
  expect(status(quote)).toBe('not checkable');
});

test('прогноз цены и other всегда not checkable (AC-6)', () => {
  for (const type of ['price_target', 'other'] as const) {
    expect(status('no honeypot', {}, type)).toBe('not checkable');
    expect(status('100% safe', because('mint'), type)).toBe('not checkable');
  }
});

test.each(['safe', '100% safe'])('broken опровергает «%s»', (quote) => {
  expect(status(quote, because('exit'))).toBe('contradicted');
});

test.each<[string, CheckId]>([
  ['mint is disabled', 'mint'], ['no freeze', 'freeze'], ['contract is immutable', 'upgrade'],
  ['no honeypot', 'sellable'], ['deep liquidity', 'exit'], ['no insiders', 'queue'],
])('«%s» опровергает только причина %s', (quote, checkId) => {
  expect(status(quote, because(checkId))).toBe('contradicted');
  expect(status(quote, because(checkId === 'exit' ? 'mint' : 'exit'))).toBe('not checkable');
});

test.each(['$50k liquidity', 'team is doxxed', 'LP burned'])('причина exit не опровергает «%s»', (quote) => {
  expect(status(quote, because('exit', 'cracking'), 'liquidity')).toBe('not checkable');
});

test('cracking из-за unknown (без суммы) ничего не опровергает', () => {
  expect(status('no insiders', because('clusters', 'cracking', null), 'holders')).toBe('not checkable');
  expect(status('100% safe', because('clusters', 'cracking', null))).toBe('not checkable');
});
