import { readFileSync } from 'node:fs';
import { AggregatorClient, type RouterDataV3 } from '@cetusprotocol/aggregator-sdk';
import { bcs } from '@mysten/sui/bcs';
import { Transaction } from '@mysten/sui/transactions';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Quote } from '../../src/contracts/market.ts';
import type { Simulation, SuiReader } from '../../src/contracts/sui.ts';
import { buildSwap } from '../../lib/swap.ts';

// The route is a recorded findRouters response (100 USDC to LOFI, four Cetus pools).
const LOFI = '0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503::LOFI::LOFI';
const SENDER = `0x${'1'.repeat(64)}`;
const GUARD = `0x${'a'.repeat(64)}`;
const NOW = new Date('2026-12-22T12:00:00Z');
const AMOUNT_OUT = 21_469_107_309_007n;
// Recorded mainnet response: the linkage of the adapter package from publishedAt of the route.
const linkage = JSON.parse(readFileSync('tests/fixtures/sui/package-linkage.json', 'utf8')).data;
const LINKED_CLMM = '0x276cc3060ce52f746c711627dcc72fb859d75f0f31f6a0ed4cfe0ff32c7fdacd';
const aggregator = new AggregatorClient({});
let router: RouterDataV3;

beforeEach(async () => {
  const body = readFileSync('tests/fixtures/cetus/find-routers-usdc-lofi.json', 'utf8');
  vi.stubGlobal('fetch', async () => new Response(body));
  router = (await aggregator.findRouters({
    from: '0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC',
    target: LOFI, amount: 100_000_000n, byAmountIn: true, providers: ['CETUS'],
  }))!;
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const quote = (ageMs = 0, patch: Partial<RouterDataV3> = {}): Quote => ({
  amountIn: 100_000_000n, amountOut: AMOUNT_OUT, feePct: 0.3, dexes: ['CETUS'],
  router: { ...router, ...patch }, at: new Date(NOW.getTime() - ageMs).toISOString(),
});

function setup(o: { quotes?: (Quote | null)[]; simulation?: Partial<Simulation>; linkage?: unknown } = {}) {
  const quotes = o.quotes ?? [quote()];
  const quoteFn = vi.fn(async () => quotes.shift()!);
  const simulate = vi.fn<SuiReader['simulate']>(async () => ({
    ok: true, error: null, checkpoint: 1, returnValues: [], ...o.simulation,
  }));
  const query = vi.fn(async () => (o.linkage ?? linkage) as never);
  const deps = { sui: { simulate, query, batch: vi.fn() }, quoter: { quote: quoteFn }, aggregator, guardPackageId: GUARD };
  const run = async (input: { slippagePct?: number } = {}) => {
    const result = await buildSwap(deps, { sender: SENDER, coinType: LOFI, amountUsd: 100, ...input });
    // The user sees the reason and the interface is in English, so check it on every failure.
    if (!result.ok) expect(result.reason).not.toMatch(/\p{Script=Cyrillic}/u);
    return result;
  };
  return { run, quoteFn, simulate, query };
}

const ok = async (run: ReturnType<typeof setup>['run'], input?: { slippagePct?: number }) => {
  const result = await run(input);
  if (!result.ok) throw new Error(result.reason);
  return result;
};

/** Values of the u64 arguments of the guard::open command. */
function openArgs(tx: Transaction) {
  const { commands, inputs } = tx.getData();
  const open = commands.find((c) => c.MoveCall?.function === 'open')!.MoveCall!;
  return open.arguments.map((a) => BigInt(bcs.u64().fromBase64(inputs[a.$kind === 'Input' ? a.Input : -1]!.Pure!.bytes)));
}

test('the simulation failed: ok:false with a reason and no tx', async () => {
  const { run, simulate } = setup({ simulation: { ok: false, error: 'Insufficient balance of USDC' } });
  expect(await run()).toEqual({ ok: false, reason: 'Insufficient balance of USDC' });
  expect(simulate.mock.calls[0]![1]).toEqual({ sender: SENDER, checksEnabled: true });
});

test.each([
  ['check_fee', 1, 'Pool fee above the cap'],
  ['close', 3, 'Output below the minimum'],
  ['close', 4, 'Trade deadline expired'],
])('guard::%s failure with code %i: the reason in words', async (fn, code, reason) => {
  const error = `Error in 3rd command, from '${GUARD}::guard::${fn}' (instruction 8), abort code: ${code}`;
  const { run } = setup({ simulation: { ok: false, error } });
  expect(await run()).toEqual({ ok: false, reason: expect.stringContaining(reason) });
});

test("the aggregator's own check catches the price move: the reason is the same as for guard::close", async () => {
  // Text from a live mainnet simulation on 2026-12-22.
  const error = "Error in 10th command, from '0xffd4058af7d6f6d66c335930cced8c91e38ec943e2392232aee27e8127e684e9::errors::err_amount_out_slippage_check_failed' (instruction 1), abort code: 1";
  const { run } = setup({ simulation: { ok: false, error } });
  expect(await run()).toEqual({ ok: false, reason: expect.stringContaining('Output below the minimum') });
});

test('fee_rate is called from the CLMM version that the route adapter is linked with', async () => {
  const { run, query } = setup();
  const { commands } = Transaction.from((await ok(run)).tx).getData();
  expect(query).toHaveBeenCalledWith(expect.stringContaining('linkage'), { address: router.paths[0]!.publishedAt });
  const fees = commands.filter((c) => c.MoveCall?.function === 'fee_rate');
  expect(fees.map((c) => c.MoveCall!.package)).toEqual(router.paths.map(() => LINKED_CLMM));
});

test('no CLMM in the linkage: a refusal without a simulation', async () => {
  const { run, simulate } = setup({ linkage: { package: { linkage: [] } } });
  expect(await run()).toEqual({ ok: false, reason: expect.stringContaining('Cetus package version') });
  expect(simulate).not.toHaveBeenCalled();
});

test('the simulation source did not respond: an exception, not a transaction', async () => {
  const { run, simulate } = setup();
  simulate.mockRejectedValue(new Error('UPSTREAM_UNAVAILABLE'));
  await expect(run()).rejects.toThrow('UPSTREAM_UNAVAILABLE');
});

test('command order: open, check_fee for every pool, swap, close, transfer', async () => {
  const { run, simulate } = setup();
  const result = await ok(run);
  const tx = Transaction.from(result.tx);
  const { commands, sender } = tx.getData();
  expect(sender).toBe(SENDER);
  const toName = (c: (typeof commands)[number]) => (c.MoveCall ? `${c.MoveCall.module}::${c.MoveCall.function}` : c.$kind);
  const names = commands.map(toName);
  // What is signed is what was simulated.
  expect(names).toEqual(simulate.mock.calls[0]![0].getData().commands.map(toName));
  const fees = router.paths.flatMap(() => ['pool::fee_rate', 'guard::check_fee']);
  expect(names.slice(0, 1 + fees.length)).toEqual(['guard::open', ...fees]);
  const close = names.indexOf('guard::close');
  const swaps = names.flatMap((n, i) => (n === 'cetus::swap' ? [i] : []));
  expect(swaps).toHaveLength(router.paths.length);
  expect(Math.min(...swaps)).toBeGreaterThan(fees.length);
  expect(Math.max(...swaps)).toBeLessThan(close);
  expect(names.slice(close)).toEqual(['guard::close', 'TransferObjects']);
  expect(commands.at(-1)!.TransferObjects!.objects).toEqual([expect.objectContaining({ Result: close })]);
});

test('min_out from slippage, capped at 1%, pool count, 60 s deadline', async () => {
  const { run } = setup();
  const result = await ok(run);
  const minOut = (AMOUNT_OUT * 99n) / 100n;
  expect(openArgs(Transaction.from(result.tx))).toEqual([minOut, 10_000n, 4n, BigInt(NOW.getTime() + 60_000)]);
  expect(result).toMatchObject({ minOut: String(minOut), expectedOut: String(AMOUNT_OUT), quotedAt: NOW.toISOString() });
  expect(result.route.map((p) => p.feePct)).toEqual([0.01, 0.05, 0.05, 0.25]);

  const wider = setup();
  expect((await ok(wider.run, { slippagePct: 2.5 })).minOut).toBe(String((AMOUNT_OUT * 975n) / 1000n));
});

test('a quote older than 15 s is requested again; a fresh one is used as is', async () => {
  const stale = setup({ quotes: [quote(15_001), quote()] });
  expect((await ok(stale.run)).quotedAt).toBe(NOW.toISOString());
  expect(stale.quoteFn).toHaveBeenCalledTimes(2);

  const fresh = setup({ quotes: [quote(15_000)] });
  await ok(fresh.run);
  expect(fresh.quoteFn).toHaveBeenCalledTimes(1);
});

test.each([
  ['the repeated quote is stale too', () => [quote(20_000), quote(20_000)], 'stale'],
  ['no route', () => [null], 'No route found'],
  [
    'the route has a DEX whose fee is not verified',
    () => [quote(0, { paths: router.paths.map((p, i) => (i ? p : { ...p, provider: 'TURBOS' })) })],
    'TURBOS',
  ],
] as const)('%s: a refusal without a simulation', async (_, quotes, reason) => {
  const { run, simulate } = setup({ quotes: quotes() });
  expect(await run()).toEqual({ ok: false, reason: expect.stringContaining(reason) });
  expect(simulate).not.toHaveBeenCalled();
});
