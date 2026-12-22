// For the CLMMs whose flash_swap returns balances: Cetus, Bluefin and Momentum.
import { Transaction, type TransactionArgument, type TransactionResult } from "@mysten/sui/transactions";
import { bcs } from "@mysten/sui/bcs";
import type { SuiReader } from "../../src/contracts/sui.ts";
import { queueOnCurve, sellerCoin, SENDER, SUI, type Dex, type Pool, type Trade } from "./dex.ts";

export interface Clmm {
  name: string;
  /** First version of the package: types are named after it. */
  package: string;
  config?: string;
  module?: string;
  limit(a2b: boolean): bigint;
  /** shared is [config, pool] or [pool]. */
  flashSwap(tx: Transaction, shared: TransactionArgument[], rest: TransactionArgument[]): TransactionArgument[];
  /** If not [...shared, balanceA, balanceB, receipt]. */
  repay?(tx: Transaction, shared: TransactionArgument[], balances: TransactionArgument[],
    receipt: TransactionArgument): TransactionArgument[];
  /** The pool rejects a quote for zero: ask for one unit, queueOnCurve doesn't read it. */
  nonZero?: boolean;
  quote(tx: Transaction, pool: Pool, a2b: boolean, byInput: boolean, amount: TransactionArgument): TransactionResult;
  getters: { out: string; in: string; fees: string[] };
  costHasFee: boolean;
}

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
  // The pool returns an empty balance on the input side and expects an empty one for the output in repay.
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
  // The cost of the first Q − X coins; zero when X >= Q, since the pool can't give X − Q coins beyond its reserve.
  const atLeast = tx.moveCall({ target: "0x1::u64::max", arguments: [bought, tx.pure.u64(sold)] });
  const unmatched = tx.moveCall({ target: "0x1::u64::diff", arguments: [atLeast, tx.pure.u64(sold)] });
  const back = quote(SUI, false, atLeastOne(unmatched));
  read(clmm.getters.in, back);
  for (const fee of clmm.getters.fees) read(fee, back);
  return commands;
}

/** result is the command with the SUI from our sale, curve are the quotes before the swaps. */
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
