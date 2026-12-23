import { describe, expect, it } from 'vitest';
import { UpstreamError } from '../../lib/market/retry.ts';
import { readPortfolio } from '../../lib/wallet/portfolio.ts';
import type { MarketData, Quoter } from '../../src/contracts/market.ts';
import type { SuiReader } from '../../src/contracts/sui.ts';
import recorded from '../fixtures/sui/balances.json' with { type: 'json' };

// Балансы и метаданные записаны с mainnet; цены и котировки задаёт тест.
const OWNER = recorded.request.variables.owner;
const nodes = recorded.response.data.address.balances.nodes;
const [SUI, NPCS, BLAST, AST] = nodes.map((n) => n.coinType.repr) as [string, string, string, string];
const USDC = '0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC';

type Node = (typeof nodes)[number];
type Meta = { symbol: string; decimals: number } | null;

function reader(pages: Node[][] = [nodes], meta: Meta[] = Object.values(recorded.metadata.data)): SuiReader {
  return {
    query: async <T>(_: string, variables?: Record<string, unknown>) => {
      const i = Number(variables?.after ?? 0);
      const balances = { pageInfo: { hasNextPage: i + 1 < pages.length, endCursor: String(i + 1) }, nodes: pages[i] };
      return { checkpoint: recorded.response.data.checkpoint, address: { balances } } as T;
    },
    // Как нода: до 3 чтений хранилища на монету, запрос дороже 21 отклоняется (thinice-720).
    batch: async <I, T>(items: I[], _fragment: (item: I) => string, size: number) => {
      if (size * 3 > 21) throw new Error('Exceeded the maximum number (21) of queries');
      return items.map((_, i) => (meta[i] ?? null) as T | null);
    },
    simulate: () => Promise.reject(new Error('not used')),
  };
}

const market = (prices: Record<string, number | null>) =>
  ({
    priceUsd: async () =>
      Object.fromEntries(Object.entries(prices).map(([c, usd]) => [c, usd === null ? null : { usd, volume24hUsd: null }])),
  }) as unknown as MarketData;

/** usd — выручка от продажи всего баланса; null — нет маршрута; Error — сбой API. */
const quoter = (usd: Record<string, number | null | Error>): Quoter => ({
  async quote(from) {
    const out = usd[from];
    if (out instanceof Error) throw out;
    if (out === undefined) throw new Error(`unexpected quote for ${from}`);
    return out === null ? null : ({ amountOut: BigInt(Math.round(out * 1e6)) } as Awaited<ReturnType<Quoter['quote']>>);
  },
});

describe('readPortfolio', () => {
  it('counts both sums on the recorded balances: no route, thin market, unpriced coin', async () => {
    // SUI · $1 ; NPCS · $0.1 ; BLAST · $0.5 ; AST без цены
    const [sui, npcs, blast] = nodes.map((n) => Number(n.totalBalance) / 1e9) as [number, number, number];
    const report = await readPortfolio(
      { sui: reader(), market: market({ [SUI]: 1, [NPCS]: 0.1, [BLAST]: 0.5 }), quoter: quoter({ [SUI]: 6000, [NPCS]: null, [BLAST]: 1000 }) },
      OWNER,
    );
    expect(report.positions.map((p) => [p.symbol, p.handUsd, p.note])).toEqual([
      ['SUI', 6000, null],
      ['BLAST', 1000, 'This wallet is the market'],
      ['NPCS', 0, 'no exit market'],
    ]);
    expect(report.paperUsd).toBeCloseTo(sui + npcs * 0.1 + blast * 0.5, 6);
    expect(report.handUsd).toBe(7000);
    expect(report.unpriced).toEqual([{ coinType: AST, symbol: 'AST', amount: nodes[3]!.totalBalance }]);
    expect(report.stamp).toMatchObject({ at: recorded.response.data.checkpoint.timestamp, checkpoint: recorded.response.data.checkpoint.sequenceNumber });
  });

  it('keeps the report when one quote fails: that coin is left out of both sums', async () => {
    const report = await readPortfolio(
      { sui: reader(), market: market({ [SUI]: 1, [NPCS]: 0.1 }), quoter: quoter({ [SUI]: 6000, [NPCS]: new Error('429') }) },
      OWNER,
    );
    expect(report.positions.map((p) => p.symbol)).toEqual(['SUI']);
    expect(report.paperUsd).toBeCloseTo(Number(nodes[0]!.totalBalance) / 1e9, 6);
    expect(report.unpriced.map((c) => c.symbol)).toContain('NPCS');
  });

  it('fails when every quote fails, even with USDC that needs no quote', async () => {
    const down = new UpstreamError('Cetus Aggregator не ответил');
    const usdc = { coinType: { repr: USDC }, totalBalance: '500000000' };
    for (const [page, meta] of [
      [nodes, Object.values(recorded.metadata.data)],
      [[...nodes, usdc], [...Object.values(recorded.metadata.data), { symbol: 'USDC', decimals: 6 }]],
    ] as [Node[], Meta[]][]) {
      const report = readPortfolio(
        { sui: reader([page], meta), market: market({ [SUI]: 1, [NPCS]: 0.1, [USDC]: 1 }), quoter: quoter({ [SUI]: down, [NPCS]: down }) },
        OWNER,
      );
      await expect(report).rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' });
    }
  });

  it('drops dust worth exactly $1 and names a coin without metadata by its struct', async () => {
    const lp = '0x1::lp::LP<0x2::a::A, 0x3::b::B>';
    const page = [USDC, '0x99::c::DUST', lp].map((repr) => ({ coinType: { repr }, totalBalance: '1000000' }));
    const report = await readPortfolio(
      {
        sui: reader([page], [{ symbol: 'USDC', decimals: 6 }, { symbol: 'DUST', decimals: 6 }, null]),
        market: market({ [USDC]: 2, '0x99::c::DUST': 1 }),
        quoter: quoter({}),
      },
      OWNER,
    );
    expect(report.positions.map((p) => p.symbol)).toEqual(['USDC']);
    expect(report.unpriced.map((c) => c.symbol)).toEqual(['LP']);
  });

  it('reads all pages, drops the 31st position, and takes USDC as is', async () => {
    // USDC и 31 монета по убыванию цены.
    const coins = [USDC, ...Array.from({ length: 31 }, (_, i) => `0x${i + 10}::c::C${i}`)];
    const prices = Object.fromEntries(coins.map((c, i) => [c, i === 0 ? 1 : 100 - i]));
    const pages = [coins.slice(0, 20), coins.slice(20)].map((page) =>
      page.map((repr) => ({ coinType: { repr }, totalBalance: repr === USDC ? '500000000' : '1' })),
    );
    const meta = coins.map((c, i) => ({ symbol: c.split('::')[2]!, decimals: i === 0 ? 6 : 0 }));
    const sells = Object.fromEntries(coins.slice(1).map((c) => [c, prices[c]!]));

    const report = await readPortfolio({ sui: reader(pages, meta), market: market(prices), quoter: quoter(sells) }, OWNER);

    expect(report.positions).toHaveLength(30);
    expect(report.positions[0]).toMatchObject({ symbol: 'USDC', paperUsd: 500, handUsd: 500, note: null });
    expect(report.positions.map((p) => p.symbol)).not.toContain('C29');
    expect(report.unpriced).toEqual([]);
  });
});
