// Общий сборщик для CLMM, чей flash_swap отдаёт balance: Cetus, Bluefin и Momentum (SPEC §6.4).
import { Transaction, type TransactionArgument, type TransactionResult } from "@mysten/sui/transactions";
import { bcs } from "@mysten/sui/bcs";
import type { SuiReader } from "../../src/contracts/sui.ts";
import { queueOnCurve, sellerCoin, SENDER, SUI, type Dex, type Pool, type Trade } from "./dex.ts";

/** Чем пулы этих DEX отличаются друг от друга. */
export interface Clmm {
  name: string;
  /** Первая версия пакета: по ней называются типы. */
  package: string;
  /** Общий объект настроек, идёт перед пулом; у Momentum его нет. */
  config?: string;
  /** Модуль пакета с flash_swap, repay_flash_swap и геттерами; по умолчанию pool. */
  module?: string;
  /** Крайний sqrt_price для шага a2b или b2a. */
  limit(a2b: boolean): bigint;
  /** Порядок объектов и clock у flash_swap у каждого свой; shared — [config, pool] или [pool]. */
  flashSwap(tx: Transaction, shared: TransactionArgument[], rest: TransactionArgument[]): TransactionArgument[];
  /** Аргументы repay_flash_swap, если они не [...shared, balanceA, balanceB, receipt]. */
  repay?(tx: Transaction, shared: TransactionArgument[], balances: TransactionArgument[],
    receipt: TransactionArgument): TransactionArgument[];
  /** true — пул отклоняет котировку пустого объёма: вместо нуля берём единицу, queueOnCurve её не читает. */
  nonZero?: boolean;
  quote(tx: Transaction, pool: Pool, a2b: boolean, byInput: boolean, amount: TransactionArgument): TransactionResult;
  /** Функции пакета, читающие результат котировки. */
  getters: { out: string; in: string; fees: string[] };
  /** true — вход котировки «под точный выход» уже включает комиссию. */
  costHasFee: boolean;
}

/** Отдаёт balance монеты `from` целиком и получает balance другой монеты пула. */
function swapBalance(tx: Transaction, clmm: Clmm, pool: Pool, from: string, balance: TransactionResult) {
  const a2b = from === pool.a;
  const to = a2b ? pool.b : pool.a;
  const shared = () => [...(clmm.config ? [tx.object(clmm.config)] : []), tx.object(pool.id)];
  const module = `${pool.package}::${clmm.module ?? "pool"}`;
  const amount = tx.moveCall({ target: "0x2::balance::value", typeArguments: [from], arguments: [balance] });
  const swap = tx.moveCall({
    target: `${module}::flash_swap`,
    typeArguments: [pool.a, pool.b],
    arguments: clmm.flashSwap(tx, shared(), [tx.pure.bool(a2b), tx.pure.bool(true), amount, tx.pure.u128(clmm.limit(a2b))]),
  });
  const [outA, outB, receipt] = [swap[0]!, swap[1]!, swap[2]!];
  // Со стороны входа пул отдаёт пустой balance, а за выход ждёт пустой в repay.
  tx.moveCall({ target: "0x2::balance::destroy_zero", typeArguments: [from], arguments: [a2b ? outA : outB] });
  const zero = tx.moveCall({ target: "0x2::balance::zero", typeArguments: [to] });
  const balances = [a2b ? balance : zero, a2b ? zero : balance];
  tx.moveCall({
    target: `${module}::repay_flash_swap`,
    typeArguments: [pool.a, pool.b],
    arguments: clmm.repay?.(tx, shared(), balances, receipt!) ?? [...shared(), ...balances, receipt!],
  });
  return (a2b ? outB : outA) as unknown as TransactionResult;
}

/**
 * Наш остаток по кривой этого же пула до всех сделок: купили на buyMist, впереди продали sold (ADR-0017).
 * Возвращает номера команд, чьи возвраты разбирает queueOnCurve.
 */
function curveQuotes(tx: Transaction, clmm: Clmm, pool: Pool, coin: string, buyMist: bigint, sold: bigint) {
  const quote = (from: string, byInput: boolean, amount: TransactionArgument) =>
    clmm.quote(tx, pool, from === pool.a, byInput, amount);
  const commands: number[] = [];
  const read = (getter: string, of: TransactionResult) => {
    commands.push(tx.getData().commands.length);
    return tx.moveCall({ target: `${pool.package}::${clmm.module ?? "pool"}::${getter}`, arguments: [of] });
  };
  const atLeastOne = (x: TransactionArgument) =>
    clmm.nonZero ? tx.moveCall({ target: "0x1::u64::max", arguments: [x, tx.pure.u64(1)] }) : x;
  const bought = read(clmm.getters.out, quote(SUI, true, tx.pure.u64(buyMist)));
  const rest = tx.moveCall({ target: "0x1::u64::diff", arguments: [bought, tx.pure.u64(sold)] });
  read(clmm.getters.out, quote(coin, true, tx.pure.u64(sold)));
  read(clmm.getters.out, quote(coin, true, atLeastOne(rest)));
  // Сколько стоили первые Q − X монет покупки; при X >= Q — ноль: пул не отдаст X − Q монет, больше своего запаса.
  const atLeast = tx.moveCall({ target: "0x1::u64::max", arguments: [bought, tx.pure.u64(sold)] });
  const unmatched = tx.moveCall({ target: "0x1::u64::diff", arguments: [atLeast, tx.pure.u64(sold)] });
  const back = quote(SUI, false, atLeastOne(unmatched));
  read(clmm.getters.in, back);
  for (const fee of clmm.getters.fees) read(fee, back);
  return commands;
}

/** Транзакция из трёх свопов; result — номер команды с SUI от нашей продажи, curve — команды котировок до них. */
function queue(clmm: Clmm, pool: Pool, { coin, buyMist, ids, sold }: Trade) {
  const tx = new Transaction();
  const curve = curveQuotes(tx, clmm, pool, coin, buyMist, sold);
  const [paid] = tx.splitCoins(tx.gas, [buyMist]);
  const spend = tx.moveCall({ target: "0x2::coin::into_balance", typeArguments: [SUI], arguments: [paid!] });
  const bought = swapBalance(tx, clmm, pool, SUI, spend);

  const dumped = tx.moveCall({ target: "0x2::coin::into_balance", typeArguments: [coin], arguments: [sellerCoin(tx, ids, sold)] });
  const theirs = swapBalance(tx, clmm, pool, coin, dumped);

  const ours = swapBalance(tx, clmm, pool, coin, bought);
  const result = tx.getData().commands.length;
  tx.moveCall({ target: "0x2::balance::value", typeArguments: [SUI], arguments: [ours] });
  const back = [theirs, ours].map((balance) =>
    tx.moveCall({ target: "0x2::coin::from_balance", typeArguments: [SUI], arguments: [balance] }),
  );
  tx.mergeCoins(tx.gas, back);
  return { tx, result, curve };
}

async function prove(sui: SuiReader, clmm: Clmm, pool: Pool, trade: Trade) {
  const { tx, result, curve } = queue(clmm, pool, trade);
  const simulation = await sui.simulate(tx, { sender: SENDER, checksEnabled: false });
  if (!simulation.ok) return { ok: false as const, error: simulation.error };
  const u64 = (command: number) => bcs.u64().parse(simulation.returnValues[command]![0]!);
  const quoted = curve.map((command) => BigInt(u64(command)));
  // Комиссия покупки может читаться частями: долю LP и долю протокола Bluefin и Momentum отдают отдельно.
  const fee = quoted.splice(4).reduce((sum, part) => sum + part, 0n);
  if (clmm.costHasFee) quoted[3] = quoted[3]! - fee;
  quoted.push(fee);
  return {
    ok: true as const,
    leftSui: u64(result),
    curveSui: queueOnCurve(trade.sold, quoted),
    checkpoint: simulation.checkpoint,
  };
}

export const balanceDex = (clmm: Clmm): Dex => ({
  name: clmm.name,
  package: clmm.package,
  prove: (sui, pool, trade) => prove(sui, clmm, pool, trade),
});
