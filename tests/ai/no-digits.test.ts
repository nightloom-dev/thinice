import { describe, expect, test } from 'vitest';
import { explanation, render } from '../../lib/ai/render.ts';
import type { ExplainInput, Verdict } from '../../src/contracts/index.ts';

const verdict: Verdict = {
  level: 'broken',
  reason: { checkId: 'exit', text: 'You lose $1,045.36 if price returns.', lossUsd: 1045.36 },
  preliminary: false,
};
const input: ExplainInput = {
  verdict,
  facts: [{ id: 'exit_usd', value: '$954.64', about: 'If price returns to where it was before you bought, you keep' }],
  claims: [],
};

describe('AI does not make up numbers', () => {
  test('placeholders are replaced with values from the code', () => {
    expect(explanation(input, 'You keep {{exit_usd}}. Again: {{exit_usd}}.')).toEqual({
      text: 'You keep $954.64. Again: $954.64.', by: 'ai', claims: [],
    });
  });

  test.each([
    ['digit outside a placeholder', 'You keep {{exit_usd}}, about 29% less.'],
    ['non-ASCII digit', 'You lose ½ of it.'],
    ['unknown placeholder', 'You keep {{profit_usd}}.'],
    ['placeholder from the prototype', 'You keep {{constructor}}.'],
    ['unclosed placeholder', 'You keep {{exit_usd.'],
    ['empty answer', '  '],
    ['the word "scam"', 'This looks like a Scam.'],
    ['the word "insider"', 'INSIDERS hold {{exit_usd}}.'],
  ])('%s → template', (_, text) => {
    expect(render(text, input.facts)).toBeNull();
    expect(explanation(input, text)).toEqual(explanation(input, null));
  });

  test('a value with $ is inserted literally', () => {
    expect(render('{{a}}', [{ id: 'a', value: "$& $1", about: '' }])).toBe("$& $1");
  });
});

describe('the same numbers without AI', () => {
  test('the template carries the level, the reason and every value, the verdict does not change', () => {
    const before = structuredClone(input);
    const result = explanation(input, null);
    expect(result.by).toBe('template');
    expect(result.text).toContain('Danger: ');
    expect(result.text).toContain(verdict.reason.text);
    expect(result.text).toContain('$954.64');
    expect(input).toEqual(before);
  });

  test('a reason without a final period gets one, a reason with a period does not get a second', () => {
    const say = (text: string) => explanation({ ...input, verdict: { ...verdict, reason: { ...verdict.reason, text } } }, null).text;
    expect(say('A contract controls minting')).toContain('A contract controls minting.\n');
    expect(say('You lose $5.')).toContain('You lose $5.\n');
  });

  test.each([
    ['exit', 'Danger: you could lose a large part of this money.'],
    ['sellable', 'No way out: you could lose all of this money.'],
  ] as const)('first line for broken, reason %s', (checkId, line) => {
    const result = explanation({ ...input, verdict: { ...verdict, reason: { ...verdict.reason, checkId } } }, null);
    expect(result.text.split('\n')[0]).toBe(line);
  });

  test('a preliminary verdict is called preliminary', () => {
    const result = explanation({ ...input, verdict: { ...verdict, preliminary: true } }, null);
    expect(result.text).toContain('still checking linked wallets');
  });
});
