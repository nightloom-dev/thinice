import { readFileSync } from 'node:fs';
import { AggregatorClient } from '@cetusprotocol/aggregator-sdk';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createQuoter } from '../../lib/market.ts';
import { buildSwap } from '../../lib/swap.ts';

// Настоящий SDK поверх записанных ответов API: подменён только fetch.
const fixture = (name: string) => readFileSync(`tests/fixtures/cetus/${name}.json`, 'utf8');
const reply = (name: string) => async () => new Response(fixture(name));
const limited = async () => new Response('', { status: 429 });
const fetchMock = vi.fn<(url: string) => Promise<Response>>();

const SUI = '0x2::sui::SUI';
const USDC = '0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC';
const deps = {
  client: new SuiGrpcClient({ network: 'mainnet', baseUrl: 'https://grpc.invalid' }),
  signer: `0x${'0'.repeat(64)}`,
};
const quoter = createQuoter(deps);
const quote = () => quoter.quote(SUI, USDC, 1_000_000_000n);

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.useFakeTimers({ now: new Date('2026-12-22T12:00:00Z') });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('ответ разобран в Quote', async () => {
  fetchMock.mockImplementation(reply('sui-usdc'));
  const result = await quote();
  expect(result).toMatchObject({ amountIn: 1_000_000_000n, amountOut: 556_027n, dexes: ['BOLT'], at: '2026-12-22T12:00:00.000Z' });
  expect(result?.feePct).toBeCloseTo(0.01, 10);
  expect(result?.router).toMatchObject({ paths: [{ provider: 'BOLT' }] });
});

test.each([
  ['USDC в USDC', USDC, USDC],
  ['короткая и полная запись SUI', SUI, `0x${'2'.padStart(64, '0')}::sui::SUI`],
])('одна и та же монета (%s): сколько вошло, столько и вышло, запроса нет', async (_, from, to) => {
  expect(await quoter.quote(from, to, 5_000_000_000n)).toEqual({
    amountIn: 5_000_000_000n, amountOut: 5_000_000_000n, feePct: 0, dexes: [], router: null, at: '2026-12-22T12:00:00.000Z',
  });
  expect(fetchMock).not.toHaveBeenCalled();
});

test('своп USDC на USDC — отказ, хотя котировка есть', async () => {
  const sui = { simulate: vi.fn(), query: vi.fn(), batch: vi.fn() };
  const swap = { sui, quoter, aggregator: new AggregatorClient({}), guardPackageId: `0x${'a'.repeat(64)}` };
  expect(await buildSwap(swap, { sender: deps.signer, coinType: USDC, amountUsd: 100 })).toEqual({
    ok: false, reason: 'Cannot buy USDC with USDC',
  });
  expect(sui.query).not.toHaveBeenCalled();
  expect(sui.simulate).not.toHaveBeenCalled();
});

test('feePct: сплиты взвешены долей входа, второй хоп добавляется', async () => {
  fetchMock.mockImplementation(reply('sui-usdc-large'));
  const result = await quote();
  // доли 32, 2, 13, 1, 2 из 50 тыс. SUI и второй хоп на долю 13/50
  const fee = (32 * 0.0002 + 2 * 0.0005 + 13 * 0.001 + 1 * 0.0001 + 2 * 0.0005 + 13 * 0.00001) / 50;
  expect(result?.feePct).toBeCloseTo(fee * 100, 10);
  expect(result?.dexes).toEqual(['DEEPBOOKV3', 'TURBOS', 'BOLT', 'CETUS']);
});

test('feePct: маршрут с циклом DEEP -> WAL -> DEEP', async () => {
  // Через DEEP проходит 120 (100 с входа и 20 с круга), через WAL — 60.
  const hops = [['SUI', 'DEEP', 100, 0.001], ['DEEP', 'WAL', 60, 0.002], ['WAL', 'DEEP', 20, 0.003], ['WAL', 'USDC', 40, 0.004], ['DEEP', 'USDC', 60, 0.005]];
  const paths = hops.map(([from, target, amount, fee]) => ({
    id: '0x1', provider: 'CETUS', from: `0x2::a::${from}`, target: `0x2::a::${target}`, direction: true,
    fee_rate: String(fee), lot_size: 0, amount_in: amount, amount_out: amount, published_at: '0x1',
  }));
  fetchMock.mockImplementation(async () => Response.json({ code: 200, msg: 'Success', data: { request_id: 'r', amount_in: 100, amount_out: 100, paths } }));
  const fee = 0.001 + 0.6 * 0.002 + 0.2 * 0.003 + 0.4 * 0.004 + 0.6 * 0.005;
  expect((await quote())?.feePct).toBeCloseTo(fee * 100, 8);
});

test('CETUS_TIDE не попадает в providers', async () => {
  fetchMock.mockImplementation(reply('sui-usdc'));
  await quote();
  const providers = new URL(fetchMock.mock.calls[0]![0]).searchParams.get('providers')!.split(',');
  expect(providers).toContain('CETUS');
  expect(providers.filter((p) => p.includes('TIDE'))).toEqual([]);
});

test('providers: маршрут только по заданным DEX, TIDE исключён и тут', async () => {
  fetchMock.mockImplementation(reply('sui-usdc'));
  await createQuoter({ ...deps, providers: ['CETUS', 'CETUS_TIDE'] }).quote(SUI, USDC, 1_000_000_000n);
  expect(new URL(fetchMock.mock.calls[0]![0]).searchParams.get('providers')).toBe('CETUS');
});

test.each([[[]], [['CETUS_TIDE']]])('providers %j — после фильтра пусто, ошибка', (providers) => {
  expect(() => createQuoter({ ...deps, providers })).toThrow('пустой список providers');
});

test.each(['no-route', 'huge'])('нет маршрута (%s) — null', async (name) => {
  fetchMock.mockImplementation(reply(name));
  expect(await quote()).toBeNull();
});

test.each([
  ['сеть упала', () => Promise.reject(new TypeError('fetch failed'))],
  ['HTTP 500', async () => new Response('', { status: 500 })],
  ['ошибка в теле ответа', async () => new Response('{"code":5030,"msg":"unavailable"}')],
  ['неизвестный код', async () => new Response('{"code":9999,"msg":"boom"}')],
  ['200 не с JSON', async () => new Response('<html>Bad gateway</html>')],
])('API не ответил (%s) — исключение', async (_, respond) => {
  vi.spyOn(console, 'error').mockImplementation(() => {}); // SDK сам пишет сбой fetch в консоль
  fetchMock.mockImplementation(respond);
  await expect(quote()).rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' });
});

test('код API 4040 (HoneyPotScam) — null', async () => {
  fetchMock.mockImplementation(async () => new Response('{"code":4040,"msg":"honeypot"}'));
  expect(await quote()).toBeNull();
});

test('зависший fetch: исключение через 10 с, слоты освобождаются', async () => {
  fetchMock.mockImplementation(() => new Promise<Response>(() => {}));
  const hung = Array.from({ length: 6 }, () => expect(quote()).rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' }));
  await vi.advanceTimersByTimeAsync(9_999);
  fetchMock.mockImplementation(reply('sui-usdc'));
  const queued = quote();
  expect(fetchMock).toHaveBeenCalledTimes(6);
  await vi.advanceTimersByTimeAsync(1);
  await Promise.all(hung);
  expect(await queued).toMatchObject({ amountOut: 556_027n });
});

test('429: два повтора с паузой, потом ответ', async () => {
  fetchMock.mockImplementationOnce(limited).mockImplementationOnce(limited).mockImplementation(reply('sui-usdc'));
  const result = quote();
  await vi.advanceTimersByTimeAsync(499);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1000);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(await result).toMatchObject({ amountOut: 556_027n });
});

test('429 после двух повторов — исключение', async () => {
  fetchMock.mockImplementation(limited);
  const failed = expect(quote()).rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' });
  await vi.runAllTimersAsync();
  await failed;
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

test('не больше 6 запросов одновременно', async () => {
  let running = 0;
  let peak = 0;
  fetchMock.mockImplementation(async () => {
    peak = Math.max(peak, ++running);
    await new Promise((resolve) => setTimeout(resolve, 100));
    running--;
    return new Response(fixture('sui-usdc'));
  });
  const all = Promise.all(Array.from({ length: 20 }, quote));
  await vi.runAllTimersAsync();
  expect(await all).toHaveLength(20);
  expect(fetchMock).toHaveBeenCalledTimes(20);
  expect(peak).toBe(6);
});
