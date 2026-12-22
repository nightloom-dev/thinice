import { readFileSync } from 'node:fs';
import { AggregatorClient } from '@cetusprotocol/aggregator-sdk';
import { bcs } from '@mysten/sui/bcs';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Inputs, Transaction } from '@mysten/sui/transactions';
import { isValidTransactionSignature } from '@mysten/sui/verify';
import { afterEach, expect, test, vi } from 'vitest';
import { appendSwap, buildRouteTx, routePools } from '../../lib/swap/route.ts';

// AC-17. Фикстуры — записанные ответы findRouters: 100 SUI и 100 USDC в LOFI, только CETUS.
const LOFI = '0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503::LOFI::LOFI';
const USDC = '0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC';
const aggregator = new AggregatorClient({});

afterEach(() => vi.unstubAllGlobals());

// Сети нет: fetch отдаёт запись, разбирает её сам SDK.
async function recorded(name: string, from: string, amount: bigint) {
  const body = readFileSync(`tests/fixtures/cetus/find-routers-${name}.json`, 'utf8');
  vi.stubGlobal('fetch', async () => new Response(body));
  const router = await aggregator.findRouters({ from, target: LOFI, amount, byAmountIn: true, providers: ['CETUS'] });
  return router!;
}

// Без сети объекты не разрешить: подставляем версии сами. Команды остаются теми, что собрал модуль.
function resolveOffline(tx: Transaction) {
  const digest = '11111111111111111111111111111111';
  tx.setGasPrice(1000);
  tx.setGasBudget(50_000_000);
  tx.setGasPayment([{ objectId: '0x5', version: '1', digest }]);
  tx.setExpiration({ None: true });
  tx.addBuildPlugin(async (data, _options, next) => {
    data.inputs = data.inputs.map((input) =>
      input.UnresolvedObject
        ? Inputs.SharedObjectRef({ objectId: input.UnresolvedObject.objectId, initialSharedVersion: 1, mutable: true })
        : input,
    );
    await next();
  });
}

test('транзакция из записанного маршрута собирается и подписывается одноразовым ключом', async () => {
  const keypair = Ed25519Keypair.generate();
  const router = await recorded('sui-lofi', '0x2::sui::SUI', 100_000_000_000n);
  const tx = await buildRouteTx(aggregator, { router, sender: keypair.toSuiAddress() });
  resolveOffline(tx);
  const bytes = await tx.build();

  const { commands } = tx.getData();
  expect(commands[0]?.$kind).toBe('SplitCoins');
  expect(commands.some((c) => c.MoveCall?.module === 'cetus' && c.MoveCall.function === 'swap')).toBe(true);
  expect(commands.at(-1)?.$kind).toBe('TransferObjects');

  const { signature } = await keypair.signTransaction(bytes);
  expect(await isValidTransactionSignature(bytes, signature, { offline: true, address: keypair.toSuiAddress() })).toBe(true);
});

test('вход в USDC берётся из монет отправителя, а не из газа', async () => {
  const router = await recorded('usdc-lofi', USDC, 100_000_000n);
  const tx = await buildRouteTx(aggregator, { router, sender: Ed25519Keypair.generate().toSuiAddress() });

  const { commands } = tx.getData();
  expect(commands[0]?.$Intent).toMatchObject({ name: 'CoinWithBalance', data: { balance: 100_000_000n, type: USDC } });
  expect(commands.some((c) => c.$kind === 'SplitCoins')).toBe(false);
});

// min-out считает контракт из котировки выхода и проскальзывания в миллионных долях: проверяем оба аргумента.
test.each([
  [undefined, 10_000n],
  [0.5, 5_000n],
  [2.5, 25_000n],
])('сумма входа и min-out в аргументах команд, slippagePct %s', async (slippagePct, ppm) => {
  const router = await recorded('sui-lofi', '0x2::sui::SUI', 100_000_000_000n);
  const tx = await buildRouteTx(aggregator, { router, sender: Ed25519Keypair.generate().toSuiAddress(), slippagePct });

  const { commands, inputs } = tx.getData();
  const u64 = (arg: object | undefined) => BigInt(bcs.u64().fromBase64(inputs[(arg as { Input: number }).Input]!.Pure!.bytes));
  expect(u64(commands[0]?.SplitCoins?.amounts[0])).toBe(100_000_000_000n);

  // new_swap_context_v3(quoteId, maxIn, quoteIn, quoteOut, slippage, coin, feeRate, feeRecipient)
  const args = commands.find((c) => c.MoveCall?.function === 'new_swap_context_v3')!.MoveCall!.arguments;
  expect([u64(args[2]), u64(args[3]), u64(args[4])]).toEqual([100_000_000_000n, BigInt(router.amountOut.toString()), ppm]);
});

test('комиссии всех пулов маршрута — списком, в процентах', async () => {
  const router = await recorded('usdc-lofi', USDC, 100_000_000n);
  const pools = routePools(router);
  expect(pools.map((p) => [p.dex, p.feePct])).toEqual([['CETUS', 0.01], ['CETUS', 0.05], ['CETUS', 0.05], ['CETUS', 0.25]]);
  expect(pools.map((p) => p.pool)).toEqual(router.paths.map((p) => p.id));
});

test('в чужой транзакции своп идёт после её команд, монета остаётся вызывающему (для guard)', async () => {
  const router = await recorded('sui-lofi', '0x2::sui::SUI', 100_000_000_000n);
  const tx = new Transaction();
  tx.moveCall({ target: '0x1::guard::open' });
  const coin = await appendSwap(tx, aggregator, { router });

  const { commands } = tx.getData();
  expect(commands[0]?.MoveCall?.function).toBe('open');
  expect(commands.some((c) => c.$kind === 'TransferObjects')).toBe(false);
  expect(coin).toBeDefined();
});
