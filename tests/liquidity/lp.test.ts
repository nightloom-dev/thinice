import { readFileSync } from 'node:fs';
import { afterEach, expect, test, vi } from 'vitest';
import { lpConcentration } from '../../lib/liquidity.ts';
import { createSuiReader } from '../../lib/sui.ts';
import type { Pool } from '../../src/contracts/market.ts';
import type { SuiReader } from '../../src/contracts/sui.ts';

const POOL = { address: '0xd6918afa64d432b84b48088d165b0dda0b7459463a7d66365f7ff890cae22d2d', dex: 'cetus' } as Pool;
const CETUS = '0x1eabed72c53feb3805120a081dc15963c204dc8d091542592abaf7a35689b2fb::pool::Pool<A,B>';

afterEach(() => vi.unstubAllGlobals());

test('LOFI/SUI по записанным ответам сети: активные позиции сходятся с пулом, обёрнутые дают unknown', async () => {
  const log: { request: unknown; response: unknown }[] =
    JSON.parse(readFileSync('tests/fixtures/sui/lp/lofi-cetus.json', 'utf8'));
  const answers = new Map(log.map((e) => [JSON.stringify(e.request), JSON.stringify(e.response)]));
  vi.stubGlobal('fetch', async (_: unknown, init: { body: string }) =>
    new Response(answers.get(init.body) ?? '{"errors":[{"message":"not recorded"}]}', {
      headers: { 'content-type': 'application/json' },
    }));

  expect(await lpConcentration(createSuiReader({ url: 'http://sui.test' }), POOL)).toEqual({
    id: 'lp', status: 'unknown', title: 'Liquidity concentration', source: 'Sui GraphQL',
    detail: 'Largest known owner holds 20.9% of active liquidity, 69.8% is in wrapped positions',
  });
});

const I32 = (tick: number) => ({ bits: tick >>> 0 });
/** Позиция: владелец (null — обёрнута), ликвидность, диапазон тиков вокруг текущего -10. */
type Row = [owner: string | null, liquidity: number, lower?: number, upper?: number];

function reader(rows: Row[], o: { liquidity?: number; type?: string; size?: number } = {}): SuiReader {
  const active = rows.filter(([, , lower = -20, upper = 20]) => lower <= -10 && -10 < upper);
  const json = {
    liquidity: String(o.liquidity ?? active.reduce((sum, [, l]) => sum + l, 0)),
    current_tick_index: I32(-10),
    position_manager: { positions: { id: '0xt', size: String(o.size ?? rows.length) } },
  };
  const nodes = rows.map(([, l, lower = -20, upper = 20], i) => ({ value: { json: { value: {
    position_id: String(i), liquidity: String(l), tick_lower_index: I32(lower), tick_upper_index: I32(upper),
  } } } }));
  return {
    query: async <T>(_: string, variables?: Record<string, unknown>) =>
      (variables && 'pool' in variables
        ? { object: { asMoveObject: { contents: { type: { repr: o.type ?? CETUS }, json } } } }
        : { address: { dynamicFields: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } } }) as T,
    batch: async <I, T>(items: I[]) => items.map((p) => {
      const owner = rows[Number((p as { position_id: string }).position_id)]![0];
      return (owner === null ? null : { owner: { address: { address: owner } } }) as T | null;
    }),
    simulate: () => Promise.reject(new Error('not used')),
  };
}

test.each<[string, Row[], string]>([
  ['один владелец ровно половина, позиции складываются', [['a', 25], ['a', 25], ['b', 50]], 'warn'],
  ['максимум вместе с обёрнутыми меньше половины', [['a', 29], [null, 20], ['b', 26], ['c', 25]], 'ok'],
  ['максимум вместе с обёрнутыми — половина', [['a', 30], [null, 20], ['b', 25], ['c', 25]], 'unknown'],
  ['всё обёрнуто', [[null, 100]], 'unknown'],
  ['позиции вне текущего тика не в счёт', [['a', 90, 0, 20], ['a', 90, -40, -10], ['b', 40], ['c', 30], ['d', 30]], 'ok'],
])('доли: %s', async (_, rows, status) => {
  expect((await lpConcentration(reader(rows), POOL)).status).toBe(status);
});

test.each<[string, SuiReader, string]>([
  ['не Cetus', reader([['a', 1]], { type: '0x2::pool::Pool<A,B>' }), 'Checked only for Cetus pools'],
  ['сумма позиций не равна ликвидности', reader([['a', 1]], { liquidity: 2 }), 'Positions do not add up to the pool liquidity'],
  ['нет активной ликвидности', reader([]), 'The pool has no active liquidity'],
  ['слишком много позиций', reader([['a', 1]], { size: 1001 }), 'Too many positions to read (1001)'],
  ['сеть не ответила', { ...reader([]), query: () => Promise.reject(new Error('down')) }, 'Sui GraphQL is unavailable'],
])('unknown с причиной: %s', async (_, sui, detail) => {
  expect(await lpConcentration(sui, POOL)).toMatchObject({ id: 'lp', status: 'unknown', detail });
});
