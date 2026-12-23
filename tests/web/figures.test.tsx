import { expect, test } from 'vitest';
import { figures } from '../../components/snapshot';
import type { CardSnapshot } from '../../src/contracts';

const holds = (iceHoldsUsd: number | null) => figures({
  id: 'x', coinType: '0x1::a::A', symbol: 'A', amountUsd: 100, checkpoint: 1, createdAt: '2026-12-22T14:32:05Z', pricesAt: '2026-12-22T14:32:05Z',
  verdict: { level: 'solid', preliminary: false, reason: { checkId: 'exit', text: 't', lossUsd: 1 } },
  iceHoldsUsd, returnedUsd: 99, queueUsd: null,
} satisfies CardSnapshot)[0]!;

test("'Ice holds up to' rounds down: 149.6 is '$149'", () => {
  expect(holds(149.6)).toMatchObject({ label: 'Ice holds up to', value: '$149' });
});

test("the ice does not hold: it says so, without '$0'", () => {
  expect(holds(null)).toMatchObject({ label: 'Ice holds up to', value: 'Ice doesn’t hold', note: expect.stringMatching(/^Even the smallest entry/) });
  expect(JSON.stringify(holds(null))).not.toContain('$0');
});
