import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { Entry } from '../../components/entry';
import { Pools } from '../../components/pools';
import type { Check, Curves, LiquidityReport, Pool, Status } from '../../src/contracts';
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

describe('пулы', () => {
  test('один пул: все колонки, главный помечен, источник и время', () => {
    const out = text(html(<Pools report={REPORT} />));
    expect(out).toContain('Cetus (main) LOFI / SUI 0.25% $120,000 $4,500');
    expect(out).toContain('GeckoTerminal · 2026-12-22 14:32 UTC');
    expect(out).toContain('OK');
  });

  test('дорогой пул: предупреждение словом и причиной', () => {
    const detail = 'Main pool (Cetus) fee is 1%';
    const out = text(html(<Pools report={{ ...REPORT, pools: [{ ...POOL, feePct: 1 }], feeCheck: { ...REPORT.feeCheck, status: 'warn', detail } }} />));
    expect(out).toContain(`Warning ${detail}`);
  });

  test('комиссия не сообщена', () => {
    expect(text(html(<Pools report={{ ...REPORT, pools: [{ ...POOL, feePct: null }] }} />))).toContain('Not reported');
  });

  test('нет пулов: unknown с причиной, без таблицы', () => {
    const out = html(<Pools report={{ ...REPORT, pools: [], mainPool: null, feeCheck: { ...REPORT.feeCheck, status: 'unknown', detail: 'No pools found' } }} />);
    expect(text(out)).toContain('Unknown No pools found');
    expect(out).not.toContain('<table');
  });

  test('имя пула — только текст', () => {
    expect(html(<Pools report={{ ...REPORT, pools: [{ ...POOL, pair: '<img src=x>' }] }} />)).not.toContain('<img');
  });
});

describe('концентрация LP и объём', () => {
  const check = (id: 'lp' | 'volume', status: Status): Check =>
    ({ id, status, title: `title ${id}`, detail: `detail ${id}`, source: `source ${id}` });

  test.each([['ok', 'OK', 'solid'], ['warn', 'Warning', 'cracking'], ['unknown', 'Unknown', 'unknown']] as const)(
    '%s: обе строки со словом, цветом и источником', (status, word, tone) => {
      const out = html(<Pools report={REPORT} lp={check('lp', status)} volume={check('volume', status)} />);
      for (const id of ['lp', 'volume']) {
        expect(text(out)).toContain(`title ${id} ${word} detail ${id} Source: source ${id}`);
      }
      // Значок комиссии пула — ok, поэтому считаем только значки строк.
      const rows = out.slice(out.indexOf('title lp'));
      expect(rows.match(/tone-\w+/g)).toEqual([`tone-${tone}`, `tone-${tone}`]);
    });

  test('маршрут не прислал проверки: строк нет', () => {
    expect(html(<Pools report={REPORT} />)).not.toContain('<ul');
  });
});

// Постоянное произведение: цена 1 $, резерв долларов reserve; sell — от $50 до вдвое больше резерва.
const curves = (reserve: number): Curves => ({
  coinType: '0x1::a::A',
  buy: [],
  sell: Array.from({ length: 12 }, (_, i) => 50 * ((2 * reserve) / 50) ** (i / 11))
    .map((tokens) => ({ tokens, usd: (reserve * tokens) / (reserve + tokens) })),
  feePct: 0,
  stamp: { source: 'Cetus', at: '2026-12-22T14:30:00Z' },
});

describe('рабочая глубина', () => {
  const depth = (c: Curves | null) => text(html(<Pools report={REPORT} curves={c} />));

  test('2% и 10% рядом с заявленным TVL, источник кривой', () => {
    const out = depth(curves(100_000));
    expect(out).toMatch(/Shown by trackers \$120,000 Holds a 2% drop ≈ \$[\d,]+ Holds a 10% drop ≈ \$[\d,]+/);
    expect(out).toContain('Cetus · 2026-12-22 14:30 UTC');
  });

  test('мельче и глубже сетки', () => {
    expect(depth(curves(500))).toContain('Holds a 2% drop under $50');
    // цена не падает вовсе: 2% и 10% дальше последней точки
    const flat = [50, 100, 150].map((n) => ({ tokens: n, usd: n }));
    expect(depth({ ...curves(500), sell: flat })).toContain('Holds a 10% drop over $150');
  });

  test('загрузка, нет рынка, ошибка источника: без цифр, таблица на месте', () => {
    expect(text(html(<Pools report={REPORT} />))).toContain('Loading working depth…');
    expect(depth(null)).toContain('Unknown No exit price curve');
    const failed = text(html(<Pools report={REPORT} curvesError="Quoter timed out" />));
    expect(failed).toContain('Source error Quoter timed out');
    expect(failed).toContain('$120,000 $4,500');
    expect(failed).not.toContain('2% drop');
  });
});

describe('момент входа', () => {
  test('полоса, изменение за 4ч, диапазон 7д, источник', () => {
    const out = html(<Entry report={REPORT} />);
    expect(out).toContain('aria-label="Price at 50% of the 24h range"');
    expect(out).toContain('x="49"');
    expect(text(out)).toContain('4h change: +3.0%');
    expect(text(out)).toContain('7d range: price at 80%');
    expect(text(out)).toContain('GeckoTerminal · 2026-12-22 14:32 UTC');
  });

  test('мало свечей: unknown с причиной, без полосы и цифр', () => {
    const out = html(<Entry report={{ ...REPORT, entry: unknownEntry('Less than 24 hours of price history') }} />);
    expect(text(out)).toContain('Unknown Less than 24 hours of price history');
    expect(out).not.toContain('range-bar');
    expect(out).not.toContain('4h change');
  });

  test('цена без движения: полосы нет', () => {
    const out = html(<Entry report={{ ...REPORT, entry: { ...REPORT.entry, range24hPct: null } }} />);
    expect(out).not.toContain('range-bar');
    expect(text(out)).toContain('4h change: +3.0%');
  });
});

test.each([['pools', Pools], ['entry timing', Entry]] as const)('%s: загрузка и ошибка источника', (label, Block) => {
  expect(text(html(<Block />))).toContain(`Loading ${label}…`);
  expect(text(html(<Block error="GeckoTerminal timed out" />))).toContain('Source error GeckoTerminal timed out');
});
