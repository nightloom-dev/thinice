import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { hang, layout, type Measure, type Measured } from '../../components/landing/layout.ts';
import type { Step } from '../../components/landing/model.ts';
import { fontWidth } from './font';

const besley = fontWidth('public/fonts/besley-800.ttf'), nanum = fontWidth('public/fonts/nanum-pen.ttf');
/** Как на странице: у печати межбуквенный интервал −0.03em. */
const measure: Measure = (text, font) => (font === 'pen' ? nanum(text) : besley(text) - 0.03 * text.length);

const dollar = { lean: 0.158, reach: 0.12, ink: 0.061 };
/** Размеры первого экрана в окнах 1280×720, 390×844 и в стоячих 1024×1366 и 1440×2560. */
const desktop: Measured = { width: 1195, edge: 42.6, hero: 648, sum: 185.6, level: 374, narrow: false, portrait: false, still: false, tip: { x: 485, y: 346, em: 359, ...dollar } };
const phone: Measured = { width: 350, edge: 20, hero: 780, sum: 96, level: 506, narrow: true, portrait: true, still: false, tip: { x: 40.7, y: 373, em: 176.7, ...dollar } };
const tablet: Measured = { width: 956, edge: 34.1, hero: 1294, sum: 148.5, level: 710, narrow: false, portrait: true, still: false, tip: { x: 107, y: 951, em: 464, ...dollar } };
const monitor: Measured = { width: 1344, edge: 48, hero: 2488, sum: 208.8, level: 1331, narrow: false, portrait: true, still: false, tip: { x: 150.4, y: 1325, em: 652.6, ...dollar } };

const steps = (...pairs: [sold: number, usd: number][]): Step[] => pairs.map(([sold, usd]) => ({ sold, usd }));
const lofi = steps([84, 1507], [87, 1110], [91, 644], [95, 379], [103, 120], [112, 19]);
const pair = steps([1, 1100], [2, 707]);
const groups: [string, Step[]][] = [['LOFI', lofi], ['группа из двух', pair], ['крошечный первый слив', steps([1, 1990], [2, 1000], [3, 950])]];
const fall = (page: Measured, sold: Step[]) => layout(page, 2_000, sold, measure)!;

interface Box { left: number; top: number; width: number; height: number }
const overlap = (a: Box, b: Box) => a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
/** Расстояние от точки до ближайшего места прямоугольника. */
const away = ({ left, top, width, height }: Box, x: number, y: number) =>
  Math.hypot(Math.max(left - x, 0, x - left - width), Math.max(top - y, 0, y - top - height));

describe.each([['1280 px', desktop], ['390 px', phone], ['1024×1366', tablet], ['1440×2560', monitor]])('падение, %s', (_, page) => {
  describe.each(groups)('%s', (_name, sold) => {
    const g = fall(page, sold);

    test('высота пропорциональна доллару, точка стоит на сумме до своей продажи', () => {
      const before = [2_000, ...sold.map((s) => s.usd)];
      g.dots.forEach((dot, k) => expect(dot.y).toBeCloseTo(g.top + (2_000 - before[k]!) * g.pxPerUsd, 6));
      expect(g.end).toBeCloseTo(g.top + (2_000 - before.at(-1)!) * g.pxPerUsd, 6);
      // На точке — сколько кошельков продаёт на этом шаге: вместе их столько, сколько в группе.
      expect(g.dots.map((dot) => dot.label.startsWith('+'))).toEqual(sold.map((_, k) => k > 0));
      expect(g.dots.reduce((sum, dot) => sum + Number(dot.label), 0)).toBe(sold.at(-1)!.sold);
    });

    test('линия и точки идут вниз и вправо, точки — на линии и в ширине страницы, конец линии — у края окна', () => {
      g.dots.forEach((dot, k) => {
        const next = g.dots[k + 1] ?? { x: Infinity, y: g.end };
        expect(next.x).toBeGreaterThan(dot.x);
        expect(next.y).toBeGreaterThan(dot.y);
        expect(dot.x - dot.r).toBeGreaterThanOrEqual(0);
        expect(dot.x + dot.r).toBeLessThanOrEqual(page.width);
        expect(g.points.some(([x, y]) => Math.hypot(x - dot.x, y - dot.y) < 0.01)).toBe(true);
      });
      g.points.slice(1).forEach(([x, y], i) => {
        expect(x).toBeGreaterThanOrEqual(g.points[i]![0] - 1e-6);
        expect(y).toBeGreaterThanOrEqual(g.points[i]![1] - 1e-6);
      });
      expect(g.points.at(-1)![0]).toBeGreaterThanOrEqual(page.width + page.edge);
      expect(g.d).toMatch(/^M[\d.]+ [\d.]+(?:[LC][\d. ]+)+$/);
    });

    test('фразы и подпись не налезают друг на друга, на точки и линию и не выходят за край', () => {
      const boxes: Box[] = [g.note, ...g.phrases];
      boxes.forEach((box, i) => {
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.left + box.width).toBeLessThanOrEqual(page.width + 1e-6);
        boxes.slice(i + 1).forEach((other) => expect(overlap(box, other)).toBe(false));
        g.dots.forEach((dot) => expect(away(box, dot.x, dot.y)).toBeGreaterThan(dot.r));
        g.points.forEach(([x, y]) => expect(away(box, x, y)).toBeGreaterThan(g.stroke / 2));
      });
    });

    test('места хватает словам: ширина рамки — не меньше печати и правки', () => {
      for (const { way, plain, struck, truth, size, pen, indent, width } of g.phrases) {
        const parts = plain ? [plain, struck.join(' ')] : struck, print = (text: string) => measure(text, 'print') * size, said = measure(truth, 'pen') * pen;
        const needs = way === 'row' ? print(parts.join(' ')) + said : Math.max(...(way === 'tall' ? parts : [parts.join(' ')]).map(print), indent + said);
        expect(width).toBeGreaterThanOrEqual(needs - 1e-6);
      }
    });

    test('крупная сумма по пути вниз не закрывает фразу, которую уже видно', () => {
      for (let y = page.hero; y <= g.end; y++) {
        const { from, to } = g.endAt(y), sum: Box = { left: from, top: y + hang, width: to - from, height: page.sum * 0.8 };
        for (const { name, way, plain, struck, shownAt, crossedAt, ...box } of g.phrases) {
          if (y < shownAt) continue;
          // До слива видна только печать, правка под ней появляется вместе со штрихом.
          const rows = way === 'tall' ? (plain ? 2 : struck.length) : 1;
          const height = y < crossedAt ? (name ? g.lead * 1.5 : 0) + box.size * rows : box.height;
          expect(overlap(sum, { ...box, height }), `${struck.join(' ')} на высоте ${y}`).toBe(false);
        }
      }
    });

    test('сумма на конце линии равна его высоте, а длина линии растёт вместе с ней', () => {
      const before = [2_000, ...sold.map((s) => s.usd)];
      g.dots.forEach((dot, k) => {
        const at = g.endAt(dot.y);
        expect(at.sumUsd).toBeCloseTo(before[k]!, 6);
        expect(at.x).toBeCloseTo(dot.x, 0);
      });
      expect(g.endAt(g.end).sumUsd).toBeCloseTo(before.at(-1)!, 6);
      for (let y = page.hero; y < g.end; y += 10) expect(g.endAt(y + 10).length).toBeGreaterThan(g.endAt(y).length + 9.9);
      expect(g.length).toBeGreaterThan(g.endAt(g.end).length);
    });

    test('фразу перечёркивают не раньше, чем её видно, и до конца линии', () => {
      for (const { shownAt, crossedAt } of g.phrases) {
        expect(crossedAt).toBeGreaterThanOrEqual(shownAt);
        expect(crossedAt).toBeLessThan(g.end);
      }
    });
  });

  test('LOFI: все шесть фраз и наши правки к ним', () => {
    expect(fall(page, lofi).phrases.map((p) => [p.name, [p.plain, ...p.struck].filter(Boolean).join(' '), p.truth])).toEqual([
      ['Alerts', 'HODL', '87 of 112 sold'], ['Holders', 'You’re early', 'last'], ['X posts', 'Trust me, bro', 'fact-checked'],
      ['Bad price', 'Buy the dip', 'cancelled'], ['Agents', 'Let AI trade', 'ask us first'], [undefined, '100x', '0.01x'],
    ]);
  });

  test('шагов меньше — фраз меньше, «100x» всегда у конца', () => {
    expect(fall(page, pair).phrases.map((p) => p.truth)).toEqual(['2 of 2 sold', '0.35x']);
    expect(fall(page, steps([2, 900])).phrases.map((p) => p.struck)).toEqual([['100x']]);
    for (const sold of [lofi, pair]) expect(fall(page, sold).phrases.at(-1)!.top).toBeGreaterThan(fall(page, sold).end);
  });

  test('сливу не хватает места — фразы рядом нет, остальные на месте', () => {
    const g = fall(page, steps([1, 1100], [2, 1090], [3, 700]));
    expect(g.phrases.map((p) => p.struck[0])).toEqual(['HODL', '100x']);
    expect(g.phrases.every((p) => p.size >= g.lead)).toBe(true);
  });

  test('точка вмещает своё число и растёт с корнем из проданных на шаге', () => {
    const { dots } = fall(page, lofi);
    expect(dots.map((dot) => dot.label)).toEqual(['84', '+3', '+4', '+4', '+8', '+9']);
    dots.forEach((dot) => expect(dot.r).toBeGreaterThan((measure(dot.label, 'print') * 20) / 2 + 4));
    expect(Math.max(...dots.map((dot) => dot.r))).toBe(dots[0]!.r);
    const [third, rest] = fall(page, steps([5, 1500], [15, 900])).dots;
    expect(rest!.r / third!.r).toBeCloseTo(Math.sqrt(2), 6);
  });
});

describe.each([['1280×720', desktop], ['390×844', phone], ['1024×1366', tablet], ['1440×2560', monitor]])('без движения, %s', (_, page) => {
  test.each([...groups, ['один кошелёк', steps([2, 900])]] as typeof groups)('%s: обе суммы, подпись и фразы не налезают друг на друга, на точки и линию', (_name, sold) => {
    const g = fall({ ...page, still: true }, sold), put = g.put!, rest = g.endAt(g.end);
    expect(put.width).toBeCloseTo(measure('$2,000 in', 'pen') * put.size, 6);
    expect(put.left + put.width).toBeLessThanOrEqual(page.width);
    g.dots.forEach((dot) => expect(away(put, dot.x, dot.y)).toBeGreaterThan(dot.r));
    g.points.forEach(([x, y]) => expect(away(put, x, y)).toBeGreaterThan(g.stroke / 2));
    const boxes: Box[] = [put, { left: rest.from, top: g.end + hang, width: rest.to - rest.from, height: page.sum * 0.8 }, g.note, ...g.phrases];
    boxes.forEach((box, i) => boxes.slice(i + 1).forEach((other) => expect(overlap(box, other)).toBe(false)));
  });

  test('LOFI: вложенная сумма фраз не вытесняет', () => {
    const texts = (still: boolean) => fall({ ...page, still }, lofi).phrases.map((p) => p.truth);
    expect(texts(true)).toEqual(texts(false));
  });
});

test('последняя фраза: рядом с остатком, на телефоне — под ним, и место под неё посчитано', () => {
  const wide = fall(desktop, lofi), small = fall(phone, lofi), last = small.phrases.at(-1)!;
  expect(wide.below).toBe(0);
  expect(last.top).toBeGreaterThan(small.end + phone.sum * 0.8);
  expect(small.below).toBeGreaterThanOrEqual(last.height);
});

test('высота падения в CSS — та же, что посчитана: место занято до скрипта', () => {
  const css = readFileSync('components/landing/fall.css', 'utf8');
  for (const page of [desktop, phone]) {
    const { end } = fall(page, lofi);
    expect(css).toContain(`height: calc(${Math.round(end - page.hero)}px + ${hang}px + var(--sum) * .8)`);
  }
  const [, share, rest] = css.match(/padding-bottom: min\(([\d.]+)vw \+ ([\d.]+)px/)!;
  expect(Math.abs(fall(phone, lofi).below - 3.9 * Number(share) - Number(rest))).toBeLessThan(1);
  // И до той же ширины окна, до которой фраза стоит под остатком. Первый экран телефона растёт вместе с шириной.
  const below = (screen: number) => {
    const by = screen / 390, { x, y, em } = phone.tip;
    return fall({ ...phone, width: screen - 40, tip: { ...phone.tip, x: x * by, y: y * by, em: em * by } }, lofi).below;
  };
  const widest = Number(css.match(/max-width: (\d+)px\) \{\s*\.drop \{ padding-bottom/)![1]);
  expect(below(widest)).toBeGreaterThan(0);
  expect(below(widest + 1)).toBe(0);
});

test('остаток к вложенному: две значащие цифры, не меньше «0.01x»', () => {
  const truth = (usd: number) => fall(desktop, steps([2, usd])).phrases.at(-1)!.truth;
  expect([1, 19, 109, 707, 1_900].map(truth)).toEqual(['0.01x', '0.01x', '0.055x', '0.35x', '0.95x']);
});

test('группы нет или она ничего не отнимает — рисовать нечего', () => {
  expect(layout(desktop, 2_000, [], measure)).toBeNull();
  expect(layout(desktop, 2_000, steps([2, 2_000]), measure)).toBeNull();
});
