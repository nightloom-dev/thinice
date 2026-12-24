import { readFileSync } from 'node:fs';
import { afterEach, expect, test, vi } from 'vitest';
import type { SuiReader } from '../../src/contracts/sui.ts';
import { findClusters } from '../../lib/clusters.ts';
import { createSuiReader } from '../../lib/sui.ts';
import { EARLY_BUYERS_MAX, HUB_CHECKS } from '../../lib/thresholds.ts';

afterEach(() => vi.unstubAllGlobals());

const read = (name: string) => JSON.parse(readFileSync(`tests/fixtures/sui/clusters/${name}.json`, 'utf8'));

test('записанный LOOM: отчёт целиком', async () => {
  const { input, exchanges } = read('loom');
  const report = read('loom-report');
  const recorded = { ...exchanges, ...report.exchanges };
  const fetch = vi.fn(async (_: unknown, init?: RequestInit) => {
    const body = recorded[String(init?.body)];
    if (!body) throw new Error(`no recorded answer: ${String(init?.body).slice(0, 200)}`);
    return new Response(JSON.stringify(body));
  });
  vi.stubGlobal('fetch', fetch);
  const sui = createSuiReader({ url: 'https://graphql.invalid', pauseMs: 0 });
  const { check, clusters, largestHolder, analysedWallets, stamp } =
    await findClusters(sui, { ...input, supply: BigInt(report.supply) });

  expect(check).toEqual({
    id: 'clusters', status: 'ok', title: 'Linked wallets', source: 'Sui GraphQL',
    detail: "0.11% of the supply is held by linked wallets. Checked 62 early buyers; transfers are searched in each wallet's first 20 transactions.",
  });
  expect(clusters).toHaveLength(32);
  expect(clusters[0]).toMatchObject({
    id: 'linked-1', kind: 'linked', tokens: '1119066142916600', supplyPct: 0.1119, netChange24h: '1119066142916600', valueUsd: null,
  });
  expect(clusters[0]!.wallets).toHaveLength(5);
  expect(clusters[0]!.members).toEqual([
    { address: '0x954ee476e3a109b825f990360603108dccaeb204d239cdc304d5418da7e7431f', tokens: '30000000000', boughtAt: '2026-12-22T00:26:09.759Z' },
    { address: '0xe1f6e89f8935a81b74ad57cd24decbe005669603dbe64deb7f44614283e48844', tokens: '60000000000', boughtAt: '2026-12-22T01:07:41.460Z' },
    { address: '0xe24e218d96d316b57c28cc74d9998d2d3a41ffb8ce6331f14582a263828fc53f', tokens: '1118870142916600', boughtAt: null },
    { address: '0xe4ef5a76e502dfe746d720d1081f7fa7bc3f101f3e0f0a92ecd8818142f087e7', tokens: '94000000000', boughtAt: null },
    { address: '0x461f23a27b0cdfc4ba7c3088eb95ed77b5ac5fb0b6abda3577f59ba4e59ab722', tokens: '12000000000', boughtAt: null },
  ]);
  for (const { wallets, tokens, members } of clusters) {
    expect(members!.map((m) => m.address).sort()).toEqual([...wallets].sort());
    expect(String(members!.reduce((sum, m) => sum + BigInt(m.tokens), 0n))).toBe(tokens);
    const times = members!.flatMap((m) => m.boughtAt ?? []);
    expect(times).toEqual([...times].sort());
  }
  expect(fetch).toHaveBeenCalledTimes(52);   // столько же, сколько до Cluster.members: время покупки — без новых запросов
  expect(clusters.map((c) => c.supplyPct)).toEqual(clusters.map((c) => c.supplyPct).sort((a, b) => b - a));
  expect(largestHolder).toEqual({
    address: '0xe24e218d96d316b57c28cc74d9998d2d3a41ffb8ce6331f14582a263828fc53f', tokens: '1118870142916600', supplyPct: 0.1118,
  });
  expect(analysedWallets).toBe(141);
  expect(stamp).toEqual({ source: 'Sui GraphQL', at: '2026-12-22T14:27:44.082Z', checkpoint: 358762670 });
});

const COIN = '0x0000000000000000000000000000000000000000000000000000000000000abc::meme::MEME';
const SUI = '0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI';
const NOW = '2026-12-22T12:00:00.000Z';
const names = (prefix: string, length: number) => Array.from({ length }, (_, i) => `0x${prefix}${i}`);

type Change = [owner: string, amount: number];
const tx = (sender: string, changes: Change[], o: { at?: string; cut?: boolean; coin?: string } = {}) => ({
  digest: `${sender} ${changes.length}`,
  sender: { address: sender },
  effects: {
    checkpoint: { sequenceNumber: 10 }, timestamp: o.at ?? NOW,
    balanceChanges: {
      pageInfo: { hasNextPage: o.cut ?? false, endCursor: 'c' },
      nodes: changes.map(([address, amount]) => ({ owner: { address }, amount: String(amount), coinType: { repr: o.coin ?? COIN } })),
    },
  },
});

/** Сеть из памяти. Выпуск 10 000: 100 монет — 1%. */
function network(o: {
  poolType?: string;
  buyers: string[];   // в порядке сделок пула
  boughtAt?: Record<string, string>;
  balances?: Record<string, number>;
  sent?: Record<string, ReturnType<typeof tx>[]>;
  history?: Record<string, ReturnType<typeof tx>[]>;
  objects?: string[];
  received?: Record<string, ReturnType<typeof tx>[]>;   // первые входящие
  rest?: ReturnType<typeof tx>;   // остаток обрезанных сделок; нет — нода его не отдала
}): Pick<SuiReader, 'query' | 'batch'> {
  return {
    // Команды первой транзакции пула не нужны: пустой ответ — пул открыт не лаунчпадом.
    query: async <T>(document: string) => (document.includes('dynamicObjectField') ? { address: { dynamicObjectField: null } } as T : document.includes('commands(') ? { transactions: { nodes: [] } } as T : document.startsWith('{ checkpoint')
      ? { checkpoint: { sequenceNumber: document.includes('sequenceNumber:') ? 0 : 1_000_000, timestamp: document.includes('sequenceNumber:') ? '2026-12-19T12:00:00.000Z' : NOW } }
      : {
        object: o.poolType ? { asMoveObject: { contents: { type: { repr: o.poolType } } } } : null,
        // Разные чекпоинт и размер: слабых связей нет.
        transactions: { pageInfo: { hasNextPage: false }, nodes: o.buyers.map((a, i) => tx(a, [[a, 2 ** i]], { at: o.boughtAt?.[a] ?? NOW })) },
      }) as T,
    batch: async <I, T>(items: I[], fragment: (item: I) => string) => items.map((item) => {
      const text = fragment(item);
      if (text.startsWith('transaction(')) return structuredClone(o.rest ?? null) as T | null;
      const address = /address:"([^"]+)"/.exec(text)![1]!;
      const nodes = text.includes('afterCheckpoint') && text.includes('AFFECTED') ? o.history?.[address] ?? []
        : text.includes('AFFECTED') ? o.received?.[address] ?? [] : o.sent?.[address] ?? [];
      return {
        balance: { totalBalance: String(o.balances?.[address] ?? 0) },
        asObject: o.objects?.includes(address) ? { address } : null,
        transactions: { pageInfo: { hasPreviousPage: false, startCursor: '' }, nodes: structuredClone(nodes) },
      } as T;
    }),
  };
}

const input = { coinType: COIN, firstPool: '0xp', supply: 10_000n, creator: null };
/** Покупатель 0xa переслал монеты 0xb и 0xc — группа linked из трёх. */
const trio = { buyers: ['0xa'], sent: { '0xa': [tx('0xa', [['0xa', -2], ['0xb', 1], ['0xc', 1]])] } };

test('доля — по текущему балансу вместе с наследниками, изменение — только за сутки', async () => {
  const report = await findClusters(network({
    ...trio,
    balances: { '0xa': 100, '0xb': 200, '0xc': 300 },
    history: {
      '0xa': [tx('x', [['0xa', -900]], { at: '2026-12-21T11:00:00.000Z' }), tx('x', [['0xa', -50], ['0xb', 50]])],
      '0xb': [tx('x', [['0xa', -50], ['0xb', 50]])],
      '0xc': [tx('x', [['0xc', -70]])],
    },
  }), input);
  expect(report.clusters).toMatchObject([{ kind: 'linked', tokens: '600', supplyPct: 6, netChange24h: '-70' }]);
  expect(report.check.status).toBe('warn');
  expect(report.largestHolder).toEqual({ address: '0xc', tokens: '300', supplyPct: 3 });
});

test('участники группы: по времени покупки, за ними получатели пересылок по остатку; группа creator тоже', async () => {
  const [first, second, third] = ['2026-12-20T09:00:00.000Z', '2026-12-20T10:00:00.000Z', '2026-12-20T11:00:00.000Z'];
  const { clusters } = await findClusters(network({
    buyers: ['0xa', '0xfriend', '0xb', '0xc', '0xboss'],
    boughtAt: { '0xa': first, '0xfriend': first, '0xb': second, '0xc': third, '0xboss': third },
    sent: {
      '0xa': [tx('0xa', [['0xa', -3], ['0xc', 1], ['0xpoor', 1], ['0xrich', 1]])],
      '0xc': [tx('0xc', [['0xc', -1], ['0xb', 1]])],
      '0xboss': [tx('0xboss', [['0xboss', -2], ['0xheir', 1], ['0xfriend', 1]])],
    },
    balances: { '0xa': 1, '0xc': 30, '0xpoor': 5, '0xrich': 70, '0xboss': 900, '0xheir': 40 },
  }), { ...input, creator: '0xboss' });
  expect(clusters).toMatchObject([
    { kind: 'creator', wallets: ['0xboss', '0xheir', '0xfriend'], tokens: '940' },
    { kind: 'linked', wallets: ['0xa', '0xc', '0xpoor', '0xrich', '0xb'], tokens: '106' },
  ]);
  expect(clusters.map((c) => c.members)).toEqual([
    [
      { address: '0xfriend', tokens: '0', boughtAt: first },
      { address: '0xboss', tokens: '900', boughtAt: third },
      { address: '0xheir', tokens: '40', boughtAt: null },
    ],
    [
      { address: '0xa', tokens: '1', boughtAt: first },
      { address: '0xb', tokens: '0', boughtAt: second },
      { address: '0xc', tokens: '30', boughtAt: third },
      { address: '0xrich', tokens: '70', boughtAt: null },
      { address: '0xpoor', tokens: '5', boughtAt: null },
    ],
  ]);
});

test.each([[500, 'warn'], [499, 'ok']])('граница доли групп: %d из 10 000 — %s', async (balance, status) => {
  const { check } = await findClusters(network({ ...trio, balances: { '0xc': balance } }), input);
  expect(check.status).toBe(status);
  expect(check.detail).toContain("Checked 1 early buyer; transfers are searched in each wallet's first 20 transactions");
});

test('обрезанная транзакция: ниже порога — unknown, выше — warn', async () => {
  const cut = { '0xa': [tx('0xa', [['0xa', -2], ['0xb', 1], ['0xc', 1]], { cut: true })] };
  const run = (balance: number) => findClusters(network({ ...trio, sent: cut, balances: { '0xc': balance } }), input);
  const low = (await run(100)).check;
  expect(low.status).toBe('unknown');
  expect(low.detail).toMatch(/^At least 1% is held by linked wallets\. We could not read 1 transaction, so some links may be missing\. Checked /);
  const none = await findClusters(network({ ...trio, sent: cut }), input);
  expect(none.check.detail).toMatch(/^The check is not complete: We could not read 1 transaction, so some links may be missing\. Checked /);
  expect((await run(600)).check.status).toBe('warn');
});

test('первый SUI покупателя — в дочитанном остатке раздачи: проверка полная, статус не unknown', async () => {
  const airdrop = tx('0xf', names('r', 50).map((a): Change => [a, 1]), { cut: true, coin: SUI });
  const run = (rest?: ReturnType<typeof tx>) => findClusters(network({ buyers: ['0xa'], received: { '0xa': [airdrop] }, rest }), input);
  expect((await run()).check.status).toBe('unknown');
  expect((await run(tx('0xf', [['0xa', 1]], { coin: SUI }))).check.status).toBe('ok');
});

test.each([[499, 'ok'], [500, 'unknown']])('непроверенные на хаб: у всех проанализированных %d из 10 000 — %s', async (balance, status) => {
  // Каждый получил от двух покупателей: все подозрительны, последнему проверки на хаб не хватает.
  const middle = names('m', HUB_CHECKS + 1);
  const { check } = await findClusters(network({
    buyers: ['0xa', '0xb'],
    balances: { [middle.at(-1)!]: balance },   // переводы в него отброшены: в группах его нет
    sent: Object.fromEntries(['0xa', '0xb'].map((a) => [a, [tx(a, [[a, -middle.length], ...middle.map((m): Change => [m, 1])])]])),
  }), input);
  expect(check.status).toBe(status);
  // Связанных не нашли: «At least 0%» — не ответ.
  if (status === 'unknown') expect(check.detail).toMatch(/^The check is not complete: 1 wallet could not be checked\./);
});

test('получателям сверх лимита на переход баланс дочитан — доля группы растёт', async () => {
  const heirs = names('r', 150);
  const report = await findClusters(network({
    buyers: ['0xa'],
    sent: { '0xa': [tx('0xa', [['0xa', -150], ...heirs.map((h): Change => [h, 1])])] },
    balances: { '0xr0': 100, '0xr149': 500 },
  }), input);
  expect(report.clusters[0]).toMatchObject({ tokens: '600', supplyPct: 6 });
  expect(report.analysedWallets).toBe(151);
});

test.each([
  ['ok', 0, false], ['warn', 600, false], ['warn', 600, true], ['unknown', 0, true],
])('%s (баланс %d, обрезано: %s): получатели, чьи пересылки не искали, названы, статус тот же', async (status, balance, cut) => {
  const run = async (skipped: number) => {
    const heirs = names('r', EARLY_BUYERS_MAX + skipped);
    const sent = { '0xa': [tx('0xa', [['0xa', -heirs.length], ...heirs.map((h): Change => [h, 1])], { cut })] };
    return (await findClusters(network({ buyers: ['0xa'], sent, balances: { '0xr0': balance } }), input)).check;
  };
  const [all, part] = [await run(0), await run(177)];
  expect([all.status, part.status]).toEqual([status, status]);
  expect(all.detail).not.toContain('were not searched');
  expect(part.detail).toBe(`${all.detail} Transfers from 177 recipient wallets were not searched.`);
});

/** Выплаты SUI клиентам: сбор по пересылкам монеты такую биржу не видит. */
const payouts = (from: string, o: { cut?: boolean; count?: number } = {}) =>
  tx(from, names('k', o.count ?? 60).map((a): Change => [a, 1]), { coin: '0x2::sui::SUI', cut: o.cut ?? false });

test.each([['0xpool', 5000], ['0xcex', 4000]])('%s не входит в долю группы и не становится крупнейшим держателем', async (service, balance) => {
  const report = await findClusters(network({
    buyers: ['0xa'],
    sent: {
      '0xa': [tx('0xa', [['0xa', -3], ['0xb', 1], ['0xc', 1], [service, 1]])],
      '0xcex': [payouts('0xcex')],
    },
    objects: ['0xpool'],
    balances: { [service]: balance, '0xa': 10 },
  }), input);
  expect(report.clusters).toMatchObject([{ kind: 'linked', wallets: ['0xa', '0xb', '0xc'], tokens: '10', supplyPct: 0.1 }]);
  expect(report.check.status).toBe('ok');
  expect(report.largestHolder).toEqual({ address: '0xa', tokens: '10', supplyPct: 0.1 });
});

test('адрес, на котором хаб не исключён, не называется крупнейшим держателем и не входит в группу', async () => {
  const report = await findClusters(network({
    buyers: ['0xa'],
    sent: {
      '0xa': [tx('0xa', [['0xa', -3], ['0xb', 1], ['0xc', 1], ['0xd', 1]])],
      '0xd': [payouts('0xd', { cut: true, count: 2 })],
    },
    balances: { '0xd': 4000, '0xa': 10 },
  }), input);
  expect(report.clusters).toMatchObject([{ wallets: ['0xa', '0xb', '0xc'], supplyPct: 0.1 }]);
  expect(report.largestHolder).toEqual({ address: '0xa', tokens: '10', supplyPct: 0.1 });
  expect(report.check.status).toBe('unknown');
  expect(report.check.detail).toContain('1 wallet could not be checked');
});

test('изменение за сутки неполное — сказано в тексте', async () => {
  const report = await findClusters(network({
    ...trio,
    history: { '0xb': [tx('x', names('k', 3).map((a): Change => [a, 1]), { cut: true })] },
  }), input);
  expect(report.check.detail).toContain('The 24-hour change may be incomplete for 1 wallet.');
});

test.each([[199, false], [200, true]])('%d транзакций адреса за сутки — изменение неполное: %s', async (count, incomplete) => {
  const report = await findClusters(network({
    ...trio,
    history: {
      '0xb': [
        tx('x', [['0xb', 1]], { at: '2026-12-21T11:00:00.000Z' }),   // старше суток: в счёт не идёт
        ...Array.from({ length: count }, () => tx('x', [['0xb', 1]])),
      ],
    },
  }), input);
  expect(report.clusters[0]!.netChange24h).toBe(String(count));
  expect(report.check.detail.includes('The 24-hour change may be incomplete for 1 wallet.')).toBe(incomplete);
});

test('доля создателя названа в тексте, но на статус не влияет', async () => {
  const report = await findClusters(network({ buyers: ['0xa'], balances: { '0xboss': 900 } }), { ...input, creator: '0xboss' });
  expect(report.clusters).toMatchObject([{ id: 'creator-1', kind: 'creator', supplyPct: 9 }]);
  expect(report.check.status).toBe('ok');
  expect(report.check.detail).toContain('The creator and the wallets it sent coins to hold 9%.');
});

test('лаунчпад — unknown с причиной', async () => {
  const report = await findClusters(network({ poolType: '0x1::move_pump::Pool<0xabc::meme::MEME>', buyers: ['0xa'] }), input);
  expect(report).toMatchObject({ check: { status: 'unknown' }, clusters: [], largestHolder: null });
  expect(report.check.detail).toContain('Launchpad');
});

test('отказ источника — unknown с причиной, а не исключение; чужая ошибка не прячется', async () => {
  const failing = (error: Error): Pick<SuiReader, 'query' | 'batch'> => ({
    query: async () => { throw error; }, batch: async () => { throw error; },
  });
  const down = Object.assign(new Error('down'), { code: 'UPSTREAM_UNAVAILABLE' });
  const report = await findClusters(failing(down), input);
  expect(report).toMatchObject({ check: { status: 'unknown', detail: 'Could not check linked wallets: the data source failed' }, analysedWallets: 0 });
  await expect(findClusters(failing(new TypeError('bug')), input)).rejects.toThrow('bug');
});
