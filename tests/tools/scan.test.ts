import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import type { MarketData, Quoter } from '../../src/contracts/market.ts';
import type { SuiReader } from '../../src/contracts/sui.ts';
import { scan, scanToken, table, topTokens, type Row, type State, type TopPools } from '../../tools/scan-core.ts';

// Первые шесть пулов страницы топа GeckoTerminal, записано 2026-12-22.
const page = JSON.parse(readFileSync('tests/fixtures/geckoterminal/top-pools.json', 'utf8')) as TopPools;

const row = (symbol: string, extra: Partial<Row> = {}): Row => ({
  coinType: `0x1::${symbol}::${symbol}`, symbol, status: 'checked', note: '',
  clustersPct: null, largestPct: null, lossPct: null, holderPct: null, ...extra,
});

test('из топа пулов берём монеты по порядку, без повторов и котировочных', () => {
  expect(topTokens([page, page]).map((t) => t.symbol)).toEqual(['MAGMA', 'USDSUI', 'DEEP']);
});

test('таблица: по доле кластеров, при равной — по потере, непроверенные внизу', () => {
  const lines = table([
    row('NONE', { status: 'launchpad' }),
    row('SMALL', { clustersPct: 1, lossPct: 90 }),
    row('BIG', { clustersPct: 20, lossPct: 5 }),
    row('BIGLOSS', { clustersPct: 20, lossPct: 40 }),
  ]).split('\n').slice(2);
  expect(lines.map((l) => l.split('|')[1]!.trim())).toEqual(['BIGLOSS', 'BIG', 'SMALL', 'NONE']);
  expect(lines.at(-1)).toContain('лаунчпад');
});

test('после обрыва готовые монеты не проверяются заново, отказ источника — проверяется', async () => {
  const tokens = ['A', 'B', 'C'].map((s) => ({ coinType: `0x1::${s}::${s}`, symbol: s }));
  const state: State = { tokens, rows: {} };
  let saved = '';
  const save = (s: State) => { saved = JSON.stringify(s); };
  await expect(scan(state, async (t) => {
    if (t.symbol === 'C') throw new Error('обрыв');
    return row(t.symbol, t.symbol === 'B' ? { status: 'failed' } : {});
  }, save)).rejects.toThrow('обрыв');

  const asked: string[] = [];
  const resumed = JSON.parse(saved) as State;
  await scan(resumed, async (t) => { asked.push(t.symbol); return row(t.symbol); }, save);
  expect(asked).toEqual(['B', 'C']);
  expect(Object.values(resumed.rows).map((r) => r.status)).toEqual(['checked', 'checked', 'checked']);
});

test('отказ GeckoTerminal — строка «не проверено», а не исключение', async () => {
  const market = { pools: () => Promise.reject(new Error('429')) } as unknown as MarketData;
  const { row: result, report } = await scanToken(
    { market, sui: {} as SuiReader, quoter: {} as Quoter }, { coinType: '0x1::a::A', symbol: 'A' },
  );
  expect(result.status).toBe('failed');
  expect(report).toBeUndefined();
});
