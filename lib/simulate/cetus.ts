// Пулы Cetus CLMM: пул по id и шаг flash_swap → repay_flash_swap (SPEC §6.4).
import type { Transaction, TransactionResult } from "@mysten/sui/transactions";
import { normalizeStructTag, parseStructTag, SUI_TYPE_ARG } from "@mysten/sui/utils";
import type { SuiReader } from "../../src/contracts/sui.ts";

/** Первая версия пакета: по ней называются типы. Вызывать надо последнюю — старые пул отклоняет. */
const PACKAGE = "0x1eabed72c53feb3805120a081dc15963c204dc8d091542592abaf7a35689b2fb";
const GLOBAL_CONFIG = "0xdaa46292632c3c4d8f31f23ea0f9b36a28ff3677e9684980e4438403a67a3d8f";

export const SUI = normalizeStructTag(SUI_TYPE_ARG);

export interface CetusPool { package: string; id: string; a: string; b: string }

interface PoolData {
  packageVersions: { nodes: { address: string }[] };
  object: { asMoveObject: { contents: { type: { repr: string } } } | null } | null;
}

const POOL = `query ($package: SuiAddress!, $pool: SuiAddress!) {
  packageVersions(address: $package, last: 1) { nodes { address } }
  object(address: $pool) { asMoveObject { contents { type { repr } } } }
}`;

/** Пул по id; null — это не пул Cetus. */
export async function getPool(sui: SuiReader, id: string): Promise<CetusPool | null> {
  const data = await sui.query<PoolData>(POOL, { package: PACKAGE, pool: id });
  const repr = data.object?.asMoveObject?.contents.type.repr;
  if (!repr?.startsWith(`${PACKAGE}::pool::Pool<`)) return null;
  const [a, b] = parseStructTag(repr).typeParams.map((t) => normalizeStructTag(t));
  return { package: data.packageVersions.nodes[0]!.address, id, a: a!, b: b! };
}

/** Отдаёт balance монеты `from` целиком и получает balance другой монеты пула. */
export function swapBalance(tx: Transaction, pool: CetusPool, from: string, balance: TransactionResult) {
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
