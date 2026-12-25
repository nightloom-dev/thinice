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

describe('AI не придумывает числа (AC-15, INV-15)', () => {
  test('метки заменяются значениями кода', () => {
    expect(explanation(input, 'You keep {{exit_usd}}. Again: {{exit_usd}}.')).toEqual({
      text: 'You keep $954.64. Again: $954.64.', by: 'ai', claims: [],
    });
  });

  test.each([
    ['цифра вне метки', 'You keep {{exit_usd}}, about 29% less.'],
    ['не-ASCII цифра', 'You lose ½ of it.'],
    ['неизвестная метка', 'You keep {{profit_usd}}.'],
    ['метка из прототипа', 'You keep {{constructor}}.'],
    ['незакрытая метка', 'You keep {{exit_usd.'],
    ['пустой ответ', '  '],
    ['слово «scam»', 'This looks like a Scam.'],
    ['слово «insider»', 'INSIDERS hold {{exit_usd}}.'],
  ])('%s → шаблон', (_, text) => {
    expect(render(text, input.facts)).toBeNull();
    expect(explanation(input, text)).toEqual(explanation(input, null));
  });

  test('значение с $ подставляется буквально', () => {
    expect(render('{{a}}', [{ id: 'a', value: "$& $1", about: '' }])).toBe("$& $1");
  });
});

describe('без AI те же числа (AC-7)', () => {
  test('шаблон несёт уровень, причину и все значения, вердикт не меняется', () => {
    const before = structuredClone(input);
    const result = explanation(input, null);
    expect(result.by).toBe('template');
    expect(result.text).toContain('Danger: ');
    expect(result.text).toContain(verdict.reason.text);
    expect(result.text).toContain('$954.64');
    expect(input).toEqual(before);
  });

  test('причина без точки в конце её получает, с точкой — не вторую', () => {
    const say = (text: string) => explanation({ ...input, verdict: { ...verdict, reason: { ...verdict.reason, text } } }, null).text;
    expect(say('A contract controls minting')).toContain('A contract controls minting.\n');
    expect(say('You lose $5.')).toContain('You lose $5.\n');
  });

  test.each([
    ['exit', 'Danger: you could lose a large part of this money.'],
    ['sellable', 'No way out: you could lose all of this money.'],
  ] as const)('первая строка при broken, причина %s', (checkId, line) => {
    const result = explanation({ ...input, verdict: { ...verdict, reason: { ...verdict.reason, checkId } } }, null);
    expect(result.text.split('\n')[0]).toBe(line);
  });

  test('предварительный вердикт назван предварительным', () => {
    const result = explanation({ ...input, verdict: { ...verdict, preliminary: true } }, null);
    expect(result.text).toContain('still checking linked wallets');
  });
});
