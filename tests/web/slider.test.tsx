import type { ChangeEvent, ComponentProps, ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { Answer } from '../../components/answer';
import { Phrase } from '../../components/phrase';
import { AmountSlider, STOPS, useMove } from '../../components/slider';
import { model, type ScreenState } from '../../components/token-screen/model';
import { TokenView } from '../../components/token-screen/view';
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
  error?: string;                     // отказ /api/curve
  checks?: Check[];
  clusterTokens?: number;             // крупнейший linked, целые монеты
  clustersSupplyPct?: number;
  exact?: { amountUsd: number; queueUsd?: number | null };   // /api/stress по этой группе
  amountUsd?: number;
  onAmount?: (amountUsd: number) => void;
  onSettled?: (amountUsd: number) => void;
}

// Пропы — из того же model(), что и на экране: NaN и unknown проверяются на настоящей сборке входов decide().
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
    ...(exact && { base: {
      amountUsd: exact.amountUsd, x: { source: 'cluster', clusterId: 'g1' },
      data: exact.queueUsd === undefined ? undefined
        : { returnedUsd: returnedUsd(market!, exact.amountUsd), queueUsd: exact.queueUsd, stamp: market!.stamp },
    } }),
  };
  const failed: ScreenState['curve'] = error === undefined ? state.curve
    : { ...state.curve, error: { code: 'UPSTREAM_UNAVAILABLE', message: error } };
  const m = model({ ...state, curve: failed });
  return { m, state: { ...state, curve: failed }, error, amountUsd, onAmount, onSettled };
}
// Ответ и ползунок — как на экране: слово, цвет и причины «unknown» — сверху, дорожка и aria-valuetext — внизу.
function render(over?: Given) {
  const { m, error, amountUsd } = props(over);
  return html(
    <>
      <Answer verdict={m.verdict} dead={m.dead} answer={m.answer} amountUsd={amountUsd} checking error={error ?? (m.noMarket ? 'No market' : undefined)}
        noMarket={m.noMarket} onOutcome={() => {}} />
      <AmountSlider {...m.slider} amountUsd={amountUsd} onMove={() => {}} />
    </>,
  );
}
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
    const { m, amountUsd, onAmount, onSettled } = props(over);
    const move = useMove(onAmount, onSettled);
    const tree = AmountSlider({ ...m.slider, amountUsd, onMove: move });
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
    expect(render()).toMatch(new RegExp(`<input id="slide" type="range" min="0" max="${STOPS.length - 1}" step="1"`));
    const onAmount = vi.fn();
    const slider = rangeInput({ amountUsd: 1_000, onAmount });
    slider.moveTo(slider.value + 1);
    slider.moveTo(slider.value - 1);
    expect(onAmount.mock.calls).toEqual([[1_100], [950]]);
  });
});

// Поле суммы во фразе — тот же useMove, что у ползунка.
function sumInput(onAmount: (amountUsd: number) => void, onSettled: (amountUsd: number) => void) {
  let found: ReactElement<ComponentProps<'input'>> | undefined;
  const visit = (node: ReactNode): void => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node || typeof node !== 'object' || !('props' in node)) return;
    const element = node as ReactElement<{ children?: ReactNode }>;
    if (element.type === 'input') found = element as typeof found;
    visit(element.props.children);
  };
  function Probe() {
    const tree = Phrase({ coinType: 'c', symbol: 'LOFI', amountUsd: 500, onMove: useMove(onAmount, onSettled), onTokens: () => {} });
    visit(tree);
    return tree;
  }
  html(<Probe />);
  return (value: string) => found!.props.onChange!({ target: { value } } as ChangeEvent<HTMLInputElement>);
}

describe('сумма во фразе', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  test('правка меняет сумму сразу, onSettled — один раз после паузы; стёртое поле сумму не меняет', () => {
    const onAmount = vi.fn();
    const onSettled = vi.fn();
    const type = sumInput(onAmount, onSettled);
    type('$');
    type('');
    vi.advanceTimersByTime(60_000);
    expect(onAmount).not.toHaveBeenCalled();
    expect(onSettled).not.toHaveBeenCalled();

    type('$200');
    vi.advanceTimersByTime(299);
    type('$2,000');
    vi.advanceTimersByTime(300);
    expect(onAmount.mock.calls).toEqual([[200], [2_000]]);
    expect(onSettled.mock.calls).toEqual([[2_000]]);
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
    [100, 'solid', 'Safe'],
    [1_000, 'crack', 'Thin ice'],
    [20_000, 'broken', 'Danger'],
  ] as const)('$%d — %s: слово, цвет, потеря и aria-valuetext', (amountUsd, level, word) => {
    const markup = render({ amountUsd });
    const lost = amountUsd - returnedUsd(curves, amountUsd)!;
    expect(markup).toContain(`</svg>${word}</p>`);
    expect(markup).toContain(`class="verdict ${level}"`);
    expect(text(markup)).toContain(`you lose $${Math.round(lost).toLocaleString('en-US')} of`);
    expect(valueText(markup)).toBe(`$${amountUsd.toLocaleString('en-US')}, ${word}`);
    expect(text(markup)).toContain('synthetic · 2026-12-22 00:00 UTC');
  });

  const track = (over: Given) => render(over).match(/--track:([^"]+)"/)![1]!;

  test('дорожка окрашена уровнем своей потери: от Safe к Danger, без чужих продаж', () => {
    const colors = [...track({}).matchAll(/var\(--(\w+)\)/g)].map((m) => m[1]);
    expect([...new Set(colors)]).toEqual(['firm', 'crack', 'break']);
    expect(track({ clusterTokens: 100_000, clustersSupplyPct: 1 })).toBe(track({}));
  });

  test.each([
    ['доля группы', { clusterTokens: 100_000, clustersSupplyPct: 40 }],
    ['опасные права', { checks: clean({}, { mint: 'danger' }).checks }],
    ['не всё проверено', { checks: clean({}, { mint: 'unknown' }).checks }],
  ] as [string, Given][])('безопасной суммы нет (%s) — зелёное стало жёлтым, остальное как было', (_, over) => {
    expect(track(over)).toBe(track({}).replaceAll('var(--firm)', 'var(--crack)'));
  });

  test.each([['продать нельзя', { checks: clean({}, { sellable: 'danger' }).checks }], ['рынка нет', { curves: null }]] as [string, Given][])(
    '%s — вся дорожка --break', (_, over) => {
      expect(track(over)).toBe('var(--break)');
    });

  test('очередь за кластером ломает лёд и при малой потере', () => {
    expect(valueText(render({ amountUsd: 100, clusterTokens: 100_000, clustersSupplyPct: 1 }))).toBe('$100, Thin ice');
  });

  // В пуле 50M монет и $1M, выпуск 1B: кривая построена до 1% выпуска, крупнейший кластер держит 4%.
  describe('кластер за сеткой кривой', () => {
    const POOL = { tokens: 50_000_000, usd: 1_000_000, feePct: 0.25 };
    const linked = { clusterTokens: 40_000_000, clustersSupplyPct: 4 };
    const short = pool({ ...POOL, xMax: 10_000_000 }).curves;
    const UNCOVERED = 'Unknown What you keep if linked wallets sell first is outside the measured range. It needs an exact quote.';

    test.each([100, 1_000, 5_000])('$%d — не solid, причина видна', (amountUsd) => {
      expect(valueText(render({ curves: short, amountUsd }))).toContain('Safe');
      const markup = render({ curves: short, amountUsd, ...linked });
      expect(valueText(markup)).toContain('Thin ice');
      expect(text(markup)).toContain(UNCOVERED);
    });

    test('broken по другой причине остаётся broken', () => {
      const markup = render({ curves: short, amountUsd: 100, ...linked, checks: clean({}, { mint: 'danger' }).checks });
      expect(valueText(markup)).toBe('$100, Danger');
      expect(text(markup)).toContain(UNCOVERED);
    });

    test('кривая дошла до кластера — очередь посчитана: broken без пометки', () => {
      const full = pool({ ...POOL, xMax: linked.clusterTokens }).curves;
      const markup = render({ curves: full, amountUsd: 100, ...linked });
      expect(valueText(markup)).toBe('$100, Danger');
      expect(text(markup)).not.toContain('exact quote');
    });
  });

  test('кластер мельче первой точки сетки: вердикт по точной котировке своей суммы', () => {
    const { curves } = pool({ tokens: 50_000_000, usd: 1_000_000, feePct: 0.25, xMax: 10_000_000 });
    const small = { curves, amountUsd: 100, clusterTokens: 1_000, clustersSupplyPct: 0.0001 };
    const without = render(small);
    expect(valueText(without)).toBe('$100, Thin ice');
    expect(text(without)).toContain('exact quote');

    const quoted = render({ ...small, exact: { amountUsd: 100, queueUsd: 99 } });
    expect(valueText(quoted)).toBe('$100, Safe');
    expect(text(quoted)).not.toContain('exact quote');
    expect(valueText(render({ ...small, exact: { amountUsd: 100, queueUsd: 10 } }))).toBe('$100, Danger');

    for (const exact of [{ amountUsd: 110, queueUsd: 99 }, { amountUsd: 100 }]) {
      expect(render({ ...small, exact })).toBe(without);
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
    expect(text(markup)).toContain('Preliminary verdict: still checking linked wallets.');
    expect(valueText(markup)).toBe('$100, Thin ice');
    expect(text(render())).not.toContain('Preliminary');
  });
});

test('потеря меньше процента — не «−0%»', () => {
  const deep = pool({ tokens: 10_000_000, usd: 1_000_000, feePct: 0.25, xMax: 100_000 }).curves;
  expect(text(render({ curves: deep, amountUsd: 100 }))).toContain('comes back −<1%'.replace('<', '&lt;'));
});

describe('без кривых сумму всё равно можно выбрать', () => {
  test.each([
    ['загрузка', { curves: undefined }, 'Loading verdict…'],
    ['рынка нет', { curves: null }, 'Unknown No market'],
    ['сумма вне сетки', { amountUsd: 90_000 }, 'Unknown This amount is outside the measured range'],
    ['ошибка источника', { curves: undefined, error: '<b>Router timed out</b>' }, 'Source error &lt;b&gt;Router timed out'],
    ['ошибка при старых кривых', { error: 'Router timed out' }, 'Source error Router timed out'],
  ])('%s', (_, over: Given, reason) => {
    const markup = render(over);
    expect(text(markup)).toContain(reason);
    expect(markup.match(/type="range"/g)).toHaveLength(1);
    expect(markup).not.toContain('class="big"');
  });
});

test('анимации в разметке нет: её целиком выключает prefers-reduced-motion в globals.css', () => {
  expect(render({ amountUsd: 20_000 })).not.toMatch(/<animate|transition:|animation/);
});

describe('ползунок и план покупки отвечают одинаково', () => {
  // Через настоящий экран токена: условие от модели доходит до обоих.
  const screen = (clustersSupplyPct: number, clusterTokens = 100) => {
    const { state } = props({ clusterTokens, clustersSupplyPct, amountUsd: 1_000 });
    const market = { ...curves, iceHoldsUsd: 475 };
    return text(html(
      <TokenView coinType={market.coinType} state={{ ...state, curve: { data: market }, wider: { data: market }, fixUsd: 1_000 }}
        onAmount={() => {}} onSettled={() => {}} onOutcome={() => {}} onHolding={() => {}} onCheck={() => {}} onExplain={() => {}}
        onFix={() => {}} onClose={() => {}} onShare={() => {}} />,
    ));
  };

  test.each([['Thin ice', 100], ['Danger', 90_000]])('группа 6.7%%, %s: сумму никто не называет безопасной, план не спорит с вердиктом', (word, clusterTokens) => {
    const shown = screen(6.7, clusterTokens);
    const plan = shown.slice(shown.indexOf('Order Close'));
    expect(shown.slice(0, shown.indexOf('Order Close'))).toContain(word);
    expect(plan).toContain('No amount is safe here');
    expect(plan).not.toMatch(/Danger|Thin ice|No way out/);
    expect(shown).toContain('No amount is safe here. Linked wallets hold 6.7% of supply');
    // Меньший размер появится только после «Buy anyway» (swap.test.tsx).
    expect(plan).toContain('don’t buy it');
    expect(plan).toContain('Buy anyway, with limits');
    expect(shown).not.toMatch(/Safe size|Ice holds up to \$|Safe up to|the ice holds/);
  });

  test('чистая монета: план по-прежнему называет «Safe size» и «Ice holds up to»', () => {
    const shown = screen(0);
    expect(shown).toContain('Safe size $475');
    expect(shown).toContain('Ice holds up to $475');
    expect(shown).not.toContain('No amount is safe here');
  });
});
