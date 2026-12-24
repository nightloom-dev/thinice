import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { Pool as PoolFact } from '../../components/facts/pool.tsx';
import { STROKE } from '../../components/ink/pen.ts';
import { model, type ScreenState } from '../../components/token-screen/model';
import { LOFI, token } from '../../e2e/mocks';
import type { Check, Curves, LiquidityReport, Pool, Status, TokenResponse } from '../../src/contracts';
import { text } from './text';

const POOL: Pool = {
  address: '0x1', dex: 'Cetus', pair: 'LOFI / SUI', feePct: 0.25,
  tvlUsd: 120_000, volume24hUsd: 4_500, createdAt: '2026-01-01T00:00:00Z',
};
const REPORT: LiquidityReport = {
  pools: [POOL],
  mainPool: '0x1',
  firstPool: '0x1',
  tvlUsd: 120_000,
  feeCheck: { id: 'pool_fee', status: 'ok', title: 'Pool fee', detail: 'Main pool (Cetus) fee is 0.25%', source: 'GeckoTerminal' },
  entry: {
    check: { id: 'entry', status: 'ok', title: 'Entry timing', detail: 'Price at 50% of the 24h range, 3.0% in 4h', source: 'GeckoTerminal' },
    range24hPct: 50, range7dPct: 80, change4hPct: 3,
  },
  stamp: { source: 'GeckoTerminal', at: '2026-12-22T14:32:05Z' },
};
const unknownEntry = (detail: string): LiquidityReport['entry'] => ({
  check: { ...REPORT.entry.check, status: 'unknown', detail },
  range24hPct: null, range7dPct: null, change4hPct: null,
});

const failed = (message: string) => ({ error: { code: 'UPSTREAM_UNAVAILABLE' as const, message } });
/** Раскрытая строка Pool: пулы, глубина, проверки и момент входа. */
const render = (report?: LiquidityReport, part: Partial<ScreenState> = {}, checks: Partial<Pick<TokenResponse, 'lp' | 'volume'>> = {}) => {
  const state: ScreenState = {
    token: { data: report && { ...token(), liquidity: report, ...checks } }, curve: {}, clusters: {}, amountUsd: 500, ...part,
  };
  return html(<PoolFact state={state} m={model(state)} />);
};
/** Проверка списком: от названия до конца пункта. */
const item = (markup: string, title: string) => [...markup.matchAll(/<li.*?<\/li>/g)].map(([li]) => li).find((li) => li.includes(`<b>${title}</b>`));

describe('пулы', () => {
  test('один пул: все колонки, главный помечен, источник и время', () => {
    const out = text(render(REPORT));
    expect(out).toContain('Cetus (main) LOFI / SUI 0.25% $120,000 $4,500');
    expect(out).toContain('GeckoTerminal · 2026-12-22 14:32 UTC');
    expect(out).toContain('Pool fee OK Main pool (Cetus) fee is 0.25%');
  });

  test('дорогой пул: предупреждение словом и причиной', () => {
    const detail = 'Main pool (Cetus) fee is 1%';
    const out = text(render({ ...REPORT, pools: [{ ...POOL, feePct: 1 }], feeCheck: { ...REPORT.feeCheck, status: 'warn', detail } }));
    expect(out).toContain(`Warning ${detail}`);
  });

  test('пулов много: пять самых крупных и главный, итог — по всем', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i): Pool => ({ ...POOL, address: `0x${i + 1}`, dex: `dex${i + 1}`, tvlUsd: (i + 1) * 100, volume24hUsd: 10 }));
    const show = (n: number, mainPool: string) => render({ ...REPORT, pools: many(n), mainPool, tvlUsd: 19_000 });
    const names = (out: string) => out.match(/dex\d+/g);
    const out = show(19, '0x19');
    expect(names(out)).toEqual(['dex19', 'dex18', 'dex17', 'dex16', 'dex15']);
    expect(out).toMatch(/<button[^>]* aria-expanded="false"[^>]*>Show all 19 pools<\/button>/);
    expect(text(out)).toContain('All pools $19,000 $190');
    // Главный пул виден, даже если он не из крупных.
    expect(names(show(19, '0x2'))).toEqual(['dex19', 'dex18', 'dex17', 'dex16', 'dex15', 'dex2']);
    expect(names(show(5, '0x5'))).toHaveLength(5);
    expect(show(5, '0x5')).not.toContain('Show all');
  });

  test('комиссия не сообщена', () => {
    expect(text(render({ ...REPORT, pools: [{ ...POOL, feePct: null }] }))).toContain('Not reported');
  });

  test('нет пулов: unknown с причиной, без таблицы', () => {
    const out = render({ ...REPORT, pools: [], mainPool: null, feeCheck: { ...REPORT.feeCheck, status: 'unknown', detail: 'No pools found' } });
    expect(text(out)).toContain('Pool fee Not checked No pools found');
    expect(out).not.toContain('<table');
  });

  test('имя пула — только текст', () => {
    expect(render({ ...REPORT, pools: [{ ...POOL, pair: '<img src=x>' }] })).not.toContain('<img');
  });
});

describe('концентрация LP и объём', () => {
  const check = (id: 'lp' | 'volume', status: Status): Check =>
    ({ id, status, title: `title ${id}`, detail: `detail ${id}`, source: `source ${id}` });

  test.each([['ok', 'OK', 'tick'], ['warn', 'Warning', 'ring'], ['unknown', 'Not checked', null]] as const)(
    '%s: обе строки со словом, жестом и источником', (status, word, gesture) => {
      const out = render(REPORT, {}, { lp: check('lp', status), volume: check('volume', status) });
      for (const id of ['lp', 'volume']) {
        expect(text(out)).toContain(`title ${id} ${word} detail ${id} Source: source ${id}`);
        const row = item(out, `title ${id}`)!;
        expect(row.includes('ti-tick') ? 'tick' : row.includes(`d="${STROKE.ring}"`) ? 'ring' : null).toBe(gesture);
      }
    });

  test('маршрут не прислал проверки: строк нет', () => {
    const out = render(REPORT, {}, { lp: undefined, volume: undefined });
    expect(item(out, 'Pool fee')).toBeDefined();
    expect(text(out)).not.toMatch(/Liquidity concentration|Volume quality/);
  });
});

// Постоянное произведение: цена 1 $, резерв долларов reserve; sell — от $50 до вдвое больше резерва.
const curves = (reserve: number): Curves => ({
  coinType: LOFI,
  buy: [],
  sell: Array.from({ length: 12 }, (_, i) => 50 * ((2 * reserve) / 50) ** (i / 11))
    .map((tokens) => ({ tokens, usd: (reserve * tokens) / (reserve + tokens) })),
  feePct: 0,
  stamp: { source: 'Cetus', at: '2026-12-22T14:30:00Z' },
});

describe('рабочая глубина', () => {
  const depth = (c: Curves) => text(render(REPORT, { curve: { data: { ...c, iceHoldsUsd: null } } }));

  test('10%, 20% и 50% рядом с заявленным TVL, источник кривой', () => {
    const out = depth(curves(100_000));
    expect(out).toMatch(/Shown by trackers \$120,000 Price falls 10% about \$[\d,]+ Price falls 20% about \$[\d,]+ Price falls 50% about \$[\d,]+/);
    expect(out).toContain('Cetus · 2026-12-22 14:30 UTC');
  });

  test('мельче и глубже сетки', () => {
    expect(depth(curves(150))).toContain('Price falls 10% under $50');
    // цена не падает вовсе: 10% дальше последней точки
    const flat = [50, 100, 150].map((n) => ({ tokens: n, usd: n }));
    expect(depth({ ...curves(500), sell: flat })).toContain('Price falls 10% over $150');
  });

  test('загрузка, нет рынка, ошибка источника: без цифр, таблица на месте', () => {
    expect(text(render(REPORT))).toMatch(/Price falls 10% Price falls 20% Price falls 50%/);
    const none = text(render(REPORT, { curve: { error: { code: 'NO_MARKET', message: 'No exit price for this token' } } }));
    expect(none).toContain('Price falls 50% Not checked No exit price for this token');
    const out = text(render(REPORT, { curve: failed('Quoter timed out') }));
    expect(out).toContain('Price falls 50% Not checked Quoter timed out');
    expect(out).toContain('$120,000 $4,500');
    for (const row of [none, out]) expect(row).not.toMatch(/Price falls \d+% (about|over|under)/);
  });
});

describe('момент входа', () => {
  test('место в диапазоне 24ч и 7д, изменение за 4ч, источник', () => {
    const out = render(REPORT);
    expect(text(out)).toContain('Entry timing OK Price at 50% of the 24h range, 3.0% in 4h');
    expect(text(out)).toContain('24h range: price at 50%');
    expect(text(out)).toContain('4h change: +3%');
    expect(text(out)).toContain('7d range: price at 80%');
    expect(text(out)).toContain('GeckoTerminal · 2026-12-22 14:32 UTC');
  });

  test('мало свечей: «Not checked» с причиной, без цифр', () => {
    const out = render({ ...REPORT, entry: unknownEntry('Less than 24 hours of price history') });
    expect(text(out)).toContain('Entry timing Not checked Less than 24 hours of price history');
    expect(out).not.toContain('24h range:');
    expect(out).not.toContain('4h change');
  });

  test('цена без движения: места в диапазоне нет', () => {
    const out = render({ ...REPORT, entry: { ...REPORT.entry, range24hPct: null } });
    expect(text(out)).toContain('24h range: not available');
    expect(text(out)).toContain('4h change: +3%');
  });
});

test.each([
  ['pools', 'Pools Reading the pools…', 'Pools Not checked. GeckoTerminal timed out'],
  ['entry timing', 'Entry timing', 'Entry timing Not checked GeckoTerminal timed out'],
])('%s: загрузка и ошибка источника', (_, loading, error) => {
  expect(text(render())).toContain(loading);
  expect(text(render())).not.toContain('Not checked');
  expect(text(render(undefined, { token: failed('GeckoTerminal timed out') }))).toContain(error);
});
