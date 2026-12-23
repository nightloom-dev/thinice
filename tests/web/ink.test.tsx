import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { Struck } from '../../components/ink/marks.tsx';
import { iceState, penText } from '../../components/ink/pen.ts';
import { decide } from '../../lib/verdict.ts';
import { input } from '../verdict/helpers.ts';

test('жест меняется на тех же границах, что и вердикт', () => {
  const gesture = { solid: 'holds', cracking: 'cracks', broken: 'through' } as const;
  for (const back of [1000, 970, 969.99, 850.01, 850]) {
    expect([back, iceState(1000, back)]).toEqual([back, gesture[decide(input({ returnedUsd: back })).level]]);
  }
  // Ровно 3%: формула (1 - back / amount) * 100 давала здесь 3.0000000000000027.
  for (const usd of [100, 2000, 5000]) expect(iceState(usd, usd - (usd * 3) / 100)).toBe('holds');
});

test('вердикт не solid — галочки нет, даже если потеря мала', () => {
  expect(iceState(1000, 995, true)).toBe('cracks');
  expect(iceState(1000, 500, true)).toBe('through');
});

test('перо не знает минуса, тире и многоточия', () => {
  expect(penText('−65% – 7 — wait…')).not.toMatch(/[−–—…]/);
});

test('зачёркнутая сумма остаётся текстом, штрих скрыт от чтения с экрана', () => {
  const html = renderToStaticMarkup(<Struck amountUsd={2000} backUsd={707} />);
  expect(html).toContain('$2,000');
  expect(html).toContain('aria-hidden="true"');
});
