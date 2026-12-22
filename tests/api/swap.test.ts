import { readFileSync } from 'node:fs';
import { AggregatorClient } from '@cetusprotocol/aggregator-sdk';
import { Transaction } from '@mysten/sui/transactions';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { swapHandler, swapSchema } from '../../app/api/swap/handler.ts';
import { memoryStore } from '../../lib/cache.ts';
import { route } from '../../lib/http.ts';
import { createQuoter } from '../../lib/market.ts';
import type { Simulation } from '../../src/contracts/sui.ts';

const LOFI = '0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503::LOFI::LOFI';
const GUARD = `0x${'a'.repeat(64)}`;
const INPUT = { sender: `0x${'1'.repeat(64)}`, coinType: LOFI, amountUsd: 100 };
const fixture = (path: string) => readFileSync(`tests/fixtures/${path}.json`, 'utf8');

// Котировщик и агрегатор настоящие, сеть — записанные ответы.
beforeEach(() => vi.stubGlobal('fetch', async () => new Response(fixture('cetus/find-routers-usdc-lofi'))));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const post = (body: unknown) => new Request('http://t/api/swap', { method: 'POST', body: JSON.stringify(body) });

function setup(simulation: Partial<Simulation> = {}) {
  const simulate = vi.fn(async () => ({ ok: true, error: null, checkpoint: 1, returnValues: [], ...simulation }));
  const clients = vi.fn(() => ({
    sui: { simulate, query: async () => JSON.parse(fixture('sui/package-linkage')).data, batch: vi.fn() },
    quoter: createQuoter({ signer: INPUT.sender, providers: ['CETUS'] }),
    aggregator: new AggregatorClient({}),
  }));
  const handle = route(swapSchema, swapHandler(GUARD, clients), { store: memoryStore() });
  return { handle, clients, simulate };
}

test('успех — транзакция отправителя', async () => {
  const response = await setup().handle(post(INPUT));
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body).toMatchObject({ ok: true, expectedOut: '21469107309007' });
  expect(Transaction.from(body.tx).getData().sender).toBe(INPUT.sender);
});

test('симуляция не прошла — причина и без tx', async () => {
  const { handle } = setup({ ok: false, error: 'Insufficient balance of USDC' });
  const response = await handle(post(INPUT));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: false, reason: 'Insufficient balance of USDC' });
});

test('нет ID пакета — маршрут отвечает отказом, а не падает', async () => {
  vi.stubEnv('NEXT_PUBLIC_GUARD_PACKAGE_ID', '');
  vi.resetModules();
  const { POST } = await import('../../app/api/swap/route.ts');
  const response = await POST(post(INPUT));
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body).toEqual({ ok: false, reason: expect.stringContaining('guard package ID') });
  expect(body.reason).not.toMatch(/\p{Script=Cyrillic}/u);
});

test.each([
  ['sender', '0x2'],
  ['coinType', 'LOFI'],
  ['amountUsd', 0],
  ['amountUsd', 1e12],
  ['slippagePct', 100],
  ['maxPoolFeePct', -1],
])('неверный %s=%s — INVALID_INPUT, клиенты не создаются', async (field, value) => {
  const { handle, clients } = setup();
  const response = await handle(post({ ...INPUT, [field]: value }));
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ error: { code: 'INVALID_INPUT' } });
  expect(clients).not.toHaveBeenCalled();
});
