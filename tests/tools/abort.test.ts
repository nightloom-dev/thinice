import { readFileSync } from 'node:fs';
import { AggregatorClient, type RouterDataV3 } from '@cetusprotocol/aggregator-sdk';
import { bcs } from '@mysten/sui/bcs';
import type { ClientWithCoreApi } from '@mysten/sui/client';
import { Transaction, type TransactionPlugin } from '@mysten/sui/transactions';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SuiReader } from '../../src/contracts/sui.ts';
import { GAS_BUDGET, MAX_USD, prepare, report } from '../../tools/abort-tx.ts';
import { LOFI } from '../../tools/lofi.ts';

// AC-9. Маршрут — записанный ответ findRouters (100 USDC в LOFI, пулы Cetus).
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

// Вместо ноды: объекты разрешаются как общие, монеты USDC лежат на балансе адреса.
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
  // Первая симуляция — внутри buildSwap (проходит), вторая — отмены.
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

test('отмена: min_out выше котировки, бюджет газа задан, в выводе нет ключей', async () => {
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

test('--ok: min_out ниже котировки, повторной симуляции нет', async () => {
  const { run, simulate } = setup();
  expect(decode((await run(true)).bytes).minOut).toBe((AMOUNT_OUT * 99n) / 100n);
  expect(simulate).toHaveBeenCalledTimes(1);
});

test.each([
  ['успех', null],
  ['другой отказ', 'Insufficient balance of USDC'],
])('отмена: симуляция ответила «%s» — байтов нет', async (_, error) => {
  await expect(setup({ error }).run()).rejects.toThrow('Ждали отмену ETooLittleOut');
});

test('сумма выше потолка и нехватка SUI на газ — отказ', async () => {
  const over = setup();
  await expect(over.run(false, MAX_USD + 1)).rejects.toThrow('Сумма');
  expect(over.simulate).not.toHaveBeenCalled();
  await expect(setup({ sui: '1' }).run()).rejects.toThrow('монеты SUI');
});
