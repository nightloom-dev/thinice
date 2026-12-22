// Сборщик для пулов Cetus CLMM: шаг flash_swap → repay_flash_swap (SPEC §6.4).
import { Transaction, type TransactionArgument, type TransactionResult } from "@mysten/sui/transactions";
import { bcs } from "@mysten/sui/bcs";
import type { SuiReader } from "../../src/contracts/sui.ts";
import { queueOnCurve, SENDER, SUI, type Dex, type Pool, type Trade } from "./dex.ts";

const PACKAGE = "0x1eabed72c53feb3805120a081dc15963c204dc8d091542592abaf7a35689b2fb";
const GLOBAL_CONFIG = "0xdaa46292632c3c4d8f31f23ea0f9b36a28ff3677e9684980e4438403a67a3d8f";

/** Отдаёт balance монеты `from` целиком и получает balance другой монеты пула. */
function swapBalance(tx: Transaction, pool: Pool, from: string, balance: TransactionResult) {
  const a2b = from === pool.a;
  const to = a2b ? pool.b : pool.a;
  const shared = () => [tx.object(GLOBAL_CONFIG), tx.object(pool.id)];
  const amount = tx.moveCall({ target: "0x2::balance::value", typeArguments: [from], arguments: [balance] });
  const swap = tx.moveCall({
    target: `${pool.package}::pool::flash_swap`,
    typeArguments: [pool.a, pool.b],
    arguments: [...shared(), tx.pure.bool(a2b), tx.pure.bool(true), amount,
      // Крайние sqrt_price протокола CLMM: шаг идёт без ограничения по цене.
      tx.pure.u128(a2b ? 4295048016n : 79226673515401279992447579055n), tx.object.clock()],
  });
  const [outA, outB, receipt] = [swap[0]!, swap[1]!, swap[2]!];
  // Со стороны входа пул отдаёт пустой balance, а за выход ждёт пустой в repay.
  tx.moveCall({ target: "0x2::balance::destroy_zero", typeArguments: [from], arguments: [a2b ? outA : outB] });
  const zero = tx.moveCall({ target: "0x2::balance::zero", typeArguments: [to] });
  tx.moveCall({
    target: `${pool.package}::pool::repay_flash_swap`,
    typeArguments: [pool.a, pool.b],
    arguments: [...shared(), a2b ? balance : zero, a2b ? zero : balance, receipt],
  });
  return (a2b ? outB : outA) as unknown as TransactionResult;
}

/**
 * Наш остаток по кривой этого же пула до всех сделок: купили на buyMist, впереди продали sold (ADR-0017).
 * Возвращает номера команд, чьи возвраты разбирает queueOnCurve.
 */
function curveQuotes(tx: Transaction, pool: Pool, coin: string, buyMist: bigint, sold: bigint) {
  const quote = (from: string, byInput: boolean, amount: TransactionArgument) => tx.moveCall({
    target: `${pool.package}::pool::calculate_swap_result`,
    typeArguments: [pool.a, pool.b],
    arguments: [tx.object(pool.id), tx.pure.bool(from === pool.a), tx.pure.bool(byInput), amount],
  });
  const commands: number[] = [];
  const read = (field: string, of: TransactionResult) => {
    commands.push(tx.getData().commands.length);
    return tx.moveCall({ target: `${pool.package}::pool::calculated_swap_result_${field}`, arguments: [of] });
  };
  const bought = read("amount_out", quote(SUI, true, tx.pure.u64(buyMist)));
  const rest = tx.moveCall({ target: "0x1::u64::diff", arguments: [bought, tx.pure.u64(sold)] });
  read("amount_out", quote(coin, true, tx.pure.u64(sold)));
  read("amount_out", quote(coin, true, rest));
  // Сколько стоили первые Q − X монет покупки; при X >= Q — ноль: пул не отдаст X − Q монет, больше своего запаса.
  const atLeast = tx.moveCall({ target: "0x1::u64::max", arguments: [bought, tx.pure.u64(sold)] });
  const unmatched = tx.moveCall({ target: "0x1::u64::diff", arguments: [atLeast, tx.pure.u64(sold)] });
  const back = quote(SUI, false, unmatched);
  read("amount_in", back);
  read("fee_amount", back);
  return commands;
}

/** Транзакция из трёх свопов; result — номер команды с SUI от нашей продажи, curve — команды котировок до них. */
function queue(pool: Pool, { coin, buyMist, ids, sold }: Trade) {
  const tx = new Transaction();
  const curve = curveQuotes(tx, pool, coin, buyMist, sold);
  const [paid] = tx.splitCoins(tx.gas, [buyMist]);
  const spend = tx.moveCall({ target: "0x2::coin::into_balance", typeArguments: [SUI], arguments: [paid!] });
  const bought = swapBalance(tx, pool, SUI, spend);

  const [first, ...rest] = ids.map((id) => tx.object(id));
  if (rest.length) tx.mergeCoins(first!, rest);
  const [part] = tx.splitCoins(first!, [sold]);
  const dumped = tx.moveCall({ target: "0x2::coin::into_balance", typeArguments: [coin], arguments: [part!] });
  const theirs = swapBalance(tx, pool, coin, dumped);

  const ours = swapBalance(tx, pool, coin, bought);
  const result = tx.getData().commands.length;
  tx.moveCall({ target: "0x2::balance::value", typeArguments: [SUI], arguments: [ours] });
  const back = [theirs, ours].map((balance) =>
    tx.moveCall({ target: "0x2::coin::from_balance", typeArguments: [SUI], arguments: [balance] }),
  );
  tx.mergeCoins(tx.gas, back);
  return { tx, result, curve };
}

async function prove(sui: SuiReader, pool: Pool, trade: Trade) {
  const { tx, result, curve } = queue(pool, trade);
  const simulation = await sui.simulate(tx, { sender: SENDER, checksEnabled: false });
  if (!simulation.ok) return { ok: false as const, error: simulation.error };
  const u64 = (command: number) => bcs.u64().parse(simulation.returnValues[command]![0]!);
  return {
    ok: true as const,
    leftSui: u64(result),
    curveSui: queueOnCurve(trade.sold, curve.map((command) => BigInt(u64(command)))),
    checkpoint: simulation.checkpoint,
  };
}

/** package — первая версия пакета: по ней называются типы. */
export const cetus: Dex = { name: "Cetus", package: PACKAGE, prove };
