// Точные котировки очереди, SPEC §6.2: общие для /api/stress и полного расчёта.
import { USDC } from "../../src/contracts/network.ts";
import type { Quoter } from "../../src/contracts/market.ts";

/** Покупка на `amountUsd`: сколько монет Q получит вошедший. */
export const entryQuote = (quoter: Quoter, coinType: string, amountUsd: number) =>
  quoter.quote(USDC.type, coinType, BigInt(Math.round(amountUsd * 10 ** USDC.decimals)));

/** S(tokens) в долларах; null — маршрута продажи нет. */
export const sellUsd = (quoter: Quoter, coinType: string) => async (tokens: bigint): Promise<number | null> => {
  if (tokens === 0n) return 0;
  const quote = await quoter.quote(coinType, USDC.type, tokens);
  return quote && Number(quote.amountOut) / 10 ** USDC.decimals;
};

/** S(X + Q) − S(X). Шум маршрутизатора не должен давать отрицательную сумму. */
export async function queueQuoteUsd(sell: ReturnType<typeof sellUsd>, ahead: bigint, q: bigint): Promise<number | null> {
  const [before, after] = await Promise.all([sell(ahead), sell(ahead + q)]);
  return before === null || after === null ? null : Math.max(0, after - before);
}
