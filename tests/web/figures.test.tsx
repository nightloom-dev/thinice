import { renderToStaticMarkup as html } from 'react-dom/server';
import { expect, test } from 'vitest';
import { IceHolds, VerdictPhrase } from '../../components/figures';
import type { Stamp, Verdict } from '../../src/contracts';
import { text } from './text';

const STAMP: Stamp = { source: 'Sui GraphQL', at: '2026-12-22T14:32:05Z' };
const VERDICT: Verdict = {
  level: 'solid', preliminary: false,
  reason: { checkId: 'exit', text: 'you lose $20 of your $1,000', lossUsd: 20 },
};
// Кусок разметки от начала группы до её метки времени.
const figure = (markup: string, label: string) =>
  text(markup.match(new RegExp(`<div class="figure" role="group" aria-label="${label}">.*?</time>`))?.[0] ?? '');

test.each([
  ['solid', 'Safe'],
  ['cracking', 'Thin ice'],
  ['broken', 'Danger'],
] as const)('уровень %s: слово, иконка, главная причина', (level, word) => {
  const markup = html(<VerdictPhrase checking verdict={{ ...VERDICT, level, reason: { checkId: 'mint', text: 'Supply can grow', lossUsd: 1000 } }} />);
  const verdict = markup.match(/role="status" aria-label="Verdict">.*?<\/p><\/div>/)?.[0] ?? '';
  expect(text(verdict)).toContain(`${word} Mint rights: Supply can grow`);
  expect(verdict).toContain(`tone-${level}`);
  expect(verdict).toContain('<svg');
});

test('«Ice holds up to» округляется вниз: 149.6 — «$149»', () => {
  expect(figure(html(<IceHolds iceHoldsUsd={149.6} stamp={STAMP} />), 'Ice holds up to')).toContain('$149 Sui GraphQL');
});

test('лёд не держит — так и написано, без «$0»', () => {
  const markup = html(<IceHolds iceHoldsUsd={null} stamp={STAMP} />);
  expect(figure(markup, 'Ice holds up to')).toContain('Ice doesn&#x27;t hold Even the smallest entry');
  expect(markup).not.toContain('$0');
});

test('предварительный вердикт помечен, а причина пометки не врёт при ошибке кластеров', () => {
  const verdict: Verdict = { ...VERDICT, level: 'cracking', preliminary: true };
  const phrase = (v: Verdict, checking: boolean) => text(html(<VerdictPhrase verdict={v} checking={checking} />));
  expect(phrase(verdict, true)).toContain('Preliminary verdict: still checking linked wallets.');
  expect(phrase(verdict, false)).toContain('Preliminary verdict: linked wallets were not checked.');
  expect(phrase(VERDICT, true)).not.toContain('Preliminary');
});
