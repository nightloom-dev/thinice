// Общее для сборщиков очереди: что каждый DEX получает и что отдаёт. Новый DEX — файл и строка в queue.ts.
import { normalizeStructTag, normalizeSuiAddress, SUI_TYPE_ARG } from "@mysten/sui/utils";
import type { SuiReader } from "../../src/contracts/sui.ts";

export const SUI = normalizeStructTag(SUI_TYPE_ARG);
/** Отправитель без баланса: SUI на покупку берётся из GasCoin (SPEC §1.2). */
export const SENDER = normalizeSuiAddress("0x7417");

/** package — последняя версия: старые пул отклоняет. types — все параметры типа пула, первые два — монеты. */
export interface Pool { package: string; id: string; a: string; b: string; types: string[] }
export interface Trade { coin: string; buyMist: bigint; ids: string[]; sold: bigint }
export type Left =
  | { ok: true; leftSui: string; curveSui: bigint; checkpoint: number }
  | { ok: false; error: string | null };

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
