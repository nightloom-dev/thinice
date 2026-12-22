import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import type { MarketData, Quoter } from '../../src/contracts/market.ts';
import type { SuiReader } from '../../src/contracts/sui.ts';
import { scan, scanToken, table, topTokens, type Row, type State, type TopPools } from '../../tools/scan-core.ts';

// The first six pools of the GeckoTerminal top page, recorded 2026-12-22.
const page = JSON.parse(readFileSync('tests/fixtures/geckoterminal/top-pools.json', 'utf8')) as TopPools;

const row = (symbol: string, extra: Partial<Row> = {}): Row => ({
  coinType: `0x1::${symbol}::${symbol}`, symbol, status: 'checked', note: '',
  clustersPct: null, creatorPct: null, largestPct: null, lossPct: null, holderPct: null, ...extra,
});

test('coins are taken from the top pools in order, without repeats or quote coins', () => {
  expect(topTokens([page, page]).map((t) => t.symbol)).toEqual(['MAGMA', 'USDSUI', 'DEEP']);
});

test('table: by cluster share, then by loss when equal, unchecked ones at the bottom', () => {
  const lines = table([
    row('NONE', { status: 'launchpad' }),
    row('SMALL', { clustersPct: 1, lossPct: 90 }),
    row('BIG', { clustersPct: 20, lossPct: 5 }),
    row('BIGLOSS', { clustersPct: 20, lossPct: 40 }),
  ]).split('\n').slice(2);
  expect(lines.map((l) => l.split('|')[1]!.trim())).toEqual(['BIGLOSS', 'BIG', 'SMALL', 'NONE']);
  expect(lines.at(-1)).toContain('launchpad');
});

test('after an interruption finished coins are not checked again, a source failure is', async () => {
  const tokens = ['A', 'B', 'C'].map((s) => ({ coinType: `0x1::${s}::${s}`, symbol: s }));
  const state: State = { tokens, rows: {} };
  let saved = '';
  const save = (s: State) => { saved = JSON.stringify(s); };
  await expect(scan(state, async (t) => {
    if (t.symbol === 'C') throw new Error('interrupted');
    return row(t.symbol, t.symbol === 'B' ? { status: 'failed' } : {});
  }, save)).rejects.toThrow('interrupted');

  const asked: string[] = [];
  const resumed = JSON.parse(saved) as State;
  await scan(resumed, async (t) => { asked.push(t.symbol); return row(t.symbol); }, save);
  expect(asked).toEqual(['B', 'C']);
  expect(Object.values(resumed.rows).map((r) => r.status)).toEqual(['checked', 'checked', 'checked']);
});

test("a GeckoTerminal failure is a 'not checked' row, not an exception", async () => {
  const market = { pools: () => Promise.reject(new Error('429')) } as unknown as MarketData;
  const { row: result, report } = await scanToken(
    { market, sui: {} as SuiReader, quoter: {} as Quoter }, { coinType: '0x1::a::A', symbol: 'A' },
  );
  expect(result.status).toBe('failed');
  expect(report).toBeUndefined();
});

const COIN = '0x0000000000000000000000000000000000000000000000000000000000000abc::meme::MEME';
const NOW = '2026-12-22T12:00:00.000Z';
const tx = (sender: string, changes: [owner: string, amount: number][]) => ({
  sender: { address: sender },
  effects: {
    checkpoint: { sequenceNumber: 10 }, timestamp: NOW,
    balanceChanges: {
      pageInfo: { hasNextPage: false },
      nodes: changes.map(([address, amount]) => ({ owner: { address }, amount: String(amount), coinType: { repr: COIN } })),
    },
  },
});

/** In-memory network: supply is 10,000; the creator holds 9%, the linked group of three around buyer 0xa holds 6%. */
function deps(creator: string | null) {
  const balances: Record<string, number> = { '0xboss': 900, '0xa': 100, '0xb': 200, '0xc': 300 };
  const sent: Record<string, unknown[]> = { '0xa': [tx('0xa', [['0xa', -2], ['0xb', 1], ['0xc', 1]])] };
  const sui: Pick<SuiReader, 'query' | 'batch'> = {
    query: async <T>(document: string, variables?: Record<string, unknown>) => {
      if (variables?.coin) {
        return {
          checkpoint: { sequenceNumber: 1, timestamp: NOW },
          coinMetadata: { decimals: 0, supply: '10000', supplyState: 'FIXED', regulatedState: 'UNREGULATED' },
        } as T;
      }
      if (variables?.type) return { objects: { nodes: [] } } as T;
      if (variables?.package) {
        return { object: { previousTransaction: creator && {
          sender: { address: creator }, effects: { objectChanges: { pageInfo: { hasNextPage: false }, nodes: [] } },
        } } } as T;
      }
      if (document.includes('commands(')) return { transactions: { nodes: [] } } as T;
      if (document.startsWith('{ checkpoint')) {
        const old = document.includes('sequenceNumber:');
        return { checkpoint: { sequenceNumber: old ? 0 : 1_000_000, timestamp: old ? '2026-12-19T12:00:00.000Z' : NOW } } as T;
      }
      return { object: null, transactions: { pageInfo: { hasNextPage: false }, nodes: [tx('0xa', [['0xa', 1]])] } } as T;
    },
    batch: async <I, T>(items: I[], fragment: (item: I) => string) => items.map((item) => {
      const text = fragment(item);
      const address = /address:"([^"]+)"/.exec(text)![1]!;
      return {
        balance: { totalBalance: String(balances[address] ?? 0) },
        asObject: null,
        transactions: { pageInfo: { hasPreviousPage: false, startCursor: '' }, nodes: text.includes('AFFECTED') ? [] : sent[address] ?? [] },
      } as T;
    }),
  };
  const market = {
    pools: async () => [{ address: '0xp', dex: 'cetus', pair: 'MEME / SUI', feePct: 1, tvlUsd: 1000, volume24hUsd: 1, createdAt: NOW }],
  } as unknown as MarketData;
  const quoter: Quoter = { quote: async () => null };
  return { sui: sui as SuiReader, market, quoter };
}

test('the cluster share covers only linked wallets, a larger creator has its own column', async () => {
  const { row: result, report } = await scanToken(deps('0xboss'), { coinType: COIN, symbol: 'MEME' });
  expect(report!.clusters.map((c) => c.kind)).toEqual(['creator', 'linked']);
  expect(result).toMatchObject({ status: 'checked', clustersPct: 6, creatorPct: 9, largestPct: 6 });
  // The creator group does not take part in sorting: 7% linked ranks above 6% linked plus 9% at the creator.
  const lines = table([result, row('LINKED', { clustersPct: 7 })]).split('\n').slice(2);
  expect(lines.map((l) => l.split('|')[1]!.trim())).toEqual(['LINKED', 'MEME']);
});

test("the creator is unknown: 'not checked' without a report", async () => {
  const { row: result, report } = await scanToken(deps(null), { coinType: COIN, symbol: 'MEME' });
  expect(result).toMatchObject({ status: 'failed', note: 'coin creator is unknown', clustersPct: null });
  expect(report).toBeUndefined();
});
