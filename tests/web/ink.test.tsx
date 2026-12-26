import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { Struck } from '../../components/ink/marks.tsx';
import { backText, growth, iceOf, iceState, lossLevel, lossText, pct, penText, percent, queueLevel, roundUsd, sharePct, STROKE, usdSmall } from '../../components/ink/pen.ts';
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

test('сумма меньше доллара — с центами: «under» у известной суммы читался бы как предел', () => {
  expect([0.4, 0.97, 0.005, 0.994].map(usdSmall)).toEqual(['$0.40', '$0.97', '$0.01', '$0.99']);
  expect([0.9999, 0.996].map(usdSmall)).toEqual(['$1', '$1']);
  expect([0.001, 0.0049].map(usdSmall)).toEqual(['under $0.01', 'under $0.01']);
  expect([0, 1, 1.4, 12.1, 1_851.89].map(usdSmall)).toEqual(['$0', '$1', '$1', '$12', '$1,852']);
  expect([backText(0.4), backText(0.4, true), backText(1, true)]).toEqual(['$0.40', 'under $0.40', 'under $1']);
  // Округлённое число — то же, что на экране; меньше половины цента в ноль не превращается.
  expect([0.404, 0.9999, 0.001, 0, 12.6].map(roundUsd)).toEqual([0.4, 1, 0.001, 0, 13]);
});

test('предел в словах округлён в свою сторону: сумма вверх, потеря и рост вниз', () => {
  expect([backText(12.1, true), backText(12.1)]).toEqual(['under $13', '$12']);
  expect([lossText(-0.989, true), lossText(-0.004, true), lossText(-0.989)]).toEqual(['−98% or worse', '0% or worse', '−99%']);
  expect([growth(6_190, true), growth(6_190)]).toEqual(['62×', 'about 63×']);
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

test('доля меньше процента — с десятой: потеря есть — «0%» не пишем', () => {
  expect([-0.002, -0.0096, 0.004, -0.01, -0.052, 0.18].map(pct)).toEqual(['−0.2%', '−1%', '+0.4%', '−1%', '−5%', '+18%']);
  // Меньше 0.05 % — уже ноль, и минуса у него нет.
  expect([0, -0.0004, 0.0004].map(pct)).toEqual(['0%', '0%', '0%']);
});

test('перо не знает минуса, тире и многоточия', () => {
  expect(penText('−65% – 7 — wait…')).not.toMatch(/[−–—…]/);
});

test('мелкая сумма под росчерком читается: перо тоньше одной черты, размах ниже цифр, а изгибов столько же', () => {
  const drawn = (state: 'cracks' | 'through', small: boolean) => {
    const markup = renderToStaticMarkup(<Struck amountUsd={6424} state={state} small={small} />);
    const d = / d="([^"]*)"/.exec(markup)![1]!;
    const ys = [...d.matchAll(/-?\d+ (-?\d+)/g)].map(([, y]) => Number(y));
    return { d, pen: Number(/stroke-width:([\d.]+)px/.exec(markup)?.[1]), reach: Math.max(...ys) - Math.min(...ys), top: Math.min(...ys), bottom: Math.max(...ys) };
  };
  const small = drawn('through', true);
  expect(small.d).toBe(STROKE.throughSmall);
  expect(small.pen).toBeLessThan(drawn('cracks', true).pen);
  // Цифра занимает примерно от 28 до 78 % высоты строки: её верх и низ открыты.
  expect(small.top).toBeGreaterThan(35);
  expect(small.bottom).toBeLessThan(72);
  expect(small.reach).toBeLessThan(drawn('through', false).reach * 0.6);
  // Тот же жест: три подъёма и два возврата.
  expect(small.d.match(/C/g)).toHaveLength(5);
});

test('узкое слово: росчерк с меньшим числом изгибов тем же пером, одна черта и подчёркивание прежние', () => {
  const drawn = (state: 'holds' | 'cracks' | 'through', narrow: boolean) => renderToStaticMarkup(<Struck state={state} narrow={narrow}>5k</Struck>);
  expect(drawn('through', true)).toContain(`d="${STROKE.throughSmall}"`);
  expect(drawn('through', true)).not.toContain('stroke-width');
  expect(STROKE.throughSmall.match(/C/g)!.length).toBeLessThan(STROKE.through.match(/C/g)!.length);
  for (const state of ['holds', 'cracks'] as const) expect(drawn(state, true)).toBe(drawn(state, false));
});

test('зачёркнутая сумма остаётся текстом, штрих скрыт от чтения с экрана', () => {
  const html = renderToStaticMarkup(<Struck amountUsd={2000} backUsd={707} />);
  expect(html).toContain('$2,000');
  expect(html).toContain('aria-hidden="true"');
});

test('доля выпуска: две цифры после точки, как в тексте проверки; ненулевая — не «0%»', () => {
  expect([6.69, 12.3456, 30, 0.0131, 0.002, 0].map(sharePct)).toEqual(['6.69%', '12.35%', '30%', '0.01%', 'under 0.01%', '0%']);
});

test('сдвиг цены и комиссия: три значащие цифры, мелкая комиссия не округляется до сотых', () => {
  expect([47.6190476, 3.1549, 0.25, 0.005, 0].map(percent)).toEqual(['47.6%', '3.15%', '0.25%', '0.005%', '0%']);
});
