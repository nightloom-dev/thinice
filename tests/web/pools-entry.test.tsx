import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { Pool as PoolFact } from '../../components/facts/pool.tsx';
import { STROKE } from '../../components/ink/pen.ts';
import { model, type ScreenState } from '../../components/token-screen/model';
import { LOFI, token } from '../../e2e/mocks';
import type { Check, Curves, LiquidityReport, Pool, Status, TokenResponse } from '../../src/contracts';
import { SOURCE_LABEL, text } from './text';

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
/** The expanded Pool row: pools, depth, checks and entry timing. */
const render = (report?: LiquidityReport, part: Partial<ScreenState> = {}, checks: Partial<Pick<TokenResponse, 'lp' | 'volume'>> = {}) => {
  const state: ScreenState = {
    token: { data: report && { ...token(), liquidity: report, ...checks } }, curve: {}, clusters: {}, amountUsd: 500, ...part,
  };
  return html(<PoolFact state={state} m={model(state)} />);
};
/** A check as a list item: from its name to the end of the item. */
const item = (markup: string, title: string) => [...markup.matchAll(/<li.*?<\/li>/g)].map(([li]) => li).find((li) => li.includes(`<b>${title}</b>`));

describe('pools', () => {
  test('one pool: all columns, the main one is marked; no source or time', () => {
    const out = text(render(REPORT));
    expect(out).toContain('Cetus (main) LOFI / SUI 0.25% $120,000 $4,500');
    expect(out).not.toMatch(SOURCE_LABEL);
    expect(out).toContain('Pool fee OK Main pool (Cetus) fee is 0.25%');
  });

  test('expensive pool: a warning with a word and a reason', () => {
    const detail = 'Main pool (Cetus) fee is 1%';
    const out = text(render({ ...REPORT, pools: [{ ...POOL, feePct: 1 }], feeCheck: { ...REPORT.feeCheck, status: 'warn', detail } }));
    expect(out).toContain(`Warning ${detail}`);
  });

  test('many pools: the five largest and the main one, the total covers all', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i): Pool => ({ ...POOL, address: `0x${i + 1}`, dex: `dex${i + 1}`, tvlUsd: (i + 1) * 100, volume24hUsd: 10 }));
    const show = (n: number, mainPool: string) => render({ ...REPORT, pools: many(n), mainPool, tvlUsd: 19_000 });
    const names = (out: string) => out.match(/dex\d+/g);
    const out = show(19, '0x19');
    expect(names(out)).toEqual(['dex19', 'dex18', 'dex17', 'dex16', 'dex15']);
    expect(out).toMatch(/<button[^>]* aria-expanded="false"[^>]*>Show all 19 pools<\/button>/);
    expect(text(out)).toContain('All pools $19,000 $190');
    // The main pool is visible even when it is not among the largest.
    expect(names(show(19, '0x2'))).toEqual(['dex19', 'dex18', 'dex17', 'dex16', 'dex15', 'dex2']);
    expect(names(show(5, '0x5'))).toHaveLength(5);
    expect(show(5, '0x5')).not.toContain('Show all');
  });

  test('the fee is not reported', () => {
    expect(text(render({ ...REPORT, pools: [{ ...POOL, feePct: null }] }))).toContain('Not reported');
  });

  test('no pools: unknown with a reason, without a table', () => {
    const out = render({ ...REPORT, pools: [], mainPool: null, feeCheck: { ...REPORT.feeCheck, status: 'unknown', detail: 'No pools found' } });
    expect(text(out)).toContain('Pool fee Not checked No pools found');
    expect(out).not.toContain('<table');
  });

  test('a pool name is only text', () => {
    expect(render({ ...REPORT, pools: [{ ...POOL, pair: '<img src=x>' }] })).not.toContain('<img');
  });
});

describe('LP concentration and volume', () => {
  const check = (id: 'lp' | 'volume', status: Status): Check =>
    ({ id, status, title: `title ${id}`, detail: `detail ${id}`, source: `source ${id}` });

  test.each([['ok', 'OK', 'tick'], ['warn', 'Warning', 'ring'], ['unknown', 'Not checked', null]] as const)(
    '%s: both rows with a word and a gesture, without a source', (status, word, gesture) => {
      const out = render(REPORT, {}, { lp: check('lp', status), volume: check('volume', status) });
      for (const id of ['lp', 'volume']) {
        const row = item(out, `title ${id}`)!;
        expect(text(row)).toBe(`title ${id} ${word} detail ${id}.`);
        expect(row.includes('ti-tick') ? 'tick' : row.includes(`d="${STROKE.ring}"`) ? 'ring' : null).toBe(gesture);
      }
    });

  test('the route did not send the checks: no rows', () => {
    const out = render(REPORT, {}, { lp: undefined, volume: undefined });
    expect(item(out, 'Pool fee')).toBeDefined();
    expect(text(out)).not.toMatch(/Liquidity concentration|Volume quality/);
  });
});

// Constant product: the price is $1 and reserve is the dollar reserve; sell goes from $50 to twice the reserve.
const curves = (reserve: number): Curves => ({
  coinType: LOFI,
  buy: [],
  sell: Array.from({ length: 12 }, (_, i) => 50 * ((2 * reserve) / 50) ** (i / 11))
    .map((tokens) => ({ tokens, usd: (reserve * tokens) / (reserve + tokens) })),
  feePct: 0,
  stamp: { source: 'Cetus', at: '2026-12-22T14:30:00Z' },
});

describe('working depth', () => {
  const depth = (c: Curves) => text(render(REPORT, { curve: { data: { ...c, iceHoldsUsd: null } } }));

  test('10%, 20% and 50% next to the stated TVL, without the curve source', () => {
    const out = depth(curves(100_000));
    expect(out).toMatch(/Shown by trackers \$120,000 Price falls 10% about \$5\.2K Price falls 20% about \$11K Price falls 50% about \$31K /);
    expect(out).not.toMatch(SOURCE_LABEL);
  });

  test('shallower and deeper than the grid', () => {
    expect(depth(curves(150))).toContain('Price falls 10% under $50');
    // the price does not fall at all: 10% is beyond the last point
    const flat = [50, 100, 150].map((n) => ({ tokens: n, usd: n }));
    expect(depth({ ...curves(500), sell: flat })).toContain('Price falls 10% over $150');
  });

  test('loading, no market, source error: no figures, the table is in place', () => {
    expect(text(render(REPORT))).toMatch(/Price falls 10% Price falls 20% Price falls 50%/);
    const none = text(render(REPORT, { curve: { error: { code: 'NO_MARKET', message: 'No exit price for this token' } } }));
    expect(none).toContain('Price falls 50% Not checked No exit price for this token');
    const out = text(render(REPORT, { curve: failed('Quoter timed out') }));
    expect(out).toContain('Price falls 50% Not checked Quoter timed out');
    expect(out).toContain('$120,000 $4,500');
    for (const row of [none, out]) expect(row).not.toMatch(/Price falls \d+% (about|over|under)/);
  });
});

describe('entry timing', () => {
  test('position in the 24h and 7d range, change over 4h', () => {
    const out = render(REPORT);
    expect(text(out)).toContain('Entry timing OK Price at 50% of the 24h range, 3.0% in 4h');
    expect(text(out)).toContain('Price is at 80% of its 7-day range (0% is the low, 100% is the high).');
    // The check itself already names the day and the 4 hours, so the line under it does not repeat them.
    expect(text(out)).not.toMatch(/24h range:|4h change/);
  });

  test("few candles: 'Not checked' with a reason, without figures", () => {
    const out = render({ ...REPORT, entry: unknownEntry('Less than 24 hours of price history') });
    expect(text(out)).toContain('Entry timing Not checked Less than 24 hours of price history');
    expect(out).not.toContain('7-day range');
  });

  test('a price without movement: no position in the range', () => {
    const out = render({ ...REPORT, entry: { ...REPORT.entry, range7dPct: null } });
    expect(text(out)).toContain('7-day range: not available.');
  });
});

test.each([
  ['pools', 'Pools Reading the pools…', 'Pools Not checked. GeckoTerminal timed out'],
  ['entry timing', 'Entry timing', 'Entry timing Not checked GeckoTerminal timed out'],
])('%s: loading and source error', (_, loading, error) => {
  expect(text(render())).toContain(loading);
  expect(text(render())).not.toContain('Not checked');
  expect(text(render(undefined, { token: failed('GeckoTerminal timed out') }))).toContain(error);
});
