import { renderToStaticMarkup as html } from 'react-dom/server';
import { expect, test } from 'vitest';
import { IceHolds } from '../../components/figures';
import type { Stamp } from '../../src/contracts';
import { text } from './text';

const STAMP: Stamp = { source: 'Sui GraphQL', at: '2026-12-22T14:32:05Z' };
// Кусок разметки от начала группы до её метки времени.
const figure = (markup: string, label: string) =>
  text(markup.match(new RegExp(`<div class="figure" role="group" aria-label="${label}">.*?</time>`))?.[0] ?? '');

test('«Ice holds up to» округляется вниз: 149.6 — «$149»', () => {
  expect(figure(html(<IceHolds iceHoldsUsd={149.6} stamp={STAMP} />), 'Ice holds up to')).toContain('$149 Sui GraphQL');
});

test('лёд не держит — так и написано, без «$0»', () => {
  const markup = html(<IceHolds iceHoldsUsd={null} stamp={STAMP} />);
  expect(figure(markup, 'Ice holds up to')).toContain('Ice doesn&#x27;t hold Even the smallest entry');
  expect(markup).not.toContain('$0');
});
