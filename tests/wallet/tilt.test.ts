import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { entryTiming } from '../../lib/liquidity.ts';
import { readWallet } from '../../lib/wallet.ts';
import { USDC } from '../../lib/wallet/portfolio.ts';
import type { MarketData, Quoter } from '../../src/contracts/market.ts';
import type { SuiReader } from '../../src/contracts/sui.ts';

// Синтетическая история за USDC: доллары — это суммы сделок, свечи не нужны.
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
    effects: {
      status: 'SUCCESS',
      timestamp: new Date(START + minute * 60_000).toISOString(),
      balanceChanges: { pageInfo: { hasNextPage: false }, nodes: [change(spent[0], -spent[1]), change(received[0], received[1])] },
    },
  };
}

test('readWallet: убыточная продажа, покупка в окне и продажа в минус — тильт на сумму убытка', async () => {
  const nodes = [
    swap('in', 0, [USDC.type, 500], [A, 100]),
    swap('out', 60, [A, 100], [USDC.type, 400]),
    swap('revenge', 65, [USDC.type, 500], [B, 100]),
    swap('exit', 120, [B, 100], [USDC.type, 300]),
  ];
  const sui = {
    query: async (document: string) => document.includes('balances(')
      ? { checkpoint: { sequenceNumber: 1, timestamp: new Date().toISOString() }, address: null }
      : { transactions: { pageInfo: { hasPreviousPage: false }, nodes } },
    batch: async (items: unknown[]) => items.map((item) => (typeof item === 'string'
      ? { symbol: item === B ? 'B' : 'X', decimals: 6 }
      : { effects: { objectChanges: { pageInfo: { hasNextPage: false }, nodes: [] } } })),
  } as unknown as SuiReader;
  const market = { candles: async () => [], pools: async () => [], priceUsd: async () => ({}) } as unknown as MarketData;
  const quoter: Quoter = { quote: () => Promise.reject(new Error('unused')) };

  const report = await readWallet({ sui, quoter, market, entryTiming }, ME);

  expect(report.diagnoses).toMatchObject([{ kind: 'tilt', digest: 'revenge', symbol: 'B', costUsd: 200 }]);
  expect(report.mistakesUsd).toBe(200);
});
