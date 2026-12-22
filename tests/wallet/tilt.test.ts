import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { entryTiming } from '../../lib/liquidity.ts';
import { readTrade, readWallet } from '../../lib/wallet.ts';
import { USDC } from '../../src/contracts/network.ts';
import type { MarketData, Quoter } from '../../src/contracts/market.ts';
import type { SuiReader } from '../../src/contracts/sui.ts';
import { SUI } from '../../lib/wallet/history.ts';

// Synthetic history in USDC: dollars are the trade amounts, so no candles are needed.
const ME = '0xabc';
const A = '0x7::a::A';
const B = '0x8::b::B';
const NOW = Date.parse('2026-12-10T12:00:00Z');
const START = NOW - 3 * 86_400_000;
beforeEach(() => void vi.useFakeTimers({ now: NOW }));
afterEach(() => void vi.useRealTimers());

function swap(digest: string, minute: number, spent: [string, number], received: [string, number]) {
  const change = (coin: string, units: number) =>
    ({ owner: { address: ME }, coinType: { repr: coin }, amount: String(units * 1e6) });
  return {
    digest,
    sender: { address: ME },
    effects: {
      checkpoint: { sequenceNumber: minute },
      status: 'SUCCESS',
      timestamp: new Date(START + minute * 60_000).toISOString(),
      balanceChanges: { pageInfo: { hasNextPage: false }, nodes: [change(spent[0], -spent[1]), change(received[0], received[1])] },
    },
  };
}

/** A history of `nodes` without Cetus pools and without candles. */
function deps(nodes: ReturnType<typeof swap>[]) {
  const sui = {
    query: async (document: string, variables: { digest?: string }) => {
      const checkpoint = { sequenceNumber: 1, timestamp: new Date().toISOString() };
      if (document.includes('balances(')) return { checkpoint, address: null };
      if (!document.includes('transaction(digest')) return { transactions: { pageInfo: { hasPreviousPage: false }, nodes } };
      const node = nodes.find((n) => n.digest === variables.digest)!;
      return { checkpoint, transaction: { ...node, sender: { address: ME }, effects: { ...node.effects, checkpoint } } };
    },
    batch: async (items: unknown[]) => items.map((item) => (typeof item === 'string'
      ? { symbol: item === B ? 'B' : 'X', decimals: 6 }
      : { effects: { objectChanges: { pageInfo: { hasNextPage: false }, nodes: [] } } })),
  } as unknown as SuiReader;
  const market = { candles: async () => [], pools: async () => [], priceUsd: async () => ({}) } as unknown as MarketData;
  const quoter: Quoter = { quote: () => Promise.reject(new Error('unused')) };
  return { sui, quoter, market, entryTiming };
}

const STORY = [
  swap('in', 0, [USDC.type, 500], [A, 100]),
  swap('out', 60, [A, 100], [USDC.type, 400]),
  swap('revenge', 65, [USDC.type, 500], [B, 100]),
  swap('exit', 120, [B, 100], [USDC.type, 300]),
];

test('readWallet: a losing sale, a buy within the window and a sale at a loss give tilt for the amount of the loss', async () => {
  const report = await readWallet(deps(STORY), ME);

  expect(report.diagnoses).toMatchObject([{ kind: 'tilt', digest: 'revenge', symbol: 'B', costUsd: 200 }]);
  expect(report.mistakesUsd).toBe(200);
});

test('readTrade: the tilt of an earlier buy in the same history is not in the trade report', async () => {
  const nodes = [
    swap('in', 0, [USDC.type, 500], [B, 100]),
    swap('out', 60, [B, 100], [USDC.type, 400]),
    swap('revenge', 65, [USDC.type, 500], [B, 100]),
    swap('exit', 120, [B, 100], [USDC.type, 300]),
    swap('again', 125, [USDC.type, 500], [B, 100]),
  ];

  const report = (await readTrade(deps(nodes), 'again'))!;

  // The cost of tilt is not checked: the history ends with this trade and has no sales after it.
  expect(report.diagnoses).toMatchObject([{ kind: 'tilt', digest: 'again' }]);
});

test('readTrade: the history ends with the trade: there is tilt, the loss is not computed, and it is not $0', async () => {
  const report = (await readTrade(deps(STORY.slice(0, 3)), 'revenge'))!;

  expect(report.diagnoses).toMatchObject([{ kind: 'tilt', digest: 'revenge', costUsd: null }]);
  // The trade is not in a Cetus pool and the source knows no pools.
  expect(report.unchecked).toEqual(['thin_ice', 'fomo', 'overpaid_pool']);
});

test('readTrade: a sale without a buy in the history before this buy: tilt is not checked', async () => {
  const report = (await readTrade(deps([STORY[1]!, STORY[2]!]), 'revenge'))!;

  expect(report.diagnoses).toEqual([]);
  expect(report.unchecked).toContain('tilt');
});

test('readTrade: a sale of something bought in this history without a loss: tilt is checked', async () => {
  const nodes = [STORY[0]!, swap('out', 60, [A, 100], [USDC.type, 600]), STORY[2]!];

  expect((await readTrade(deps(nodes), 'revenge'))!.unchecked).not.toContain('tilt');
});

test("readTrade: a sale never has tilt, so it is not in 'not checked' even when the buy before it has no price", async () => {
  const story = [swap('in', 0, [SUI, 1000], [A, 100]), STORY[1]!]; // the source does not know the SUI rate

  expect((await readTrade(deps(story), 'out'))!).toMatchObject({ diagnoses: [], unchecked: ['overpaid_pool'] });
});
