import { readFileSync } from 'node:fs';
import { AggregatorClient, type RouterDataV3 } from '@cetusprotocol/aggregator-sdk';
import { bcs } from '@mysten/sui/bcs';
import type { ClientWithCoreApi } from '@mysten/sui/client';
import { Transaction, type TransactionPlugin } from '@mysten/sui/transactions';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SuiReader } from '../../src/contracts/sui.ts';
import { GAS_BUDGET, MAX_USD, prepare, report } from '../../tools/abort-tx.ts';
import { LOFI } from '../../tools/lofi.ts';

// The route is a recorded findRouters response (100 USDC to LOFI, Cetus pools).
const SENDER = `0x${'1'.repeat(64)}`;
const AMOUNT_OUT = 21_469_107_309_007n;
const DIGEST = '11111111111111111111111111111111';
const ABORT = `Error in 10th command, from '0x${'a'.repeat(64)}::guard::close' (instruction 8), abort code: 3`;
const linkage = JSON.parse(readFileSync('tests/fixtures/sui/package-linkage.json', 'utf8')).data;
const aggregator = new AggregatorClient({});
let router: RouterDataV3;

beforeEach(async () => {
  const body = readFileSync('tests/fixtures/cetus/find-routers-usdc-lofi.json', 'utf8');
  vi.stubGlobal('fetch', async () => new Response(body));
  router = (await aggregator.findRouters({
    from: '0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC',
    target: LOFI.type, amount: 100_000_000n, byAmountIn: true, providers: ['CETUS'],
  }))!;
});
afterEach(() => vi.unstubAllGlobals());

// In place of the node: objects resolve as shared, the USDC coins are in the address balance.
const resolve: TransactionPlugin = async (data, _, next) => {
  data.inputs.forEach((input, i) => {
    if (!input.UnresolvedObject) return;
    data.inputs[i] = {
      $kind: 'Object',
      Object: { $kind: 'SharedObject', SharedObject: { objectId: input.UnresolvedObject.objectId, initialSharedVersion: '1', mutable: true } },
    };
  });
  await next();
};

function setup(o: { error?: string | null; sui?: string } = {}) {
  const client = {
    core: {
      resolveTransactionPlugin: () => resolve,
      getBalance: async () => ({ balance: { balance: '100000000', coinBalance: '0', addressBalance: '100000000' } }),
      listCoins: async ({ coinType }: { coinType: string }) => ({
        objects: coinType.endsWith('::sui::SUI')
          ? [{ objectId: `0x${'2'.repeat(64)}`, version: '1', digest: DIGEST, balance: o.sui ?? '1000000000' }]
          : [],
        hasNextPage: false,
        cursor: null,
      }),
      getReferenceGasPrice: async () => ({ referenceGasPrice: '750' }),
    },
  } as unknown as ClientWithCoreApi;
  // The first simulation is inside buildSwap (it passes), the second one is the abort.
  const simulate = vi.fn<SuiReader['simulate']>(async () => ({ ok: true, error: null, checkpoint: 1, returnValues: [] }));
  const error = o.error === undefined ? ABORT : o.error;
  simulate.mockResolvedValueOnce({ ok: true, error: null, checkpoint: 1, returnValues: [] });
  simulate.mockResolvedValueOnce({ ok: !error, error, checkpoint: 1, returnValues: [] });
  const quote = async () => ({
    amountIn: 100_000_000n, amountOut: AMOUNT_OUT, feePct: 0.3, dexes: ['CETUS'], router, at: new Date().toISOString(),
  });
  const deps = {
    client, aggregator, guardPackageId: `0x${'a'.repeat(64)}`, quoter: { quote },
    sui: { simulate, batch: vi.fn(), query: vi.fn(async () => linkage as never) },
  };
  const run = (ok = false, amountUsd = 1) => prepare(deps, { sender: SENDER, coinType: LOFI.type, amountUsd, ok });
  return { run, simulate };
}

function decode(bytes: string) {
  const { commands, inputs, gasData } = Transaction.from(bytes).getData();
  const open = commands.find((c) => c.MoveCall?.function === 'open')!.MoveCall!;
  const argument = open.arguments[0]!;
  return { gasData, minOut: BigInt(bcs.u64().fromBase64(inputs[argument.$kind === 'Input' ? argument.Input : -1]!.Pure!.bytes)) };
}

test('abort: min_out is above the quote, the gas budget is set, the output has no keys', async () => {
  const { run, simulate } = setup();
  const prepared = await run();
  const { minOut, gasData } = decode(prepared.bytes);
  expect(minOut).toBeGreaterThan(AMOUNT_OUT);
  expect(minOut).toBe(prepared.minOut);
  expect(BigInt(gasData.budget!)).toBe(GAS_BUDGET);
  expect(gasData.payment).toHaveLength(1);
  expect(simulate).toHaveBeenCalledTimes(2);
  expect(report(prepared)).toContain(prepared.bytes);
  expect(report(prepared)).not.toMatch(/suiprivkey|mnemonic|private/i);
});

test('--ok: min_out is below the quote, there is no second simulation', async () => {
  const { run, simulate } = setup();
  expect(decode((await run(true)).bytes).minOut).toBe((AMOUNT_OUT * 99n) / 100n);
  expect(simulate).toHaveBeenCalledTimes(1);
});

test.each([
  ['success', null],
  ['another failure', 'Insufficient balance of USDC'],
])("abort: the simulation answered '%s', so there are no bytes", async (_, error) => {
  await expect(setup({ error }).run()).rejects.toThrow('Expected an ETooLittleOut abort');
});

test('an amount above the cap and not enough SUI for gas are refused', async () => {
  const over = setup();
  await expect(over.run(false, MAX_USD + 1)).rejects.toThrow('The amount');
  expect(over.simulate).not.toHaveBeenCalled();
  await expect(setup({ sui: '1' }).run()).rejects.toThrow('SUI coins');
});
