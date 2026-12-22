import { readFileSync } from 'node:fs';
import { afterEach, expect, test, vi } from 'vitest';
import type { SuiReader } from '../../src/contracts/sui.ts';
import { findClusters } from '../../lib/clusters.ts';
import { createSuiReader } from '../../lib/sui.ts';

afterEach(() => vi.unstubAllGlobals());

const read = (name: string) => JSON.parse(readFileSync(`tests/fixtures/sui/clusters/${name}.json`, 'utf8'));

test('записанный LOOM: отчёт целиком', async () => {
  const { input, exchanges } = read('loom');
  const report = read('loom-report');
  const recorded = { ...exchanges, ...report.exchanges };
  vi.stubGlobal('fetch', async (_: unknown, init?: RequestInit) => {
    const body = recorded[String(init?.body)];
    if (!body) throw new Error(`no recorded answer: ${String(init?.body).slice(0, 200)}`);
    return new Response(JSON.stringify(body));
  });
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
  expect(clusters.map((c) => c.supplyPct)).toEqual(clusters.map((c) => c.supplyPct).sort((a, b) => b - a));
  expect(largestHolder).toEqual({
    address: '0xe24e218d96d316b57c28cc74d9998d2d3a41ffb8ce6331f14582a263828fc53f', tokens: '1118870142916600', supplyPct: 0.1118,
  });
  expect(analysedWallets).toBe(141);
  expect(stamp).toEqual({ source: 'Sui GraphQL', at: '2026-12-22T14:27:44.082Z', checkpoint: 358762670 });
});

const COIN = '0x0000000000000000000000000000000000000000000000000000000000000abc::meme::MEME';
const NOW = '2026-12-22T12:00:00.000Z';
const names = (prefix: string, length: number) => Array.from({ length }, (_, i) => `0x${prefix}${i}`);

type Change = [owner: string, amount: number];
const tx = (sender: string, changes: Change[], o: { at?: string; cut?: boolean } = {}) => ({
  sender: { address: sender },
  effects: {
    checkpoint: { sequenceNumber: 10 }, timestamp: o.at ?? NOW,
    balanceChanges: {
      pageInfo: { hasNextPage: o.cut ?? false },
      nodes: changes.map(([address, amount]) => ({ owner: { address }, amount: String(amount), coinType: { repr: COIN } })),
    },
  },
});

/** Сеть из памяти. Выпуск 10 000: 100 монет — 1%. */
function network(o: {
  poolType?: string;
  buyers: string[];
  balances?: Record<string, number>;
  sent?: Record<string, ReturnType<typeof tx>[]>;
  history?: Record<string, ReturnType<typeof tx>[]>;
  objects?: string[];
}): Pick<SuiReader, 'query' | 'batch'> {
  return {
    // Команды первой транзакции пула не нужны: пустой ответ — пул открыт не лаунчпадом.
    query: async <T>(document: string) => (document.includes('commands(') ? { transactions: { nodes: [] } } as T : document.startsWith('{ checkpoint')
      ? { checkpoint: { sequenceNumber: document.includes('sequenceNumber:') ? 0 : 1_000_000, timestamp: document.includes('sequenceNumber:') ? '2026-12-19T12:00:00.000Z' : NOW } }
      : {
        object: o.poolType ? { asMoveObject: { contents: { type: { repr: o.poolType } } } } : null,
        // Разные чекпоинт и размер: слабых связей нет.
        transactions: { pageInfo: { hasNextPage: false }, nodes: o.buyers.map((a, i) => tx(a, [[a, 2 ** i]])) },
      }) as T,
    batch: async <I, T>(items: I[], fragment: (item: I) => string) => items.map((item) => {
      const text = fragment(item);
      const address = /address:"([^"]+)"/.exec(text)![1]!;
      const nodes = text.includes('afterCheckpoint') && text.includes('AFFECTED') ? o.history?.[address] ?? []
        : text.includes('AFFECTED') ? [] : o.sent?.[address] ?? [];
      return {
        balance: { totalBalance: String(o.balances?.[address] ?? 0) },
        asObject: o.objects?.includes(address) ? { address } : null,
        transactions: { pageInfo: { hasPreviousPage: false, startCursor: '' }, nodes },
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

test.each([[500, 'warn'], [499, 'ok']])('граница доли групп: %d из 10 000 — %s', async (balance, status) => {
  const { check } = await findClusters(network({ ...trio, balances: { '0xc': balance } }), input);
  expect(check.status).toBe(status);
  expect(check.detail).toContain("Checked 1 early buyers; transfers are searched in each wallet's first 20 transactions");
});

test('обрезанная транзакция: ниже порога — unknown, выше — warn', async () => {
  const cut = { '0xa': [tx('0xa', [['0xa', -2], ['0xb', 1], ['0xc', 1]], { cut: true })] };
  const run = (balance: number) => findClusters(network({ ...trio, sent: cut, balances: { '0xc': balance } }), input);
  const low = (await run(100)).check;
  expect(low.status).toBe('unknown');
  expect(low.detail).toMatch(/^At least 1% is held by linked wallets, 1 transactions could not be read in full\./);
  expect((await run(600)).check.status).toBe('warn');
});

test.each([[499, 'ok'], [500, 'unknown']])('непроверенные на хаб: у всех проанализированных %d из 10 000 — %s', async (balance, status) => {
  // 41 получатель пересылает дальше: проверок на хаб 40, один остаётся непроверенным.
  const middle = names('m', 41);
  const { check } = await findClusters(network({
    buyers: ['0xa'],
    balances: { '0xm40': balance },   // его перевод отброшен: в группах его нет
    sent: {
      '0xa': [tx('0xa', [['0xa', -41], ...middle.map((m): Change => [m, 1])])],
      ...Object.fromEntries(middle.map((m) => [m, [tx(m, [[m, -1], [`${m}end`, 1]])]])),
    },
  }), input);
  expect(check.status).toBe(status);
  if (status === 'unknown') expect(check.detail).toContain('1 wallets could not be checked');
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

test('пул и биржа не становятся крупнейшим держателем', async () => {
  const clients = names('k', 60).map((a): Change => [a, 1]);
  const report = await findClusters(network({
    buyers: ['0xa'],
    sent: {
      '0xa': [tx('0xa', [['0xa', -2], ['0xpool', 1], ['0xcex', 1]])],
      // Биржа монету не пересылала — в её отправленных только выплаты SUI клиентам.
      '0xcex': [tx('0xcex', clients)],
    },
    objects: ['0xpool'],
    balances: { '0xpool': 5000, '0xcex': 4000, '0xa': 10 },
  }), input);
  expect(report.largestHolder).toEqual({ address: '0xa', tokens: '10', supplyPct: 0.1 });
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
