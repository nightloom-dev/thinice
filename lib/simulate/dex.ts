// Общее для сборщиков очереди: что каждый DEX получает и что отдаёт. Новый DEX — файл и строка в queue.ts.
import type { Transaction } from "@mysten/sui/transactions";
import { normalizeStructTag, normalizeSuiAddress, SUI_TYPE_ARG } from "@mysten/sui/utils";
import type { SuiReader } from "../../src/contracts/sui.ts";

export const SUI = normalizeStructTag(SUI_TYPE_ARG);
/** Отправитель без баланса: SUI на покупку берётся из GasCoin (SPEC §1.2). */
export const SENDER = normalizeSuiAddress("0x7417");

/** package — последняя версия: старые пул отклоняет. types — все параметры типа пула, первые два — монеты. */
export interface Pool { package: string; id: string; a: string; b: string; types: string[] }
export interface Trade { coin: string; buyMist: bigint; ids: string[]; sold: bigint }
type Left =
  | { ok: true; leftSui: string; curveSui: bigint; checkpoint: number }
  | { ok: false; error: string | null };

/** Крайние sqrt_price протокола CLMM: шаг идёт без ограничения по цене. */
export const sqrtPriceLimit = (a2b: boolean) => (a2b ? 4295048016n : 79226673515401279992447579055n);
/** Те же края на единицу внутрь: для DEX, которые сами крайние значения не принимают (Bluefin — abort 1009). */
export const innerSqrtPriceLimit = (a2b: boolean) => sqrtPriceLimit(a2b) + (a2b ? 1n : -1n);

export interface Dex {
  name: string;
  package: string;
  prove(sui: SuiReader, pool: Pool, trade: Trade): Promise<Left>;
}

/**
 * Продажи впереди сначала возвращают цену, поднятую нашей покупкой. Продали больше, чем мы купили, — наша
 * продажа идёт с глубины sold − bought: S(sold) − S(sold − bought). Меньше — остаток покупки продаём по пути
 * назад к исходной цене (сколько он стоил, минус комиссия продажи), остальное — S(sold).
 */
export function queueOnCurve(sold: bigint, [bought, all, deeper, cost, fee]: bigint[]) {
  return sold >= bought! ? all! - deeper! : all! + (cost! * cost!) / (cost! + fee!);
}

/** Монеты продавцов, слитые в одну: от неё отделяем ровно то, что продаём впереди себя. */
export function sellerCoin(tx: Transaction, ids: string[], sold: bigint) {
  const [first, ...rest] = ids.map((id) => tx.object(id));
  if (rest.length) tx.mergeCoins(first!, rest);
  return tx.splitCoins(first!, [sold])[0]!;
}
