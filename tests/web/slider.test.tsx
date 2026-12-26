import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { AmountRuler, STOPS } from '../../components/ink/ruler.tsx';
import { Verdict } from '../../components/ink/text.tsx';
import type { ScreenState } from '../../components/token-screen/model';
import { TokenView } from '../../components/token-screen/view';
import { returnedUsd } from '../../lib/curve.ts';
import { token } from '../../e2e/mocks';
import type { Check, ClusterReport, Curves } from '../../src/contracts';
import { pool } from '../curve/pool.ts';
import { input as clean } from '../verdict/helpers.ts';
import { elements } from './elements.tsx';
import { text } from './text';

// $30k в пуле: $100 — solid, $1,000 — cracking, $20,000 — broken.
const { curves } = pool({ tokens: 300_000, usd: 30_000, feePct: 0.25, xMax: 100_000 });
const CHECKS: Check[] = clean().checks;

interface Given {
  curves?: Curves | null;
  error?: string;                     // отказ /api/curve
  checks?: Check[];
  clusterTokens?: number;             // крупнейший linked, целые монеты
  clustersSupplyPct?: number;
  exact?: { amountUsd: number; queueUsd?: number | null };   // /api/stress по этой группе
  refused?: true;                     // /api/stress отказал; группы нет — источник 1% выпуска
  amountUsd?: number;
  onAmount?: (amountUsd: number) => void;
  onSettled?: (amountUsd: number) => void;
}
const ICE_HOLDS_USD = 475;

function props(given: Given = {}) {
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
  const curve = market && { data: { ...market, iceHoldsUsd: ICE_HOLDS_USD } };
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
    ...(exact && { base: {
      amountUsd: exact.amountUsd, x: { source: 'cluster', clusterId: 'g1' },
      data: exact.queueUsd === undefined ? undefined
        : { returnedUsd: returnedUsd(market!, exact.amountUsd), queueUsd: exact.queueUsd, stamp: market!.stamp },
    } }),
    ...(given.refused && { base: { amountUsd, x: { source: 'preset', supplyPct: 1 }, error: { code: 'UPSTREAM_UNAVAILABLE', message: 'No route' } } }),
  };
  const failed: ScreenState['curve'] = error === undefined ? state.curve
    : { ...state.curve, error: { code: 'UPSTREAM_UNAVAILABLE', message: error } };
  return { state: { ...state, curve: failed }, onAmount, onSettled };
}
const noop = () => {};
/** Пропы экрана токена целиком: условие от модели доходит и до фразы, и до линейки. */
const view = (over: Given = {}, part: Partial<ScreenState> = {}) => {
  const { state, onAmount, onSettled } = props(over);
  return {
    coinType: curves.coinType, state: { ...state, ...part }, onAmount, onSettled,
    onOutcome: noop, onHolding: noop, onCheck: noop, onExplain: noop, onFix: noop, onClose: noop, onRetry: noop, onOwn: noop,
  };
};
const render = (over?: Given) => html(<TokenView {...view(over)} />);
const valueText = (markup: string) => markup.match(/aria-valuetext="([^"]*)"/)?.[1];
/** Вердикт словами. */
const level = (markup: string) => text(markup.match(/<p class="level.*?<\/p>/)![0]);
/** Что пером написано под линейкой. */
const limit = (markup: string) => text(markup.match(/<div class="ti-ruler-ends">.*?<\/div>/)![0]).slice('$100 '.length, -' $20,000'.length);
/** Свойства части экрана: из дерева, без DOM. */
const part = <P,>(type: (props: P) => unknown, ...given: Parameters<typeof view>) =>
  elements(() => TokenView(view(...given))).find((e) => e.type === type)!.props as unknown as P;

// Настоящий компонент без DOM: серверный рендер выполняет хуки, а мы берём из дерева живой <input>.
function rangeInput(over: Given) {
  const ruler = part(AmountRuler, over);
  const { value, onChange } = elements(() => AmountRuler(ruler)).find((e) => (e.type as unknown) === 'input')!.props;
  return {
    value: Number(value),
    moveTo: (stop: number) => onChange!({ target: { value: String(stop) } } as never),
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
    expect(render()).toContain(`type="range" min="0" max="${STOPS.length - 1}" step="1" aria-label="How much you buy"`);
    const onAmount = vi.fn();
    const slider = rangeInput({ amountUsd: 1_000, onAmount });
    slider.moveTo(slider.value + 1);
    slider.moveTo(slider.value - 1);
    expect(onAmount.mock.calls).toEqual([[1_100], [950]]);
  });
});

describe('сумма во фразе', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  // Сумма во фразе — тот же useMove, что у линейки.
  const sumOf = (...given: Parameters<typeof view>) => {
    const phrase = part(Verdict, ...given);
    return 'onAmount' in phrase ? phrase.onAmount : undefined;
  };
  test('правка меняет сумму сразу, onSettled — один раз после паузы', () => {
    const onAmount = vi.fn();
    const onSettled = vi.fn();
    const type = sumOf({ onAmount, onSettled })!;
    type(200);
    vi.advanceTimersByTime(299);
    type(2_000);
    expect(onSettled).not.toHaveBeenCalled();
    vi.advanceTimersByTime(300);
    expect(onAmount.mock.calls).toEqual([[200], [2_000]]);
    expect(onSettled.mock.calls).toEqual([[2_000]]);
  });

  test('пока открыт план, сумма — просто текст', () => {
    expect(sumOf({}, { fixUsd: 1_000 })).toBeUndefined();
    expect(sumOf({}, { fixUsd: 1_000, fixClosed: true })).toBeDefined();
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
  test.each([[100, 'Safe', 'Buy safely', '0.493%'], [1_000, 'Thin ice', 'Fix this trade', '5.94%'], [20_000, 'Danger', 'Fix this trade', '47.6%']] as const)(
    '$%d — %s: слово, сумма, кнопка и aria-valuetext', (amountUsd, word, button, drop) => {
      const markup = render({ amountUsd });
      // Причина — тот же исход, что во фразе: сумма названа один раз, в ней. Дальше — почему столько.
      expect(level(markup)).toBe(`${word}. Your sale lowers the price by ${drop}, and the pool fee is 0.25%.`);
      expect(text(markup)).toContain(`$${Math.round(returnedUsd(curves, amountUsd)!).toLocaleString('en-US')} back`);
      expect(valueText(markup)).toBe(`$${amountUsd.toLocaleString('en-US')}, ${word}`);
      expect(text(markup)).toContain(button);
    });

  test('предел под линейкой — своя потеря, без чужих продаж', () => {
    expect(limit(render())).toBe('ice holds up to $475');
    expect(limit(render({ clusterTokens: 100_000, clustersSupplyPct: 1 }))).toBe('ice holds up to $475');
  });

  test.each([
    ['доля группы', { clusterTokens: 100_000, clustersSupplyPct: 40 }, 'no amount is safe here'],
    ['опасные права', { checks: clean({}, { mint: 'danger' }).checks }, 'no amount is safe here'],
    ['не всё проверено', { checks: clean({}, { mint: 'unknown' }).checks }, 'Safe amount not checked'],
  ] as [string, Given, string][])('безопасной суммы нет: %s', (_, over, says) => {
    expect(limit(render(over))).toBe(says);
    expect(text(render(over))).not.toMatch(/ice holds up to|Buy safely/);
  });

  test('продать нельзя — заштрихована вся линейка', () => {
    const over = { checks: clean({}, { sellable: 'danger' }).checks };
    const from = (markup: string) => Number(markup.match(/ti-hatch-wide" d="M(\d+)/)![1]);
    expect(from(render(over))).toBeLessThan(20);
    expect(from(render())).toBeGreaterThan(200);
    expect(limit(render(over))).toBe('no amount is safe here');
    expect(valueText(render(over))).toBe('$1,000, No way out');
  });

  test('очередь за кластером ломает лёд и при малой потере', () => {
    expect(valueText(render({ amountUsd: 100, clusterTokens: 100_000, clustersSupplyPct: 1 }))).toBe('$100, Thin ice');
  });

  // В пуле 50M монет и $1M, выпуск 1B: кривая построена до 1% выпуска, крупнейший кластер держит 4%.
  describe('кластер за сеткой кривой', () => {
    const POOL = { tokens: 50_000_000, usd: 1_000_000, feePct: 0.25 };
    const linked = { clusterTokens: 40_000_000, clustersSupplyPct: 4 };
    const short = pool({ ...POOL, xMax: 10_000_000 }).curves;

    test.each([[100, 38], [1_000, 374], [5_000, 1_859]])('$%d — сумма сверху, и её хватает на Danger', (amountUsd, atMostUsd) => {
      expect(valueText(render({ curves: short, amountUsd }))).toContain('Safe');
      const markup = render({ curves: short, amountUsd, ...linked });
      expect(valueText(markup)).toContain('Danger');
      expect(text(markup)).toContain(`under $${atMostUsd.toLocaleString('en-US')} back`);
      // Настоящая сумма пула — ниже предела, но рядом с ним.
      const { buy, sell } = pool({ ...POOL, xMax: linked.clusterTokens });
      const real = sell(linked.clusterTokens + buy(amountUsd)) - sell(linked.clusterTokens);
      expect(real).toBeLessThan(atMostUsd);
      expect(real).toBeGreaterThan(atMostUsd * 0.8);
    });

    test('предел потери не доказывает — Thin ice, а не Safe', () => {
      // Группа больше сетки, а пул большой: сверху видна потеря меньше порога, но настоящая может быть больше.
      const near = pool({ ...POOL, xMax: 100_000 }).curves;
      const markup = render({ curves: near, amountUsd: 100, clusterTokens: 1_100_000, clustersSupplyPct: 1 });
      expect(valueText(markup)).toBe('$100, Thin ice');
      expect(text(markup)).toMatch(/under \$\d+ back/);
      expect(text(markup)).not.toMatch(/Safe\./);
    });

    test('broken по другой причине остаётся broken', () => {
      const markup = render({ curves: short, amountUsd: 100, ...linked, checks: clean({}, { mint: 'danger' }).checks });
      expect(valueText(markup)).toBe('$100, Danger');
      expect(text(markup)).toContain('under $38 back');
    });

    test('кривая дошла до кластера — очередь посчитана: broken без пометки', () => {
      const full = pool({ ...POOL, xMax: linked.clusterTokens }).curves;
      const markup = render({ curves: full, amountUsd: 100, ...linked });
      expect(valueText(markup)).toBe('$100, Danger');
      expect(text(markup)).not.toContain('exact quote');
    });
  });

  test('кластер за сеткой кривой: точная котировка своей суммы сильнее предела', () => {
    const { curves } = pool({ tokens: 50_000_000, usd: 1_000_000, feePct: 0.25, xMax: 10_000_000 });
    const beyond = { curves, amountUsd: 100, clusterTokens: 40_000_000, clustersSupplyPct: 4 };
    const without = render(beyond);
    expect(valueText(without)).toBe('$100, Danger');
    expect(text(without)).toContain('under $38 back');

    const quoted = render({ ...beyond, exact: { amountUsd: 100, queueUsd: 99 } });
    expect(valueText(quoted)).toBe('$100, Safe');
    expect(text(quoted)).not.toContain('exact quote');
    expect(valueText(render({ ...beyond, exact: { amountUsd: 100, queueUsd: 10 } }))).toBe('$100, Danger');

    for (const exact of [{ amountUsd: 110, queueUsd: 99 }, { amountUsd: 100 }]) {
      expect(render({ ...beyond, exact })).toBe(without);
    }
    // Точный ответ «посчитать нельзя» кривой не подменяется, даже если она очередь знает.
    const refused = render({ amountUsd: 100, clusterTokens: 1_000, clustersSupplyPct: 0.0001, exact: { amountUsd: 100, queueUsd: null } });
    expect(valueText(refused)).toBe('$100, Thin ice');
    expect(text(refused)).toContain('The exact quote could not price this sale.');
  });

  test('опасные права — broken при любой сумме', () => {
    expect(valueText(render({ amountUsd: 100, checks: clean({}, { mint: 'danger' }).checks }))).toBe('$100, Danger');
  });

  test('кластеры ещё считаются — пометка и не solid', () => {
    const markup = render({ amountUsd: 100, checks: clean({}, { clusters: null }).checks });
    expect(text(markup)).toContain('Thin ice. Preliminary: still checking linked wallets.');
    expect(valueText(markup)).toBe('$100, Thin ice');
    expect(text(render())).not.toContain('Preliminary');
  });
});

test('потеря меньше процента — безубыток с десятой, а не «0%»', () => {
  const deep = pool({ tokens: 10_000_000, usd: 1_000_000, feePct: 0.25, xMax: 100_000 }).curves;
  expect(text(render({ curves: deep, amountUsd: 100 }))).toMatch(/To break even, the price has to rise 0\.[1-9]%/);
});

describe('без посчитанной суммы число не пишем', () => {
  test.each([
    ['загрузка', { curves: undefined }, 'selling it on paper', 1],
    ['сумма вне сетки, котировка в пути', { amountUsd: 90_000 }, 'selling it on paper', 1],
    ['сумма вне сетки, котировка отказала', { amountUsd: 90_000, refused: true }, 'we can’t tell This amount is outside the measured range', 1],
    // Рынка нет или пул не ответил — выбирать сумму не из чего: линейки нет.
    ['рынка нет', { curves: null }, 'no exit market No market', 0],
    ['ошибка источника', { curves: undefined, error: '<b>Router timed out</b>' }, '&lt;b&gt;Router timed out&lt;/b&gt; Try again', 0],
    ['ошибка при старых кривых', { error: 'Router timed out' }, 'Router timed out Try again', 0],
  ] as [string, Given, string, number][])('%s', (_, over, reason, rulers) => {
    const markup = render(over);
    expect(text(markup)).toContain(reason);
    expect(markup.match(/type="range"/g) ?? []).toHaveLength(rulers);
    expect(text(markup)).not.toMatch(/\$[\d,]+ back/);
  });
});

test('анимации в разметке нет: её целиком задаёт motion.css, и только без prefers-reduced-motion', () => {
  expect(render({ amountUsd: 20_000 })).not.toMatch(/<animate|transition:|animation/);
});

describe('ползунок и план покупки отвечают одинаково', () => {
  const screen = (clustersSupplyPct: number, queueUsd?: number) =>
    text(html(<TokenView {...view({ clusterTokens: 100, clustersSupplyPct, ...(queueUsd && { exact: { amountUsd: 1_000, queueUsd } }) }, { fixUsd: 1_000 })} />));

  test.each([['Thin ice', undefined], ['Danger', 300]] as const)('группа 6.7%%, %s: сумму никто не называет безопасной, план не спорит с вердиктом', (word, queueUsd) => {
    const shown = screen(6.7, queueUsd);
    const plan = shown.slice(shown.indexOf('Order Close'), shown.indexOf('Facts we checked'));
    expect(shown.slice(0, shown.indexOf('Order Close'))).toContain(word);
    expect(plan).toContain('No amount is safe here');
    expect(plan).not.toMatch(/Danger|Thin ice|No way out/);
    expect(shown).toContain('no amount is safe here');            // под линейкой
    expect(plan).toContain('No amount is safe here. Linked wallets hold 6.7% of supply');
    // Меньший размер появится только после «Buy anyway» (swap.test.tsx).
    expect(plan).toContain('don’t buy it');
    expect(plan).toContain('Buy anyway, with limits');
    expect(shown).not.toMatch(/Safe size|ice holds up to \$|the ice holds/i);
  });

  test('чистая монета: план по-прежнему называет «Safe size» и «Ice holds up to»', () => {
    const shown = screen(0);
    expect(shown).toContain('Safe size $475');
    expect(shown).toContain('Ice holds up to $475');
    expect(shown).not.toContain('No amount is safe here');
  });
});
