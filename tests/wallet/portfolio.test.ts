import { describe, expect, it, vi } from 'vitest';
import { UpstreamError } from '../../lib/market/retry.ts';
import { readPortfolio } from '../../lib/wallet/portfolio.ts';
import type { MarketData, Quoter } from '../../src/contracts/market.ts';
import type { SuiReader } from '../../src/contracts/sui.ts';
import type { WalletPart } from '../../src/contracts/wallet.ts';
import recorded from '../fixtures/sui/balances.json' with { type: 'json' };

// Balances and metadata are recorded from mainnet; the test sets prices and quotes.
const OWNER = recorded.request.variables.owner;
const nodes = recorded.response.data.address.balances.nodes;
const [SUI, NPCS, BLAST, AST] = nodes.map((n) => n.coinType.repr) as [string, string, string, string];
const USDC = '0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC';

type Node = (typeof nodes)[number];
type Meta = { symbol: string; decimals: number } | null;

/** supply is the supply by coin type; Error means the node did not respond. */
function reader(
  pages: Node[][] = [nodes],
  meta: Meta[] = Object.values(recorded.metadata.data),
  supply: Record<string, string | null> | Error = {},
): SuiReader {
  return {
    query: async <T>(_: string, variables?: Record<string, unknown>) => {
      const i = Number(variables?.after ?? 0);
      const balances = { pageInfo: { hasNextPage: i + 1 < pages.length, endCursor: String(i + 1) }, nodes: pages[i] };
      return { checkpoint: recorded.response.data.checkpoint, address: { balances } } as T;
    },
    // Like the node: up to 3 storage reads per coin, a request that costs more than 21 is rejected.
    batch: async <I, T>(items: I[], fragment: (item: I) => string, size: number) => {
      // supply takes 2 reads per coin.
      if (items.length && fragment(items[0]!).endsWith('{ supply }')) {
        if (size * 2 > 21) throw new Error('Exceeded the maximum number (21) of queries');
        if (supply instanceof Error) throw supply;
        return items.map((item) => ({ supply: supply[/"(.+)"/.exec(fragment(item))![1]!] ?? null }) as T);
      }
      if (size * 3 > 21) throw new Error('Exceeded the maximum number (21) of queries');
      return items.map((_, i) => (meta[i] ?? null) as T | null);
    },
    simulate: () => Promise.reject(new Error('not used')),
  };
}

const market = (prices: Record<string, number | null>, volumes: Record<string, number> = {}) =>
  ({
    priceUsd: async () =>
      Object.fromEntries(Object.entries(prices).map(([c, usd]) => [c, usd === null ? null : { usd, volume24hUsd: volumes[c] ?? null }])),
  }) as unknown as MarketData;

/** usd is the proceeds from selling the whole balance; null means no route; Error is an API failure. */
const quoter = (usd: Record<string, number | null | Error>): Quoter => ({
  async quote(from) {
    const out = usd[from];
    if (out instanceof Error) throw out;
    if (out === undefined) throw new Error(`unexpected quote for ${from}`);
    return out === null ? null : ({ amountOut: BigInt(Math.round(out * 1e6)) } as Awaited<ReturnType<Quoter['quote']>>);
  },
});

describe('readPortfolio', () => {
  it('tells all coins on paper first and then every quote as it comes; a failed one is only missing in the end', async () => {
    const said: WalletPart[] = [];
    const answers: Record<string, (usd: number | Error) => void> = {};
    const turn = () => new Promise(setImmediate);
    const slow: Quoter = {
      quote: (from) => new Promise((resolve, reject) => {
        answers[from] = (usd) => (usd instanceof Error ? reject(usd) : resolve({ amountOut: BigInt(usd * 1e6) } as Awaited<ReturnType<Quoter['quote']>>));
      }),
    };
    const report = readPortfolio(
      { sui: reader(undefined, undefined, { [SUI]: `${nodes[0]!.totalBalance}00` }), market: market({ [SUI]: 1, [NPCS]: 0.1, [BLAST]: 0.5 }, { [SUI]: 7 }), quoter: slow },
      OWNER, (part) => said.push(structuredClone(part)),
    );
    await turn();
    const [first] = said as [Extract<WalletPart, { coins: unknown }>];
    expect(said).toHaveLength(1);
    expect(first.coins.map(({ symbol, supplyPct, volume24hUsd }) => [symbol, supplyPct, volume24hUsd])).toEqual([['SUI', 1, 7], ['BLAST', null, null], ['NPCS', null, null]]);
    expect(first.coins[0]).not.toHaveProperty('handUsd');
    expect(first.unpriced.map(({ symbol }) => symbol)).toEqual(['AST']);

    answers[BLAST]!(1000);
    await turn();
    answers[NPCS]!(new UpstreamError('Cetus did not respond'));
    await turn();
    answers[SUI]!(6000);
    const { positions, unpriced } = await report;
    expect(said.slice(1)).toEqual([{ position: positions[1] }, { position: positions[0] }]);
    expect(positions.map(({ symbol, handUsd }) => [symbol, handUsd])).toEqual([['SUI', 6000], ['BLAST', 1000]]);
    expect(unpriced.map(({ symbol }) => symbol)).toEqual(['AST', 'NPCS']);
  });

  it('counts both sums on the recorded balances: no route, thin market, unpriced coin', async () => {
    // SUI · $1 ; NPCS · $0.1 ; BLAST · $0.5 ; AST has no price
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

  it('fills supply share and daily volume, null when unknown, with one price request', async () => {
    const [sui, npcs] = nodes.map((n) => BigInt(n.totalBalance)) as [bigint, bigint];
    const source = market({ [SUI]: 1, [NPCS]: 1 }, { [SUI]: 5_000_000 });
    const priceUsd = vi.spyOn(source, 'priceUsd');
    const read = (supply: Record<string, string> | Error) =>
      readPortfolio({ sui: reader(undefined, undefined, supply), market: source, quoter: quoter({ [SUI]: 1, [NPCS]: 1 }) }, OWNER);
    const fields = async (supply: Record<string, string> | Error) =>
      Object.fromEntries((await read(supply)).positions.map((p) => [p.symbol, [p.supplyPct, p.volume24hUsd]]));

    // SUI is a quarter of a percent of supply; NPCS has neither supply nor turnover.
    expect(await fields({ [SUI]: String(sui * 400n) })).toEqual({ SUI: [0.25, 5_000_000], NPCS: [null, null] });
    expect(await fields({ [NPCS]: String(npcs * 2n) })).toEqual({ SUI: [null, 5_000_000], NPCS: [50, null] });
    expect(await fields(new Error('429'))).toEqual({ SUI: [null, 5_000_000], NPCS: [null, null] });
    expect(priceUsd).toHaveBeenCalledTimes(3); // one per report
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
    const down = new UpstreamError('Cetus Aggregator did not respond');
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
    // USDC and 31 coins in descending order of price.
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
