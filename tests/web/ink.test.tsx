import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { Struck } from '../../components/ink/marks.tsx';
import { backText, growth, iceOf, iceState, lossLevel, lossText, pct, penText, percent, queueLevel, roundUsd, sharePct, STROKE, usdSmall } from '../../components/ink/pen.ts';
import { decide } from '../../lib/verdict.ts';
import { input } from '../verdict/helpers.ts';

test('the gesture changes at the same boundaries as the verdict', () => {
  const gesture = { solid: 'holds', cracking: 'cracks', broken: 'through' } as const;
  for (const back of [1000, 970, 969.99, 850.01, 850]) {
    expect([back, iceState(1000, back)]).toEqual([back, gesture[decide(input({ returnedUsd: back })).level]]);
  }
  // Exactly 3%: the formula (1 - back / amount) * 100 gave 3.0000000000000027 here.
  for (const usd of [100, 2000, 5000]) expect(iceState(usd, usd - (usd * 3) / 100)).toBe('holds');
});

test("an amount under a dollar has cents: 'under' next to a known amount would read as a limit", () => {
  expect([0.4, 0.97, 0.005, 0.994].map(usdSmall)).toEqual(['$0.40', '$0.97', '$0.01', '$0.99']);
  expect([0.9999, 0.996].map(usdSmall)).toEqual(['$1', '$1']);
  expect([0.001, 0.0049].map(usdSmall)).toEqual(['under $0.01', 'under $0.01']);
  expect([0, 1, 1.4, 12.1, 1_851.89].map(usdSmall)).toEqual(['$0', '$1', '$1', '$12', '$1,852']);
  expect([backText(0.4), backText(0.4, true), backText(1, true)]).toEqual(['$0.40', 'under $0.40', 'under $1']);
  // The rounded number is the one on the screen; less than half a cent does not turn into zero.
  expect([0.404, 0.9999, 0.001, 0, 12.6].map(roundUsd)).toEqual([0.4, 1, 0.001, 0, 13]);
});

test('a bound in words is rounded in its own direction: an amount up, a loss and growth down', () => {
  expect([backText(12.1, true), backText(12.1)]).toEqual(['under $13', '$12']);
  expect([lossText(-0.989, true), lossText(-0.004, true), lossText(-0.989)]).toEqual(['−98% or worse', '0% or worse', '−99%']);
  expect([growth(6_190, true), growth(6_190)]).toEqual(['62×', 'about 63×']);
});

test('the verdict is not solid: no tick, even when the loss is small', () => {
  expect(iceState(1000, 995, true)).toBe('cracks');
  expect(iceState(1000, 500, true)).toBe('through');
});

test("an outcome with other sellers' sales: the queue boundaries come from the verdict, but are no softer than your own exit", () => {
  for (const back of [900, 850.01, 850, 600, 500.01, 500, 19]) {
    const level = decide(input({ returnedUsd: 1000, clusterQueueUsd: back })).level;
    expect([back, queueLevel(1000, back, lossLevel(1000, 1000))]).toEqual([back, level]);
  }
  expect(queueLevel(1000, 900, 'cracking')).toBe('cracking');
  expect(iceOf('solid', true)).toBe('cracks');
});

test('no number, no tick', () => {
  expect(iceState(1000, NaN)).toBe('through');
  expect(queueLevel(1000, NaN, 'solid')).toBe('broken');
});

test("a share under one percent has a decimal: there is a loss, so '0%' is not written", () => {
  expect([-0.002, -0.0096, 0.004, -0.01, -0.052, 0.18].map(pct)).toEqual(['−0.2%', '−1%', '+0.4%', '−1%', '−5%', '+18%']);
  // Less than 0.05% is already zero, and it has no minus.
  expect([0, -0.0004, 0.0004].map(pct)).toEqual(['0%', '0%', '0%']);
});

test('the pen has no minus, dash or ellipsis', () => {
  expect(penText('−65% – 7 — wait…')).not.toMatch(/[−–—…]/);
});

test('a small amount under a flourish is readable: the pen is thinner than a single line, the swing is below the digits, however it is drawn', () => {
  const drawn = (state: 'cracks' | 'through', small: boolean, attempt: number) => {
    const markup = renderToStaticMarkup(<Struck amountUsd={6424} state={state} small={small} attempt={attempt} />);
    const ys = [...markup.matchAll(/ d="M\S+ (\S+)Q\S+ \S+ \S+ ([\d.-]+)"/g)].flatMap(([, from, to]) => [Number(from), Number(to)]);
    const thickest = Math.max(...[...markup.matchAll(/--press:([\d.]+)/g)].map(([, press]) => Number(press)));
    return { how: /data-how="(\w+)"/.exec(markup)![1], pen: parseFloat(/--wide:([\d.]+px)/.exec(markup)?.[1] ?? '') * thickest, reach: Math.max(...ys) - Math.min(...ys), top: Math.min(...ys), bottom: Math.max(...ys) };
  };
  for (let attempt = 0; attempt < 12; attempt++) {
    const small = drawn('through', true, attempt);
    expect(small.how).toBe('throughSmall');
    expect(small.pen).toBeLessThan(drawn('cracks', true, attempt).pen);
    // A digit takes about 28 to 78% of the line height: its top and bottom are open.
    expect(small.top).toBeGreaterThan(31);
    expect(small.bottom).toBeLessThan(76);
    expect(small.reach).toBeLessThan(drawn('through', false, attempt).reach * 0.7);
  }
});

test('narrow word: a flourish with fewer bends in the same pen, the single line and the underline stay the same', () => {
  const drawn = (state: 'holds' | 'cracks' | 'through', narrow: boolean) => renderToStaticMarkup(<Struck state={state} narrow={narrow}>5k</Struck>);
  expect(drawn('through', true)).toContain('data-how="throughSmall"');
  expect(drawn('through', true)).not.toContain('--wide');
  expect(STROKE.throughSmall.match(/C/g)!.length).toBeLessThan(STROKE.through.match(/C/g)!.length);
  for (const state of ['holds', 'cracks'] as const) expect(drawn(state, true)).toBe(drawn(state, false));
});

test('a crossed-out amount stays text, the stroke is hidden from screen readers', () => {
  const html = renderToStaticMarkup(<Struck amountUsd={2000} backUsd={707} />);
  expect(html).toContain('$2,000');
  expect(html).toContain('aria-hidden="true"');
});

test("share of supply: two digits after the point, as in the check text; a non-zero one is not '0%'", () => {
  expect([6.69, 12.3456, 30, 0.0131, 0.002, 0].map(sharePct)).toEqual(['6.69%', '12.35%', '30%', '0.01%', 'under 0.01%', '0%']);
});

test('price move and fee: three significant digits, a small fee is not rounded to hundredths', () => {
  expect([47.6190476, 3.1549, 0.25, 0.005, 0].map(percent)).toEqual(['47.6%', '3.15%', '0.25%', '0.005%', '0%']);
});
