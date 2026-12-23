import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { Struck } from '../../components/ink/marks.tsx';
import { iceOf, iceState, lossLevel, penText, queueLevel } from '../../components/ink/pen.ts';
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

test('исход с чужими продажами: границы очереди из вердикта, но не мягче своего выхода', () => {
  for (const back of [900, 850.01, 850, 600, 500.01, 500, 19]) {
    const level = decide(input({ returnedUsd: 1000, clusterQueueUsd: back })).level;
    expect([back, queueLevel(1000, back, lossLevel(1000, 1000))]).toEqual([back, level]);
  }
  expect(queueLevel(1000, 900, 'cracking')).toBe('cracking');
  expect(iceOf('solid', true)).toBe('cracks');
});

test('нет числа — нет галочки', () => {
  expect(iceState(1000, NaN)).toBe('through');
  expect(queueLevel(1000, NaN, 'solid')).toBe('broken');
});

test('перо не знает минуса, тире и многоточия', () => {
  expect(penText('−65% – 7 — wait…')).not.toMatch(/[−–—…]/);
});

test('зачёркнутая сумма остаётся текстом, штрих скрыт от чтения с экрана', () => {
  const html = renderToStaticMarkup(<Struck amountUsd={2000} backUsd={707} />);
  expect(html).toContain('$2,000');
  expect(html).toContain('aria-hidden="true"');
});
