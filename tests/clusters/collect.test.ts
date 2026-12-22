import { readFileSync } from 'node:fs';
import { afterEach, expect, test, vi } from 'vitest';
import type { SuiReader } from '../../src/contracts/sui.ts';
import { collectClusterData } from '../../lib/clusters/collect.ts';
import { linkWallets } from '../../lib/clusters/links.ts';
import { createSuiReader } from '../../lib/sui.ts';

afterEach(() => vi.unstubAllGlobals());

const COIN = '0x0000000000000000000000000000000000000000000000000000000000000abc::meme::MEME';
const SUI = '0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI';

test('записанный LOOM: покупатели, источники денег, пересылки, балансы', async () => {
  const { input, exchanges } = JSON.parse(readFileSync('tests/fixtures/sui/clusters/loom.json', 'utf8'));
  // Отвечает только на записанные запросы: лишний или изменённый запрос роняет тест.
  vi.stubGlobal('fetch', async (_: unknown, init?: RequestInit) => {
    const body = exchanges[String(init?.body)];
    if (!body) throw new Error(`no recorded answer: ${String(init?.body).slice(0, 200)}`);
    return new Response(JSON.stringify(body));
  });
  const data = await collectClusterData(createSuiReader({ url: 'https://graphql.invalid', pauseMs: 0 }), input);

  const buyer = '0x01e1736f26a3b257d2fd189e4577c582661475b6e9357bfc0c760549472e6b50';
  expect(data.launchpad).toBe(false);
  expect(data.buyers).toHaveLength(62);
  expect(data.buyers[0]).toEqual({ address: buyer, checkpoint: 358542760, amount: 71_000_000_000n });
  expect(data.funders.get(buyer)).toBe('0x4f06f4a7f90e206de3fc7e90a2ca112d2292011ac0ee65ad0d4e7e5dcc267ee0');
  // Купил и одной транзакцией отдал другому адресу.
  const heir = '0xfa5e8195cf483d8f7a200bd61a825a3b90ad606c55b68d8dc3ebe3aca15bc496';
  expect(data.transfers).toContainEqual({ from: buyer, to: heir });
  expect(data.balances.get(buyer)).toBe(71_000_000_000n);
  expect(data.balances.has(heir)).toBe(true);
  expect(linkWallets(data, input.creator).filter((g) => g.kind === 'linked').length).toBeGreaterThan(0);
});

type Change = [owner: string, amount: number, coin?: string];
const tx = (sender: string, changes: Change[], checkpoint = 10) => ({
  sender: { address: sender },
  effects: {
    checkpoint: { sequenceNumber: checkpoint },
    balanceChanges: { nodes: changes.map(([address, amount, coin = COIN]) => ({ owner: { address }, amount: String(amount), coinType: { repr: coin } })) },
  },
});

/** Сеть из памяти: пул и отправленные транзакции адресов. `asked` — фрагменты пачек. */
function network(o: { poolType?: string; pool?: ReturnType<typeof tx>[]; sent?: Record<string, ReturnType<typeof tx>[]> }) {
  const asked: string[] = [];
  const sui: Pick<SuiReader, 'query' | 'batch'> = {
    query: async <T>() => ({
      object: o.poolType ? { asMoveObject: { contents: { type: { repr: o.poolType } } } } : null,
      transactions: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: o.pool ?? [] },
    }) as T,
    batch: async <I, T>(items: I[], fragment: (item: I) => string) => items.map((item) => {
      const text = fragment(item);
      asked.push(text);
      const address = /address:"([^"]+)"/.exec(text)![1]!;
      return {
        balance: { totalBalance: '1' },
        ...(text.includes('transactions(') && { transactions: { pageInfo: { hasPreviousPage: false, startCursor: '' }, nodes: text.includes('AFFECTED') ? [] : (o.sent?.[address] ?? []) } }),
      } as T;
    }),
  };
  return { sui, asked };
}

const input = { coinType: COIN, firstPool: '0xp', creator: null };

test.each([
  ['0x1::move_pump::Pool<0xabc::meme::MEME>', true],
  ['0x1::curve::BondingCurve<0xabc::meme::MEME>', true],
  ['0x1::pool::Pool<0xabc::meme::MEME, 0x2::sui::SUI>', false],
  ['0x2::dynamic_field::Field<u64, 0x1::pair::PairMetadata<0x2::sui::SUI, 0xabc::meme::MEME>>', false],
])('лаунчпад вместо пула распознан по типу объекта: %s', async (poolType, launchpad) => {
  const { sui } = network({ poolType, pool: [tx('0xa', [['0xa', 5]])] });
  const data = await collectClusterData(sui, input);
  expect(data.launchpad).toBe(launchpad);
  expect(data.buyers).toHaveLength(launchpad ? 0 : 1);
});

test('пустой пул не падает', async () => {
  const { sui, asked } = network({});
  const data = await collectClusterData(sui, input);
  expect(data).toMatchObject({ launchpad: false, buyers: [], transfers: [] });
  expect(data.balances.size + data.funders.size + asked.length).toBe(0);
});

test('пересылка — не продажа и не комиссия монетой; получатели идут до двух переходов', async () => {
  const { sui, asked } = network({
    pool: [tx('0xa', [['0xa', 100]])],
    sent: {
      '0xa': [
        tx('0xa', [['0xa', -10], ['0xsell', 10], ['0xa', 9e9, SUI]]),   // продажа
        tx('0xa', [['0xa', 100], ['0xfee', 1], ['0xa', -9e9, SUI]]),    // покупка с комиссией
        tx('0xa', [['0xa', -50], ['0xb', 50], ['0xa', -1e6, SUI]]),     // пересылка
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

test('пересылки в адреса, не проверенные на хаб из-за лимита, отброшены', async () => {
  // 41 получатель, каждый пересылает дальше: все подозрительны, проверок — 40.
  const middle = Array.from({ length: 41 }, (_, i) => `0xm${i}`);
  const { sui } = network({
    pool: [tx('0xa', [['0xa', 100]])],
    sent: {
      '0xa': middle.map((m) => tx('0xa', [['0xa', -1], [m, 1]])),
      ...Object.fromEntries(middle.map((m) => [m, [tx(m, [[m, -1], [`${m}end`, 1]])]])),
    },
  });
  const data = await collectClusterData(sui, input);
  expect(data.funderRecipients.size).toBe(40);
  expect(data.transfers.filter((t) => t.from === '0xa')).toHaveLength(40);
});
