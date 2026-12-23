import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { steps } from '../../components/token-screen/scenario';
import { draw, WhatIf, type ChartData } from '../../components/what-if';
import { buy, priceDropPct, priceRisePct } from '../../lib/curve.ts';
import type { Candle, Curves } from '../../src/contracts';
import { text } from './text';

// Пул x·y=k: $100k против 1M монет, цена $0.1.
const curves: Curves = {
  coinType: '0x2::a::A',
  buy: [500, 1_000, 5_000, 20_000].map((usd) => ({ usd, tokens: (1e6 * usd) / (1e5 + usd) })),
  sell: [1_000, 10_000, 100_000, 300_000].map((tokens) => ({ tokens, usd: (1e5 * tokens) / (1e6 + tokens) })),
  feePct: 0,
  stamp: { source: 'Cetus', at: '2026-12-22T14:00:00Z' },
};
const candles: Candle[] = Array.from({ length: 168 }, (_, i) => ({
  at: new Date(Date.UTC(2026, 11, 15, i)).toISOString(),
  open: 0.1, high: 0.11, low: 0.09, close: i % 2 ? 0.1 : 0.105, volumeUsd: 100 + i,
}));
const data: ChartData = {
  curves,
  candles,
  amountUsd: 2_000,
  outcomes: [
    { name: 'You sell first', tokens: 0, usd: 1_990, level: 'solid' },
    { name: 'Linked wallets dump first', tokens: 67_000, usd: 1_704, level: 'cracking' },
    { name: 'Largest holder dumps first', tokens: 50_000, usd: 1_760, level: 'cracking' },
    { name: 'All of them dump first', tokens: 150_000, usd: 1_400, level: 'broken' },
  ],
  chosen: 'Linked wallets dump first',
};
const chart = (over: Partial<ChartData> = {}, width = 1200) => html(draw({ ...data, ...over }, width, 460));
const count = (markup: string, pattern: RegExp) => markup.match(pattern)?.length ?? 0;
const stepBars = (markup: string) => count(markup, /class="nx (up|down)"/g);

test('цены шагов — проценты из кривых от P0', () => {
  const [bought, back, sold, out] = steps(curves, 2_000, 67_000, 0.1);
  expect(bought).toBeCloseTo(0.1 * (1 + priceRisePct(curves, 2_000)! / 100), 12);
  expect(back).toBe(0.1);
  expect(sold).toBeCloseTo(0.1 * (1 - priceDropPct(curves, 67_000)! / 100), 12);
  expect(out).toBeCloseTo(0.1 * (1 - priceDropPct(curves, 67_000 + buy(curves, 2_000)!)! / 100), 12);
  expect(steps(curves, 2_000, 0, 0.1)[2]).toBeUndefined();
});

test('свечи, объём, четыре шага, выбранная линия цвета уровня и метки', () => {
  const markup = chart();
  expect(text(markup)).toContain('You buy Price returns They sell You sell');
  expect(text(markup)).toContain('Volume');
  expect(text(markup)).toContain('Orders in the pool, money at each price');
  expect(count(markup, /class="vol /g)).toBe(48);
  expect(count(markup, /class="fan( on \w*)?"/g)).toBe(4);
  expect(markup).toContain('class="fan on crack"');
  expect(stepBars(markup)).toBe(4);
  expect(count(markup, /class="mark me"/g)).toBe(2);
  expect(count(markup, /class="mark them"/g)).toBe(1);
  expect(count(markup, /class="order hit"/g)).toBeGreaterThan(0);
  expect(count(markup, /class="order"/g)).toBeGreaterThan(0);
  expect(markup).not.toMatch(/NaN|Infinity|shield/);
});

test('«You sell first» — без шага They sell и без съеденных заявок', () => {
  const markup = chart({ chosen: 'You sell first' });
  expect(stepBars(markup)).toBe(3);
  expect(markup).not.toContain('order hit');
});

test('неделя: часы склеены, свеча не уже 3 px', () => {
  const slots = [...chart({ hours: 168 }, 375).matchAll(/class="vol \w+" x="([\d.]+)"/g)].map((m) => Number(m[1]));
  expect(slots.length).toBeLessThanOrEqual(35);
  expect(slots[1]! - slots[0]!).toBeGreaterThanOrEqual(3);
});

test('часы без сделок пропущены — период считается по времени, а не по числу свечей', () => {
  const sparse = candles.filter((_, i) => i % 4 === 3); // сделки раз в 4 часа
  expect(count(chart({ candles: sparse }), /class="vol /g)).toBe(12);
  expect(count(chart({ candles: sparse, hours: 168 }), /class="vol /g)).toBe(42);
});

test('нет свечей — слева unknown, правая половина в процентах', () => {
  const markup = chart({ candles: undefined });
  expect(text(markup)).toContain('unknown no candles');
  expect(text(markup)).not.toContain('Volume');
  expect(stepBars(markup)).toBe(4);
  expect(text(html(<WhatIf {...data} candles={undefined} />))).toContain(`+${priceRisePct(curves, 2_000)!.toFixed(1)}%`);
});

test('за сеткой priceDropPct = null — линия обрывается, сумма остаётся', () => {
  const far = [{ name: 'All of them dump first', tokens: 299_000, usd: 900 }];
  expect(steps(curves, 2_000, 299_000, 0.1)[3]).toBeNull();
  const markup = chart({ outcomes: far, chosen: far[0]!.name });
  expect(markup).not.toContain('fan lead');
  expect(stepBars(markup)).toBe(3);
  expect(text(markup)).toContain('$900');
});

test('плоский хвост B: нет только свечи You buy, линия идёт дальше от Price returns', () => {
  const flat: Curves = { ...curves, buy: [{ usd: 500, tokens: 4_000 }, { usd: 1_000, tokens: 4_000 }, { usd: 20_000, tokens: 4_000 }] };
  expect(priceRisePct(flat, 20_000)).toBeNull();
  const markup = chart({ curves: flat, amountUsd: 20_000 });
  expect(stepBars(markup)).toBe(3);
  expect(count(markup, /class="fan lead/g)).toBe(4);
  // От Now сразу к Price returns: в пути выбранной линии на точку меньше.
  const nodes = (m: string) => m.match(/class="fan on crack" d="([^"]*)"/)![1]!.split('L').length;
  expect(nodes(markup)).toBe(nodes(chart()) - 1);
});

test('сумма unknown — только когда null пришёл в исходе', () => {
  expect(text(chart())).not.toContain('unknown');
  const markup = chart({ outcomes: [{ name: 'Largest holder dumps first', tokens: null, usd: null }] });
  expect(markup).toContain('aria-label="Largest holder dumps first: unknown"');
});

test('суммы — кнопки, выбранная нажата; план открыт — линия shield', () => {
  const markup = chart({ shieldPct: 1 });
  expect(count(markup, /role="button"/g)).toBe(4);
  expect(markup).toContain('aria-pressed="true" aria-label="Linked wallets dump first: $1,704"');
  expect(text(markup)).toContain('shield −1%');
});

describe.each([375, 1200])('ширина %i', (width) => {
  // Одинаковые суммы — линии кончаются рядом: худший случай для подписей.
  const close = data.outcomes.map((o) => ({ ...o, tokens: 0 }));
  test.each([['разные концы', data.outcomes], ['все в одной точке', close]])('подписи сумм не перекрываются: %s', (_, outcomes) => {
    const pills = [...chart({ outcomes }, width).matchAll(/class="pill" rx="6" x="([\d.]+)" width="([\d.]+)" y="([\d.]+)" height="([\d.]+)"/g)]
      .map((m) => m.slice(1).map(Number) as [number, number, number, number])
      .sort((a, b) => a[2] - b[2]);
    expect(pills).toHaveLength(4);
    pills.forEach(([x, w, y, h], i) => {
      expect(x + w).toBeLessThanOrEqual(width);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y + h).toBeLessThanOrEqual(460);
      if (i) expect(y).toBeGreaterThanOrEqual(pills[i - 1]![2] + pills[i - 1]![3]);
    });
  });
});

test.each([375, 641, 899, 900, 1200])('сумма помещается в подложку при ширине %i', (width) => {
  const long = [{ name: 'All of them dump first', tokens: null, usd: null }, { name: 'You sell first', tokens: 0, usd: 19_990 }];
  const markup = chart({ outcomes: long }, width);
  // Geologica 700–800: «unknown» ≈ 4.7em — самая широкая из подписей.
  const narrow = markup.includes('class="cash thin"');
  const room = Number(markup.match(/class="pill" rx="6" x="[\d.]+" width="([\d.]+)"/)![1]) - 6;
  expect(narrow).toBe(width < 900);
  expect(room).toBeGreaterThanOrEqual(4.7 * (narrow ? 13 : 16));
});

test('таблица для скринридера: шаг, цена, сумма по каждому исходу', () => {
  const markup = html(<WhatIf {...data} />);
  const table = text(markup.match(/<div class="sr"><table>.*<\/table>/)![0]);
  expect(table).toContain('Outcome You buy Price returns They sell You sell You get');
  expect(table).toMatch(/You sell first \$[\d.]+ \$0\.1 no sale \$[\d.]+ \$1,990/);
  expect(table).toContain('$1,400');
});
