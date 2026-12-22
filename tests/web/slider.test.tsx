import type { ComponentProps, ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { AmountSlider, STOPS } from '../../components/slider';
import { model, type ScreenState } from '../../components/token-screen/model';
import { returnedUsd } from '../../lib/curve.ts';
import { token } from '../../e2e/mocks';
import type { Check, ClusterReport, Curves } from '../../src/contracts';
import { pool } from '../curve/pool.ts';
import { input as clean } from '../verdict/helpers.ts';
import { text } from './text';

// $30k в пуле: $100 — solid, $1,000 — cracking, $20,000 — broken.
const { curves } = pool({ tokens: 300_000, usd: 30_000, feePct: 0.25, xMax: 100_000 });
const CHECKS: Check[] = clean().checks;

interface Given {
  curves?: Curves | null;
  error?: string;
  checks?: Check[];
  clusterTokens?: number;             // крупнейший linked, целые монеты
  clustersSupplyPct?: number;
  exact?: { amountUsd: number; queueUsd?: number | null };   // /api/stress по этой группе
  amountUsd?: number;
  onAmount?: (amountUsd: number) => void;
  onSettled?: (amountUsd: number) => void;
}

// Пропы — из того же model(), что и на экране: NaN и unknown проверяются на настоящей сборке входов decide().
function props(given: Given = {}): ComponentProps<typeof AmountSlider> {
  const { error, checks = CHECKS, clusterTokens, clustersSupplyPct = 0, exact, amountUsd = 1_000, onAmount = () => {}, onSettled = () => {} } = given;
  const market = 'curves' in given ? given.curves : curves;
  const t = token();
  const of = (id: Check['id']) => checks.find((c) => c.id === id);
  const analysed = of('clusters');
  const report: ClusterReport | undefined = analysed && {
    check: analysed,
    clusters: clusterTokens === undefined ? []
      : [{ id: 'g1', kind: 'linked', wallets: [], links: [], tokens: `${clusterTokens}000000000`, supplyPct: clustersSupplyPct, netChange24h: '0', valueUsd: null }],
    largestHolder: null, analysedWallets: 100, stamp: { source: 'Sui GraphQL', at: '2026-12-22T00:00:00Z' },
  };
  const curve = market && { data: { ...market, iceHoldsUsd: null } };
  const state: ScreenState = {
    token: { data: { ...t,
      rights: { ...t.rights, checks: ['mint', 'freeze', 'upgrade'].map((id) => of(id as Check['id'])!) as typeof t.rights.checks },
      sellable: of('sellable')!,
      liquidity: { ...t.liquidity, entry: { ...t.liquidity.entry, check: of('entry')! } },
    } },
    curve: curve ?? (market === null ? { error: { code: 'NO_MARKET', message: 'No market' } } : {}),
    wider: curve ?? undefined,                            // повторная кривая уже пришла (ADR-0015)
    clusters: report ? { data: report } : {},
    amountUsd,
    ...(exact && { linked: {
      amountUsd: exact.amountUsd, x: { source: 'cluster', clusterId: 'g1' },
      data: exact.queueUsd === undefined ? undefined
        : { returnedUsd: returnedUsd(market!, exact.amountUsd), queueUsd: exact.queueUsd, stamp: market!.stamp },
    } }),
  };
  return { ...model(state).slider, error, amountUsd, onAmount, onSettled };
}
const render = (over?: Given) => html(<AmountSlider {...props(over)} />);
const valueText = (markup: string) => markup.match(/aria-valuetext="([^"]*)"/)?.[1];

// Настоящий компонент без DOM: серверный рендер выполняет хуки, а мы берём из дерева живой <input>.
function rangeInput(over: Given) {
  let found: ReactElement<ComponentProps<'input'>> | undefined;
  const visit = (node: ReactNode): void => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node || typeof node !== 'object' || !('props' in node)) return;
    const element = node as ReactElement<{ children?: ReactNode }>;
    if (element.type === 'input') found = element as typeof found;
    visit(element.props.children);
  };
  function Probe() {
    const tree = AmountSlider(props(over));
    visit(tree);
    return tree;
  }
  html(<Probe />);
  const { value, onChange } = found!.props;
  return {
    value: Number(value),
    moveTo: (stop: number) => onChange!({ target: { value: String(stop) } } as Parameters<NonNullable<typeof onChange>>[0]),
  };
}

describe('AC-4: движение и остановка', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  test('движение не вызывает onSettled, остановка вызывает один раз с последней суммой', () => {
    const onAmount = vi.fn();
    const onSettled = vi.fn();
    const slider = rangeInput({ amountUsd: 100, onAmount, onSettled });
    // Дольше 300 мс в сумме, но без паузы в 300 мс.
    for (const stop of [1, 2, 3, STOPS.length - 1]) {
      slider.moveTo(stop);
      vi.advanceTimersByTime(299);
    }
    expect(onAmount.mock.calls).toEqual([[110], [120], [130], [20_000]]);
    expect(onSettled).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(onSettled.mock.calls).toEqual([[20_000]]);
    vi.advanceTimersByTime(60_000);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  test('следующее движение после остановки — ещё один вызов', () => {
    const onSettled = vi.fn();
    const slider = rangeInput({ onSettled });
    slider.moveTo(0);
    vi.advanceTimersByTime(300);
    slider.moveTo(1);
    vi.advanceTimersByTime(300);
    expect(onSettled.mock.calls).toEqual([[100], [110]]);
  });

  test('без движения не зовёт', () => {
    const onSettled = vi.fn();
    rangeInput({ onSettled });
    vi.advanceTimersByTime(60_000);
    expect(onSettled).not.toHaveBeenCalled();
  });

  test('шаг с клавиатуры: стрелка меняет сумму на соседнюю', () => {
    // Стрелки двигает сам браузер на step, поэтому проверяем нативный range с шагом 1.
    expect(render()).toMatch(/<input type="range" min="0" max="80" step="1"/);
    const onAmount = vi.fn();
    const slider = rangeInput({ amountUsd: 1_000, onAmount });
    slider.moveTo(slider.value + 1);
    slider.moveTo(slider.value - 1);
    expect(onAmount.mock.calls).toEqual([[1_100], [950]]);
  });
});

describe('шкала', () => {
  test('от $100 до $20,000, суммы круглые и растут', () => {
    expect(STOPS[0]).toBe(100);
    expect(STOPS.at(-1)).toBe(20_000);
    expect(STOPS).toEqual(expect.arrayContaining([500, 1_000, 2_000, 5_000, 10_000]));
    expect(STOPS.every((sum, i) => sum % 10 === 0 && (i === 0 || sum > STOPS[i - 1]!))).toBe(true);
  });

  test('логарифмическая: положение отличается от точного логарифма меньше чем на 2% шкалы', () => {
    const last = STOPS.length - 1;
    for (const [i, sum] of STOPS.entries()) {
      expect(Math.abs(i / last - Math.log(sum / 100) / Math.log(200)), `$${sum}`).toBeLessThan(0.02);
    }
  });

  test.each([[1_234, '$1,234', 1_300], [50, '$50', 100], [90_000, '$90,000', 20_000]])('сумма из ссылки $%d показана как есть', (amountUsd, shown, near) => {
    expect(valueText(render({ amountUsd }))).toContain(shown);
    expect(STOPS[rangeInput({ amountUsd }).value]).toBe(near);
  });
});

describe('лёд', () => {
  test.each([
    [100, 'solid', 'Solid ice'],
    [1_000, 'cracking', 'Cracking ice'],
    [20_000, 'broken', 'Broken ice'],
  ] as const)('$%d — %s: слово, цвет, потеря и aria-valuetext', (amountUsd, level, word) => {
    const markup = render({ amountUsd });
    const lost = amountUsd - returnedUsd(curves, amountUsd)!;
    expect(text(markup)).toContain(` ${word} `);
    expect(markup).toContain(`class="ice tone-${level}"`);
    expect(text(markup)).toContain(`you lose about $${Math.round(lost).toLocaleString('en-US')} (${((lost * 100) / amountUsd).toFixed(1)}%)`);
    expect(valueText(markup)).toBe(`$${amountUsd.toLocaleString('en-US')}, ${level} ice`);
    expect(text(markup)).toContain('synthetic · 2026-12-22 00:00 UTC');
  });

  test('трещина растёт с потерей, у solid её нет', () => {
    const left = (amountUsd: number) => Number(render({ amountUsd }).match(/stroke-dashoffset="([^"]+)"/)?.[1]);
    expect(left(100)).toBe(1);
    expect(left(1_400)).toBeLessThan(1);
    expect(left(2_000)).toBeLessThan(left(1_400));
    expect(left(20_000)).toBe(0);
  });

  test('очередь за кластером ломает лёд и при малой потере', () => {
    expect(valueText(render({ amountUsd: 100, clusterTokens: 100_000, clustersSupplyPct: 1 }))).toBe('$100, cracking ice');
  });

  // В пуле 50M монет и $1M, выпуск 1B: кривая построена до 1% выпуска, крупнейший кластер держит 4%.
  describe('кластер за сеткой кривой', () => {
    const POOL = { tokens: 50_000_000, usd: 1_000_000, feePct: 0.25 };
    const linked = { clusterTokens: 40_000_000, clustersSupplyPct: 4 };
    const short = pool({ ...POOL, xMax: 10_000_000 }).curves;
    const UNCOVERED = 'Unknown What you keep if linked wallets sell first is outside the measured range. It needs an exact quote.';

    test.each([100, 1_000, 5_000])('$%d — не solid, причина видна', (amountUsd) => {
      expect(valueText(render({ curves: short, amountUsd }))).toContain('solid ice');
      const markup = render({ curves: short, amountUsd, ...linked });
      expect(valueText(markup)).toContain('cracking ice');
      expect(text(markup)).toContain(UNCOVERED);
    });

    test('broken по другой причине остаётся broken', () => {
      const markup = render({ curves: short, amountUsd: 100, ...linked, checks: clean({}, { mint: 'danger' }).checks });
      expect(valueText(markup)).toBe('$100, broken ice');
      expect(text(markup)).toContain(UNCOVERED);
    });

    test('кривая дошла до кластера — очередь посчитана: broken без пометки', () => {
      const full = pool({ ...POOL, xMax: linked.clusterTokens }).curves;
      const markup = render({ curves: full, amountUsd: 100, ...linked });
      expect(valueText(markup)).toBe('$100, broken ice');
      expect(text(markup)).not.toContain('exact quote');
    });
  });

  test('кластер мельче первой точки сетки: вердикт по точной котировке своей суммы', () => {
    const { curves } = pool({ tokens: 50_000_000, usd: 1_000_000, feePct: 0.25, xMax: 10_000_000 });
    const small = { curves, amountUsd: 100, clusterTokens: 1_000, clustersSupplyPct: 0.0001 };
    const without = render(small);
    expect(valueText(without)).toBe('$100, cracking ice');
    expect(text(without)).toContain('exact quote');

    const quoted = render({ ...small, exact: { amountUsd: 100, queueUsd: 99 } });
    expect(valueText(quoted)).toBe('$100, solid ice');
    expect(text(quoted)).not.toContain('exact quote');
    expect(valueText(render({ ...small, exact: { amountUsd: 100, queueUsd: 10 } }))).toBe('$100, broken ice');

    for (const exact of [{ amountUsd: 110, queueUsd: 99 }, { amountUsd: 100 }]) {
      expect(render({ ...small, exact })).toBe(without);
    }
    // Точный ответ «посчитать нельзя» кривой не подменяется, даже если она очередь знает.
    const refused = render({ amountUsd: 100, clusterTokens: 1_000, clustersSupplyPct: 0.0001, exact: { amountUsd: 100, queueUsd: null } });
    expect(valueText(refused)).toBe('$100, cracking ice');
    expect(text(refused)).toContain('The exact quote could not price this sale.');
  });

  test('опасные права — broken при любой сумме', () => {
    expect(valueText(render({ amountUsd: 100, checks: clean({}, { mint: 'danger' }).checks }))).toBe('$100, broken ice');
  });

  test('кластеры ещё считаются — пометка и не solid', () => {
    const markup = render({ amountUsd: 100, checks: clean({}, { clusters: null }).checks });
    expect(text(markup)).toContain('Preliminary: still checking linked wallets');
    expect(valueText(markup)).toBe('$100, cracking ice');
    expect(text(render())).not.toContain('Preliminary');
  });
});

test('потеря меньше доллара — не «$0»', () => {
  const deep = pool({ tokens: 10_000_000, usd: 1_000_000, feePct: 0.25, xMax: 100_000 }).curves;
  expect(text(render({ curves: deep, amountUsd: 100 }))).toContain('you lose less than $1 (0.5%)');
});

describe('без кривых сумму всё равно можно выбрать', () => {
  test.each([
    ['загрузка', { curves: undefined }, 'Loading exit prices…'],
    ['рынка нет', { curves: null }, 'Unknown No market found'],
    ['сумма вне сетки', { amountUsd: 90_000 }, 'Unknown This amount is outside the measured range'],
    ['ошибка источника', { curves: undefined, error: '<b>Router timed out</b>' }, 'Source error &lt;b&gt;Router timed out'],
    ['ошибка при старых кривых', { error: 'Router timed out' }, 'Source error Router timed out'],
  ])('%s', (_, over: Given, reason) => {
    const markup = render(over);
    expect(text(markup)).toContain(reason);
    expect(markup.match(/type="range"/g)).toHaveLength(1);
    expect(markup).not.toMatch(/class="ice|you lose| ice"/);
  });
});

test('движение льда — только CSS, его выключает prefers-reduced-motion в globals.css', () => {
  expect(render({ amountUsd: 20_000 })).not.toMatch(/<animate|transition|animation/);
});
