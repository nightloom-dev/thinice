import { USDC } from "../../src/contracts/network.ts";
import type { Quoter } from "../../src/contracts/market.ts";

export const entryQuote = (quoter: Quoter, coinType: string, amountUsd: number) =>
  quoter.quote(USDC.type, coinType, BigInt(Math.round(amountUsd * 10 ** USDC.decimals)));

export const sellUsd = (quoter: Quoter, coinType: string) => async (tokens: bigint): Promise<number | null> => {
  if (tokens === 0n) return 0;
  const quote = await quoter.quote(coinType, USDC.type, tokens);
  return quote && Number(quote.amountOut) / 10 ** USDC.decimals;
};

/** Router noise must not make it negative. */
export async function queueQuoteUsd(sell: ReturnType<typeof sellUsd>, ahead: bigint, q: bigint): Promise<number | null> {
  const [before, after] = await Promise.all([sell(ahead), sell(ahead + q)]);
  return before === null || after === null ? null : Math.max(0, after - before);
}
