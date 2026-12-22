// Сборщик для пулов Turbos CLMM: flash_swap → repay_flash_swap монетами (SPEC §6.4).
import { bcs } from "@mysten/sui/bcs";
import { Transaction, type TransactionResult } from "@mysten/sui/transactions";
import type { SuiReader } from "../../src/contracts/sui.ts";
import { queueOnCurve, SENDER, SUI, type Dex, type Pool, type Trade } from "./dex.ts";

/** Первая версия пакета: по ней называются типы. */
const PACKAGE = "0x91bfbc386a41afcfd9b2533058d7e915a1d3829089cc268ff4333d54d6339ca1";
const VERSIONED = "0xf1cf0e81048df168ebeb1b8030fad24b3e0b53ae827c25053fff0779c1445b6f";

/** Крайние sqrt_price протокола CLMM: шаг идёт без ограничения по цене. */
const limit = (a2b: boolean) => (a2b ? 4295048016n : 79226673515401279992447579055n);

/** Что возвращает pool_fetcher::compute_swap_result. Читается только из ответа: из PTB поля не достать. */
const SwapState = bcs.struct("ComputeSwapState", {
  amountA: bcs.u128(),
  amountB: bcs.u128(),
  amountSpecifiedRemaining: bcs.u128(),
  amountCalculated: bcs.u128(),
  sqrtPrice: bcs.u128(),
  tickCurrentIndex: bcs.u32(),
  feeGrowthGlobal: bcs.u128(),
  protocolFee: bcs.u128(),
  liquidity: bcs.u128(),
  feeAmount: bcs.u128(),
});

/** Котировка на текущем состоянии пула, пул не меняет. */
function quote(tx: Transaction, pool: Pool, from: string, byInput: boolean, amount: bigint) {
  const a2b = from === pool.a;
  const command = tx.getData().commands.length;
  tx.moveCall({
    target: `${pool.package}::pool_fetcher::compute_swap_result`,
    typeArguments: pool.types,
    arguments: [tx.object(pool.id), tx.pure.bool(a2b), tx.pure.u128(amount), tx.pure.bool(byInput),
      tx.pure.u128(limit(a2b)), tx.object.clock(), tx.object(VERSIONED)],
  });
  return command;
}

/** Отдаёт монету `from` целиком и получает другую монету пула. */
function swapCoin(tx: Transaction, pool: Pool, from: string, coin: TransactionResult) {
  const a2b = from === pool.a;
  const to = a2b ? pool.b : pool.a;
  const value = tx.moveCall({ target: "0x2::coin::value", typeArguments: [from], arguments: [coin] });
  const amount = tx.moveCall({ target: `${pool.package}::math_u128::from_lo_hi`, arguments: [value, tx.pure.u64(0)] });
  const swap = tx.moveCall({
    target: `${pool.package}::pool::flash_swap`,
    typeArguments: pool.types,
    arguments: [tx.object(pool.id), tx.pure.address(SENDER), tx.pure.bool(a2b), amount, tx.pure.bool(true),
      tx.pure.u128(limit(a2b)), tx.object.clock(), tx.object(VERSIONED)],
  });
  const [outA, outB, receipt] = [swap[0]!, swap[1]!, swap[2]!];
  // Со стороны входа пул отдаёт пустую монету, а за выход ждёт пустую в repay.
  tx.moveCall({ target: "0x2::coin::destroy_zero", typeArguments: [from], arguments: [a2b ? outA : outB] });
  const zero = tx.moveCall({ target: "0x2::coin::zero", typeArguments: [to] });
  tx.moveCall({
    target: `${pool.package}::pool::repay_flash_swap`,
    typeArguments: pool.types,
    arguments: [tx.object(pool.id), a2b ? coin : zero, a2b ? zero : coin, receipt, tx.object(VERSIONED)],
  });
  return (a2b ? outB : outA) as unknown as TransactionResult;
}

/**
 * Котировки нашей покупки и, если уже известно, сколько купим, — кривой (ADR-0017); затем три свопа.
 * Пустые объёмы не котируем: пул их отклоняет, а queueOnCurve их и не читает.
 */
function queue(pool: Pool, { coin, buyMist, ids, sold }: Trade, bought: bigint) {
  const tx = new Transaction();
  const buy = quote(tx, pool, SUI, true, buyMist);
  const all = quote(tx, pool, coin, true, sold);
  const deeper = sold > bought ? quote(tx, pool, coin, true, sold - bought) : null;
  const back = bought > sold ? quote(tx, pool, SUI, false, bought - sold) : null;

  const [paid] = tx.splitCoins(tx.gas, [buyMist]);
  const ourCoin = swapCoin(tx, pool, SUI, paid as unknown as TransactionResult);
  const [first, ...rest] = ids.map((id) => tx.object(id));
  if (rest.length) tx.mergeCoins(first!, rest);
  const [part] = tx.splitCoins(first!, [sold]);
  const theirs = swapCoin(tx, pool, coin, part as unknown as TransactionResult);
  const ours = swapCoin(tx, pool, coin, ourCoin);
  const result = tx.getData().commands.length;
  tx.moveCall({ target: "0x2::coin::value", typeArguments: [SUI], arguments: [ours] });
  tx.mergeCoins(tx.gas, [theirs, ours]);
  return { tx, buy, all, deeper, back, result };
}

/**
 * Купленное из PTB в котировки кривой не передать, поэтому сначала спрашиваем его отдельной симуляцией.
 * Основная транзакция котирует покупку ещё раз: совпало — все числа сняты с одного состояния пула.
 */
async function prove(sui: SuiReader, pool: Pool, trade: Trade) {
  const simulate = (tx: Transaction) => sui.simulate(tx, { sender: SENDER, checksEnabled: false });
  const tokens = (state: typeof SwapState.$inferType) => BigInt(pool.a === SUI ? state.amountB : state.amountA);
  let error: string | null = "the pool keeps changing, try again";
  // Одна повторная попытка: между двумя запросами в пуле могла пройти сделка.
  for (let attempt = 0; attempt < 2; attempt++) {
    const probe = new Transaction();
    quote(probe, pool, SUI, true, trade.buyMist);
    const first = await simulate(probe);
    if (!first.ok) return { ok: false as const, error: first.error };
    const bought = tokens(SwapState.parse(first.returnValues[0]![0]!));

    const { tx, buy, all, deeper, back, result } = queue(pool, trade, bought);
    const simulation = await simulate(tx);
    if (!simulation.ok) {
      error = simulation.error;
      continue;
    }
    const state = (command: number) => SwapState.parse(simulation.returnValues[command]![0]!);
    if (tokens(state(buy)) !== bought) continue;
    // SUI в котировке — выручка от продажи монет или, для покупки под точный выход, её цена вместе с комиссией.
    const inSui = (s: typeof SwapState.$inferType) => BigInt(pool.a === SUI ? s.amountA : s.amountB);
    const received = (command: number | null) => (command === null ? 0n : inSui(state(command)));
    const fee = back === null ? 0n : BigInt(state(back).feeAmount);
    const cost = received(back) - fee;
    return {
      ok: true as const,
      leftSui: bcs.u64().parse(simulation.returnValues[result]![0]!),
      curveSui: queueOnCurve(trade.sold, [bought, received(all), received(deeper), cost, fee]),
      checkpoint: simulation.checkpoint,
    };
  }
  return { ok: false as const, error };
}

export const turbos: Dex = { name: "Turbos", package: PACKAGE, prove };
