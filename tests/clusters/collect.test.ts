import { readFileSync } from 'node:fs';
import { afterEach, expect, test, vi } from 'vitest';
import type { SuiReader } from '../../src/contracts/sui.ts';
import { collectClusterData } from '../../lib/clusters/collect.ts';
import { linkWallets } from '../../lib/clusters/links.ts';
import { createSuiReader } from '../../lib/sui.ts';
import { ADDRESS_BATCH, EARLY_BUYERS_MAX, EARLY_PAGES_MAX, EARLY_TRANSACTIONS, HUB_CHECKS } from '../../lib/thresholds.ts';

afterEach(() => vi.unstubAllGlobals());

const COIN = '0x0000000000000000000000000000000000000000000000000000000000000abc::meme::MEME';
const SUI = '0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI';

/** Answers only recorded requests: an extra or changed request fails the test. */
function replay(exchanges: Record<string, unknown>) {
  vi.stubGlobal('fetch', async (_: unknown, init?: RequestInit) => {
    const body = exchanges[String(init?.body)];
    if (!body) throw new Error(`no recorded answer: ${String(init?.body).slice(0, 200)}`);
    return new Response(JSON.stringify(body));
  });
  return createSuiReader({ url: 'https://graphql.invalid', pauseMs: 0 });
}

const migrated: { input: typeof input; exchanges: Record<string, unknown> }[] =
  JSON.parse(readFileSync('tests/fixtures/sui/clusters/migrated.json', 'utf8'));

test.each(migrated)('recorded migration from a launchpad: $input.coinType', async (recorded) => {
  const data = await collectClusterData(replay(recorded.exchanges), recorded.input);
  expect(data).toMatchObject({ launchpad: true, buyers: [], transfers: [] });
});

test('recorded SH from TurbosPump: a regular call opened the pool, but the coin is in the launchpad registry, so it is not analysed by its DEX pool', async () => {
  const { input, exchanges } = JSON.parse(readFileSync('tests/fixtures/sui/clusters/turbospump.json', 'utf8'));
  const data = await collectClusterData(replay(exchanges), input);
  expect(data).toMatchObject({ launchpad: true, buyers: [], transfers: [] });
});

test('recorded LOOM: buyers, funding sources, transfers, balances', async () => {
  const { input, exchanges } = JSON.parse(readFileSync('tests/fixtures/sui/clusters/loom.json', 'utf8'));
  const data = await collectClusterData(replay(exchanges), input);

  const buyer = '0x01e1736f26a3b257d2fd189e4577c582661475b6e9357bfc0c760549472e6b50';
  expect(data.launchpad).toBe(false);
  expect(data.buyers).toHaveLength(62);
  expect(data.buyers[0]).toEqual({ address: buyer, checkpoint: 358542760, boughtAt: '2026-12-21T23:45:17.316Z', amount: 71_000_000_000n });
  expect(data.funders.get(buyer)).toBe('0x4f06f4a7f90e206de3fc7e90a2ca112d2292011ac0ee65ad0d4e7e5dcc267ee0');
  // Bought and gave it to another address in the same transaction.
  const heir = '0xfa5e8195cf483d8f7a200bd61a825a3b90ad606c55b68d8dc3ebe3aca15bc496';
  expect(data.transfers).toContainEqual({ from: buyer, to: heir });
  expect(data.balances.get(buyer)).toBe(71_000_000_000n);
  expect(data.balances.has(heir)).toBe(true);
  expect(linkWallets(data, input.creator).filter((g) => g.kind === 'linked').length).toBeGreaterThan(0);
});

test('recorded SUCKER from MovePump: buyers come from the curve, not from the DEX pool', async () => {
  const { input, exchanges } = JSON.parse(readFileSync('tests/fixtures/sui/clusters/movepump.json', 'utf8'));
  const data = await collectClusterData(replay(exchanges), input);

  expect(data.launchpad).toBe(false);
  expect(data.buyers).toHaveLength(17);
  expect(data.buyers[0]).toEqual({
    address: '0xab12adeeebd048f2c0818209e1c90409bf7be8dab5ffa41c9860466865ebf340', checkpoint: 143015410,
    boughtAt: '2025-05-09T04:50:09.612Z', amount: 7_481_108_312_342_570n,
  });
});

type Change = [owner: string, amount: number, coin?: string];
const ledger: Change[][] = [];   // a trade's digest here is its number
/** Like the node: at most 50 balance changes per page, the cursor is the number of the last one. */
const page = (changes: Change[], from = 0) => ({
  pageInfo: { hasNextPage: changes.length > from + 50, endCursor: String(from + 49) },
  nodes: changes.slice(from, from + 50).map(([address, amount, coin = COIN]) => ({ owner: { address }, amount: String(amount), coinType: { repr: coin } })),
});
const tx = (sender: string, changes: Change[], checkpoint = 10) => ({
  digest: String(ledger.push(changes) - 1),
  sender: { address: sender },
  effects: { checkpoint: { sequenceNumber: checkpoint }, balanceChanges: page(changes) },
});
/** Hands out one coin each, up to 40 recipients per transaction, so none are truncated. */
const airdrop = (from: string, to: string[], checkpoint = 10) =>
  Array.from({ length: Math.ceil(to.length / 40) }, (_, i) => to.slice(i * 40, i * 40 + 40))
    .map((part) => tx(from, [[from, -part.length], ...part.map((a): Change => [a, 1])], checkpoint));
const names = (prefix: string, length: number) => Array.from({ length }, (_, i) => `0x${prefix}${i}`);

/**
 * In-memory network: the pool, sent and first incoming transactions of addresses. `asked` holds the batch
 * fragments, `rest` those of them that read the remainder.
 */
function network(o: {
  opening?: { modules: (string | null)[]; cut?: boolean; system?: boolean };
  poolType?: string; pool?: ReturnType<typeof tx>[];
  sent?: Record<string, ReturnType<typeof tx>[]>; received?: Record<string, ReturnType<typeof tx>[]>;
}) {
  const asked: string[] = [];
  const rest = () => asked.filter((text) => text.startsWith('transaction('));
  const sui: Pick<SuiReader, 'query' | 'batch'> = {
    query: async <T>(text: string) => (text.includes('dynamicObjectField') ? { address: { dynamicObjectField: null } } as T : text.includes('commands(') ? { transactions: { nodes: o.pool?.length ? [{ kind: { commands: {
      pageInfo: { hasNextPage: o.opening?.cut ?? false },
      nodes: (o.opening?.modules ?? ['pool_creator_v3']).map((name) => (name === null ? {} : {
        function: { module: { name, package: { address: `0x${(o.opening?.system ? '2' : 'd').padStart(64, '0')}` } } },
      })),
    } } }] : [] } } : {
      object: o.poolType ? { asMoveObject: { contents: { type: { repr: o.poolType } } } } : null,
      transactions: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: structuredClone(o.pool ?? []) },
    }) as T,
    batch: async <I, T>(items: I[], fragment: (item: I) => string) => items.map((item) => {
      const text = fragment(item);
      asked.push(text);
      const [, digest, cursor] = /^transaction\(digest:"(\d+)"\).*,after:"(\d+)"/.exec(text) ?? [];
      if (digest) return { effects: { balanceChanges: page(ledger[Number(digest)]!, Number(cursor) + 1) } } as T;
      const address = /address:"([^"]+)"/.exec(text)![1]!;
      // Like the node: checkpoint filters are exclusive, first takes from the start, last from the end.
      const window = (field: string) => {
        const [, side, n, rest] = new RegExp(`${field}transactions\\((first|last):(\\d+),([^)]*)\\)`).exec(text) ?? [];
        const after = Number(/afterCheckpoint:(\d+)/.exec(rest ?? '')?.[1] ?? -1);
        const before = Number(/beforeCheckpoint:(\d+)/.exec(rest ?? '')?.[1] ?? Infinity);
        const all = (o.sent?.[address] ?? []).filter((t) => {
          const c = t.effects.checkpoint.sequenceNumber;
          return c > after && c < before;
        });
        return side === 'last' ? all.slice(-Number(n)) : all.slice(0, Number(n));
      };
      return structuredClone({
        balance: { totalBalance: '1' },
        ...(text.includes('transactions(') && { transactions: { pageInfo: { hasPreviousPage: false, startCursor: '' }, nodes: text.includes('AFFECTED') ? o.received?.[address] ?? [] : window('(?<!:)') } }),
        ...(text.includes('earlier:') && { earlier: { nodes: window('earlier:') } }),
      }) as T;
    }),
  };
  return { sui, asked, rest };
}

const input = { coinType: COIN, firstPool: '0xp', creator: null };

test.each([
  ['0x1::move_pump::Pool<0xabc::meme::MEME>', true],
  ['0x1::curve::BondingCurve<0xabc::meme::MEME>', true],
  ['0x1::pool::Pool<0xabc::meme::MEME, 0x2::sui::SUI>', false],
  ['0x2::dynamic_field::Field<u64, 0x1::pair::PairMetadata<0x2::sui::SUI, 0xabc::meme::MEME>>', false],
])('a launchpad in place of a pool is recognised by the object type: %s', async (poolType, launchpad) => {
  const { sui } = network({ poolType, pool: [tx('0xa', [['0xa', 5]])] });
  const data = await collectClusterData(sui, input);
  expect(data.launchpad).toBe(launchpad);
  expect(data.buyers).toHaveLength(launchpad ? 0 : 1);
});

test.each([
  [{ modules: ['pool_creator_v3', null, 'utils', 'liquidity_lock'] }, false],
  [{ modules: ['pool_script_v2'] }, false],
  [{ modules: ['coin'], system: true }, false],
  [{ modules: ['blast_presale', 'cetus'] }, true],
  [{ modules: ['curve_mainnet_3'] }, true],
  [{ modules: ['pool_creator', 'bundle'] }, true],
  [{ modules: ['pool_creator'], cut: true }, true],
])('a migration is recognised by the commands of the first pool transaction: %j', async (opening, launchpad) => {
  const { sui } = network({ opening, poolType: '0x1::pool::Pool<0xabc::meme::MEME, 0x2::sui::SUI>', pool: [tx('0xa', [['0xa', 5]])] });
  const data = await collectClusterData(sui, input);
  expect(data.launchpad).toBe(launchpad);
  expect(data.buyers).toHaveLength(launchpad ? 0 : 1);
});

test('rejected buys before trading opened do not use up the early transaction window', async () => {
  const failed = Array.from({ length: 2 * EARLY_TRANSACTIONS }, () => tx('0xbot', [['0xbot', -1, SUI]]));
  // One seller moves the coin: the window ends on it and the buyer after it is no longer early.
  const moved = Array.from({ length: EARLY_TRANSACTIONS - 1 }, () => tx('0xseller', [['0xseller', -1]]));
  const pool = [...failed, tx('0xa', [['0xa', 5]]), ...moved, tx('0xlate', [['0xlate', 5]])];
  const { sui } = network({ pool });
  expect((await collectClusterData(sui, input)).buyers.map((b) => b.address)).toEqual(['0xa']);
});

test('a history of failures only: reading stops at EARLY_PAGES_MAX', async () => {
  let pages = 0;
  const { sui } = network({});
  const query = async (text: string) => {
    if (text.includes('dynamicObjectField')) return { address: { dynamicObjectField: null } };
    if (text.includes('commands(')) return { transactions: { nodes: [] } };
    pages++;
    return { object: null, transactions: { pageInfo: { hasNextPage: true, endCursor: 'c' }, nodes: [tx('0xbot', [['0xbot', -1, SUI]])] } };
  };
  await collectClusterData({ ...sui, query: query as SuiReader['query'] }, input);
  expect(pages).toBe(EARLY_PAGES_MAX);
});

test('an empty pool does not crash', async () => {
  const { sui, asked } = network({});
  const data = await collectClusterData(sui, input);
  expect(data).toMatchObject({ launchpad: false, buyers: [], transfers: [] });
  expect(data.balances.size + data.funders.size + asked.length).toBe(0);
});

test('a transfer is neither a sale nor a fee in the coin; recipients are followed up to two hops', async () => {
  const { sui, asked } = network({
    pool: [tx('0xa', [['0xa', 100]])],
    sent: {
      '0xa': [
        tx('0xa', [['0xa', -10], ['0xsell', 10], ['0xa', 9e9, SUI]]),   // sale
        tx('0xa', [['0xa', 100], ['0xfee', 1], ['0xa', -9e9, SUI]]),    // buy with a fee
        tx('0xa', [['0xa', -50], ['0xb', 50], ['0xa', -1e6, SUI]]),     // transfer
      ],
      '0xb': [tx('0xb', [['0xb', -50], ['0xc', 50]])],
      '0xc': [tx('0xc', [['0xc', -50], ['0xd', 50]])],
    },
  });
  const data = await collectClusterData(sui, input);
  expect(data.transfers).toEqual([{ from: '0xa', to: '0xb' }, { from: '0xb', to: '0xc' }]);
  expect([...data.balances.keys()]).toEqual(['0xa', '0xb', '0xc']);
  expect(asked.some((q) => q.includes('"0xd"'))).toBe(false);
});

test('transfers to addresses not checked for being a hub because of the limit are dropped', async () => {
  // Each one received from two buyers: all are suspicious, and there is one more of them than checks.
  const middle = names('m', HUB_CHECKS + 1);
  const { sui } = network({
    pool: [tx('0xa', [['0xa', 100]]), tx('0xb', [['0xb', 300]], 11)],
    sent: { '0xa': airdrop('0xa', middle, 12), '0xb': airdrop('0xb', middle, 12) },
  });
  const data = await collectClusterData(sui, input);
  expect(data.funderRecipients.size).toBe(HUB_CHECKS);
  expect(data.transfers.filter((t) => t.from === '0xa')).toHaveLength(HUB_CHECKS);
  expect(data.dropped).toEqual({ recipients: middle.length - EARLY_BUYERS_MAX, unchecked: 1, truncated: 0 });
});

test("the creator's distribution is found even if the creator has 20+ older transactions before it", async () => {
  const old = Array.from({ length: 25 }, () => tx('0xc', [['0xc', -1, SUI]], 1));
  const { sui } = network({
    pool: [tx('0xa', [['0xa', 100]])],   // the pool opened at checkpoint 10
    sent: {
      '0xc': [
        ...old,
        tx('0xc', [['0xc', -2], ['0xbefore', 1], ['0xbefore2', 1]], 9),
        tx('0xc', [['0xc', -1], ['0xafter', 1]], 11),
      ],
    },
  });
  const data = await collectClusterData(sui, { ...input, creator: '0xc' });
  const [group] = linkWallets(data, '0xc');
  expect(group).toMatchObject({ kind: 'creator', wallets: ['0xc', '0xbefore', '0xbefore2', '0xafter'] });
});

test('transfers between buyers do not hit the hub check limit', async () => {
  const ring = Array.from({ length: 60 }, (_, i) => `0xb${i}`);
  const { sui } = network({
    pool: ring.map((a) => tx(a, [[a, 100]])),
    sent: Object.fromEntries(ring.map((a, i) => [a, [tx(a, [[a, -1], [ring[(i + 1) % 60]!, 1]])]])),
  });
  const data = await collectClusterData(sui, input);
  expect(data.funderRecipients.size).toBe(0);
  expect(data.transfers).toHaveLength(60);
  expect(linkWallets(data, null).map((g) => g.wallets.length)).toEqual([60]);
});

test('recipients above the per-hop limit are counted as dropped', async () => {
  const { sui } = network({ pool: [tx('0xa', [['0xa', 200]])], sent: { '0xa': airdrop('0xa', names('r', 150)) } });
  const data = await collectClusterData(sui, input);
  expect(data.transfers).toHaveLength(150);
  expect(data.balances.size).toBe(151);   // addresses whose transfers are not searched have a balance too
  expect(data.dropped).toEqual({ recipients: 50, unchecked: 0, truncated: 0 });
});

test.each([
  [60, { buyers: ['0xa', '0xbundler'], transfers: 60, truncated: 0 }],
  [250, { buyers: ['0xa'], transfers: 199, truncated: 2 }],   // longer than four pages
])('a distribution and a buy for %d other wallets: read to the end, or counted when longer than the limit', async (length, expected) => {
  const many = names('r', length).map((a): Change => [a, 1]);
  const { sui } = network({
    pool: [tx('0xa', [['0xa', 200]]), tx('0xbundler', [...many, ['0xbundler', 1]])],
    sent: { '0xa': [tx('0xa', [['0xa', -length], ...many])] },
  });
  const data = await collectClusterData(sui, input);
  expect({ buyers: data.buyers.map((b) => b.address), transfers: data.transfers.length, truncated: data.dropped.truncated }).toEqual(expected);
});

test('a pool trade where its own sale is already visible or the sender is already a buyer is neither read further nor counted', async () => {
  const many = names('r', 60).map((a): Change => [a, 1]);
  const { sui, rest } = network({ pool: [tx('0xa', [['0xa', -60], ...many]), tx('0xb', [['0xb', 5], ...many])] });
  const data = await collectClusterData(sui, input);
  expect(data.buyers.map((b) => b.address)).toEqual(['0xb']);
  expect(data.dropped.truncated).toBe(0);
  expect(rest()).toEqual([]);
});

/** The first SUI of buyer 0xa came last in a distribution of `length` balance changes. */
const fundedLast = (length: number) => network({
  pool: [tx('0xa', [['0xa', 100]])],
  received: { '0xa': [tx('0xf', [...names('r', length - 1).map((a): Change => [a, 1e9, SUI]), ['0xa', 1e9, SUI]], 1), tx('0xother', [['0xa', 1e9, SUI]], 2)] },
});

test.each([
  [50, 0, '0xf'], [51, 1, '0xf'], [99, 1, '0xf'], [200, 3, '0xf'], [201, 3, undefined],
])('the first SUI came in a trade with %d balance changes: %d more pages read, source %s', async (length, pages, funder) => {
  const { sui, rest } = fundedLast(length);
  const data = await collectClusterData(sui, input);
  expect(rest()).toHaveLength(pages);
  expect(data.funders.get('0xa')).toBe(funder);
  expect(data.dropped.truncated).toBe(funder ? 0 : 1);
});

test('node failure while reading the remainder: the trade stays truncated, the rest is collected; an unrelated error is not hidden', async () => {
  const failing = (error: Error) => {
    const { sui } = fundedLast(51);
    return collectClusterData({
      ...sui, batch: (items, fragment, size) => (fragment(items[0]!).startsWith('transaction(') ? Promise.reject(error) : sui.batch(items, fragment, size)),
    }, input);
  };
  const data = await failing(Object.assign(new Error('down'), { code: 'UPSTREAM_UNAVAILABLE' }));
  expect(data.buyers.map((b) => b.address)).toEqual(['0xa']);
  expect(data.balances.get('0xa')).toBe(1n);
  expect(data.funders.size).toBe(0);
  expect(data.dropped.truncated).toBe(1);
  await expect(failing(new TypeError('bug'))).rejects.toThrow('bug');
});

test('one collection reads the remainder of at most ADDRESS_BATCH trades, the others are counted', async () => {
  const buyers = names('b', ADDRESS_BATCH + 2);
  const many = names('r', 60).map((a): Change => [a, 1, SUI]);
  const { sui, rest } = network({
    pool: buyers.map((a, i) => tx(a, [[a, 1000 * 2 ** i]], 10 + i)),
    received: Object.fromEntries(buyers.map((a, i) => [a, [tx(`0xf${i}`, [...many, [a, 1e9, SUI]], 1)]])),
  });
  const data = await collectClusterData(sui, input);
  expect(rest()).toHaveLength(ADDRESS_BATCH);
  expect(data.funders.size).toBe(ADDRESS_BATCH);
  expect(data.dropped.truncated).toBe(2);
});

/** A trade with 61 changes or more: `hidden` is on the second page. */
const long = (sender: string, hidden: Change[] = [], coin = COIN) =>
  tx(sender, [...names('r', 60).map((a): Change => [a, 1, coin]), ...hidden]);
const ten = (make: (i: number) => ReturnType<typeof tx>) => Array.from({ length: ADDRESS_BATCH }, (_, i) => make(i));
const sold = (length: number) => Array.from({ length }, () => tx('0xseller', [['0xseller', -1]]));
const purchase = tx('0xa', [['0xa', 100]]);

test.each([
  ['the sender bought earlier on this page', [purchase, ...ten(() => long('0xa'))], 0, 1],
  ['the buy itself is past the cut, followed by more trades of the same sender', [long('0xa', [['0xa', 100]]), ...ten(() => long('0xa'))], 1, 1],
  ['the early trade window has ended', [purchase, ...sold(EARLY_TRANSACTIONS - 1), ...ten((i) => long(`0xl${i}`))], 0, 1],
  ['buyers are already at the limit', [purchase, ...names('b', EARLY_BUYERS_MAX - 1).map((a) => tx(a, [[a, 5]])), ...ten((i) => long(`0xl${i}`))], 0, EARLY_BUYERS_MAX],
  // These do change the answer, so they are read.
  ['the first long one has no buy, the second one has it', [long('0xa'), long('0xa', [['0xa', 100]])], 2, 1],
  ['the one read to the end did not move the coin, so the window has not ended', [purchase, ...sold(EARLY_TRANSACTIONS - 2), long('0xbot', [], SUI), long('0xlate', [['0xlate', 5]])], 2, 2],
])('the read limit is left for the funding source: %s', async (_, pool, reads, buyers) => {
  const { sui, rest } = network({
    pool, received: { '0xa': [tx('0xf', [...names('r', 50).map((a): Change => [a, 1e9, SUI]), ['0xa', 1e9, SUI]], 1)] },
  });
  const data = await collectClusterData(sui, input);
  expect(rest()).toHaveLength(reads + 1);   // one more is the funding of 0xa: the source is in change 51
  expect(data.buyers).toHaveLength(buyers);
  expect(data.funders).toEqual(new Map([['0xa', '0xf']]));
  expect(data.dropped.truncated).toBe(0);
});

test('a long sale with visible proceeds is neither read further nor counted; the transfer next to it is read', async () => {
  const many = names('r', 250).map((a): Change => [a, 1]);
  const sale = (...revenue: Change[]) => tx('0xa', [['0xa', -250], ...revenue, ...many], 11);
  const { sui, rest } = network({
    pool: [purchase],
    sent: { '0xa': [
      sale(['0xa', 5e9, SUI]), sale(['0xa', 7, '0x5::usdc::USDC']),
      tx('0xa', [['0xa', -60], ['0xa', 1e6, SUI], ...names('h', 60).map((a): Change => [a, 1])], 12),   // SUI is a gas refund
    ] },
  });
  const data = await collectClusterData(sui, input);
  expect(rest()).toHaveLength(1);
  expect(data.transfers.map((t) => t.to)).toEqual(names('h', 60));
  expect(data.dropped.truncated).toBe(0);
});

test('the proceeds were found while reading the remainder and the trade is longer than the limit: it is a sale and is not counted', async () => {
  const many = names('r', 250).map((a): Change => [a, 1]);
  const { sui, rest } = network({
    pool: [purchase], sent: { '0xa': [tx('0xa', [['0xa', -250], ...many.slice(0, 60), ['0xa', 5e9, SUI], ...many.slice(60)], 11)] },
  });
  const data = await collectClusterData(sui, input);
  expect(rest()).toHaveLength(3);
  expect(data.transfers).toEqual([]);
  expect(data.dropped.truncated).toBe(0);
});

test.each(['0xc', '0xs0'])('funding source %s is the creator or a buyer: the link exists with 50 and with 51 recipients of the coin', async (funder) => {
  const snipers = names('s', 10);
  const linked = async (recipients: number) => {
    const { sui } = network({
      pool: snipers.map((a, i) => tx(a, [[a, 100 * 2 ** i]], 10 + i)),
      received: Object.fromEntries(snipers.map((a) => [a, [tx(funder, [[a, 1e9, SUI]], 1)]])),
      sent: { [funder]: airdrop(funder, names('r', recipients), 20) },
    });
    const data = await collectClusterData(sui, { ...input, creator: '0xc' });
    expect(data.dropped).toEqual({ recipients: 0, unchecked: 0, truncated: 0 });
    const group = linkWallets(data, '0xc').find((g) => g.kind === 'linked');
    return snipers.filter((a) => group?.wallets.includes(a)).length;
  };
  expect([await linked(50), await linked(51)]).toEqual([10, 10]);
});

test('an unrelated source with a truncated distribution: a hub is not ruled out, so there is no link', async () => {
  const two = ['0xa', '0xb'];
  const { sui } = network({
    pool: two.map((a, i) => tx(a, [[a, 100 * (i + 1)]], 10 + i)),
    received: Object.fromEntries(two.map((a) => [a, [tx('0xf', [[a, 1e9, SUI]], 1)]])),
    sent: { '0xf': [tx('0xf', [['0xf', -60, SUI], ...names('r', 60).map((a): Change => [a, 1, SUI])], 1)] },
  });
  const data = await collectClusterData(sui, input);
  expect(data.funderRecipients.has('0xf')).toBe(false);
  expect(data.dropped.unchecked).toBe(1);
});

test('a hub is seen even when some of its recipients are not checked', async () => {
  const many = names('r', HUB_CHECKS + 20);   // received from the hub and from a buyer: all are suspicious
  const { sui } = network({
    pool: [tx('0xa', [['0xa', 100]], 10), tx('0xb', [['0xb', 300]], 11)],
    sent: {
      '0xa': [tx('0xa', [['0xa', -50], ['0xhub', 50]], 12)],
      '0xb': airdrop('0xb', many, 12),
      '0xhub': airdrop('0xhub', many, 13),
    },
  });
  const data = await collectClusterData(sui, input);
  expect(data.dropped.unchecked).toBe(20);
  const groups = linkWallets(data, null);
  expect(groups.map((g) => g.wallets.length)).toEqual([HUB_CHECKS + 1]);
  expect(groups[0]!.wallets).toContain('0xb');
});

test('a too long funding of 80 wallets: the unseen ones have no source and are counted, they are not attributed to another address', async () => {
  const snipers = names('s', 80);
  const others = names('r', 150).map((a): Change => [a, 1e9, SUI]);   // with these only 49 of 80 are visible
  const funding = tx('0xc', [['0xc', -230e9, SUI], ...others, ...snipers.map((s): Change => [s, 1e9, SUI])], 1);
  const { sui, rest } = network({
    pool: snipers.map((a, i) => tx(a, [[a, 1000 * (i + 1)]], 10 + i)),
    received: Object.fromEntries(snipers.map((a) => [a, [
      funding,
      tx('0xother', [[a, 1e9, SUI]], 2),
    ]])),
  });
  const data = await collectClusterData(sui, { ...input, creator: '0xc' });
  expect(data.funders.size).toBe(49);
  expect(new Set(data.funders.values())).toEqual(new Set(['0xc']));
  expect(data.dropped).toEqual({ recipients: 0, unchecked: 0, truncated: 31 });
  expect(rest()).toHaveLength(3);   // one trade for all of them: its pages are read once
});

test("the source is visible before a truncated transaction, or only the buyer's own debit is cut off: the source is known", async () => {
  const many = names('r', 60).map((a): Change => [a, 1, SUI]);
  const { sui, rest } = network({
    pool: [tx('0xa', [['0xa', 100]])],
    received: { '0xa': [tx('0xa', many, 1), tx('0xf', [['0xa', 1e9, SUI]], 2), tx('0xg', many, 3)] },
  });
  const data = await collectClusterData(sui, input);
  expect(data.funders).toEqual(new Map([['0xa', '0xf']]));
  expect(data.dropped.truncated).toBe(0);
  expect(rest()).toEqual([]);
});

const address = (i: number) => `0x${String(i).padStart(64, '0')}`;
const named = (length: number) => `${COIN.split('::')[0]}::${'m'.repeat(length)}::${'M'.repeat(length)}`;
/**
 * A node with a pool where addresses 1…buyers bought: it rejects a request body longer than 5000 bytes. The
 * balance of an address is its number.
 */
function strictNode(coin: string, buyers: number) {
  const fetch = vi.fn(async (_: unknown, init?: RequestInit) => {
    const body = String(init?.body);
    const reply = (json: unknown) => new Response(JSON.stringify(json));
    if (Buffer.byteLength(body) > 5000) return reply({ errors: [{ message: 'Query payload too large' }] });
    const { query } = JSON.parse(body) as { query: string };
    if (query.includes('dynamicObjectField')) return reply({ data: { address: { dynamicObjectField: null } } });
    if (query.includes('commands(')) return reply({ data: { transactions: { nodes: [] } } });
    if (query.includes('$after')) {
      // Checkpoint number as on mainnet: it counts towards the request length too.
      const nodes = Array.from({ length: buyers }, (_, i) => tx(address(i + 1), [[address(i + 1), 100, coin]], 358_542_760));
      return reply({ data: { object: null, transactions: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } } });
    }
    const found = [...query.matchAll(/(q\d+): address\(address:"(0x\d+)"\)/g)].map(([, alias, a]) =>
      [alias, { balance: { totalBalance: String(Number(a!.slice(2))) }, transactions: { nodes: [] } }]);
    return reply({ data: Object.fromEntries(found) });
  });
  vi.stubGlobal('fetch', fetch);
  return { fetch, sui: createSuiReader({ url: 'https://graphql.invalid', pauseMs: 0 }) };
}

test('a long coin name and the creator in a full batch: the node accepts the requests, all 10 balances are present', async () => {
  const coin = named(29);
  const { sui } = strictNode(coin, 9);
  const data = await collectClusterData(sui, { coinType: coin, firstPool: '0xp', creator: address(10) });
  expect(data.balances).toEqual(new Map(Array.from({ length: 10 }, (_, i) => [address(i + 1), BigInt(i + 1)])));
});

test.each([[null, 10], [address(31), 11]])('module and coin names of 28 characters, creator %s: batches of 10 addresses are not split, %d requests', async (creator, requests) => {
  const coin = named(28);   // a batch held this much before long trades were read to the end
  const { sui, fetch } = strictNode(coin, 30);
  const data = await collectClusterData(sui, { coinType: coin, firstPool: '0xp', creator });
  expect(data.balances.size).toBe(creator ? 31 : 30);
  // Launchpads 2, pool 2, funding sources 3, balances with transfers 3, plus the creator's batch.
  expect(fetch).toHaveBeenCalledTimes(requests);
});
