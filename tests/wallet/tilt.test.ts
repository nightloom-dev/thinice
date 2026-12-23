import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { entryTiming } from '../../lib/liquidity.ts';
import { readTrade, readWallet } from '../../lib/wallet.ts';
import { USDC } from '../../src/contracts/network.ts';
import type { MarketData, Quoter } from '../../src/contracts/market.ts';
import type { SuiReader } from '../../src/contracts/sui.ts';
import { SUI } from '../../lib/wallet/history.ts';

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
    sender: { address: ME },
    effects: {
      checkpoint: { sequenceNumber: minute },
      status: 'SUCCESS',
      timestamp: new Date(START + minute * 60_000).toISOString(),
      balanceChanges: { pageInfo: { hasNextPage: false }, nodes: [change(spent[0], -spent[1]), change(received[0], received[1])] },
    },
  };
}

/** История `nodes` без пулов Cetus и без свечей. */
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

test('readWallet: убыточная продажа, покупка в окне и продажа в минус — тильт на сумму убытка', async () => {
  const report = await readWallet(deps(STORY), ME);

  expect(report.diagnoses).toMatchObject([{ kind: 'tilt', digest: 'revenge', symbol: 'B', costUsd: 200 }]);
  expect(report.mistakesUsd).toBe(200);
});

test('readTrade: тильт прошлой покупки той же истории в отчёт сделки не попадает', async () => {
  const nodes = [
    swap('in', 0, [USDC.type, 500], [B, 100]),
    swap('out', 60, [B, 100], [USDC.type, 400]),
    swap('revenge', 65, [USDC.type, 500], [B, 100]),
    swap('exit', 120, [B, 100], [USDC.type, 300]),
    swap('again', 125, [USDC.type, 500], [B, 100]),
  ];

  const report = (await readTrade(deps(nodes), 'again'))!;

  // Цену тильта не проверяем: история кончается этой сделкой, продаж после неё нет.
  expect(report.diagnoses).toMatchObject([{ kind: 'tilt', digest: 'again' }]);
});

test('readTrade: история кончается сделкой — тильт есть, убыток не посчитан, а не $0', async () => {
  const report = (await readTrade(deps(STORY.slice(0, 3)), 'revenge'))!;

  expect(report.diagnoses).toMatchObject([{ kind: 'tilt', digest: 'revenge', costUsd: null }]);
  // Сделка не в пуле Cetus и пулов источник не знает.
  expect(report.unchecked).toEqual(['thin_ice', 'fomo', 'overpaid_pool']);
});

test('readTrade: продажа без покупки в истории перед покупкой — тильт не проверен', async () => {
  const report = (await readTrade(deps([STORY[1]!, STORY[2]!]), 'revenge'))!;

  expect(report.diagnoses).toEqual([]);
  expect(report.unchecked).toContain('tilt');
});

test('readTrade: продажа купленного в этой истории без убытка — тильт проверен', async () => {
  const nodes = [STORY[0]!, swap('out', 60, [A, 100], [USDC.type, 600]), STORY[2]!];

  expect((await readTrade(deps(nodes), 'revenge'))!.unchecked).not.toContain('tilt');
});

test('readTrade: у продажи тильта не бывает — в «не проверено» его нет, даже когда покупка до неё без цены', async () => {
  const story = [swap('in', 0, [SUI, 1000], [A, 100]), STORY[1]!]; // курса SUI источник не знает

  expect((await readTrade(deps(story), 'out'))!).toMatchObject({ diagnoses: [], unchecked: ['overpaid_pool'] });
});
