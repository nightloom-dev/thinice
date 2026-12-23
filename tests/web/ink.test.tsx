import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { iceState, penText, Struck } from '../../components/ink/marks.tsx';
import { BROKEN_LOSS_PCT, CRACKING_LOSS_PCT } from '../../lib/thresholds.ts';

test('жест меняется на тех же границах, что и вердикт', () => {
  const back = (lossPct: number) => 100 - lossPct;
  expect(iceState(100, back(CRACKING_LOSS_PCT - 0.1))).toBe('holds');
  expect(iceState(100, back(CRACKING_LOSS_PCT))).toBe('cracks');
  expect(iceState(100, back(BROKEN_LOSS_PCT - 0.1))).toBe('cracks');
  expect(iceState(100, back(BROKEN_LOSS_PCT))).toBe('through');
});

test('перо не знает минуса, тире и многоточия', () => {
  expect(penText('−65% – 7 — wait…')).not.toMatch(/[−–—…]/);
});

test('зачёркнутая сумма остаётся текстом, штрих скрыт от чтения с экрана', () => {
  const html = renderToStaticMarkup(<Struck amountUsd={2000} backUsd={707} />);
  expect(html).toContain('$2,000');
  expect(html).toContain('aria-hidden="true"');
});
