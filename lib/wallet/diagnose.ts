// Чистые диагнозы прошлых сделок. SPEC §11.2; contracts/wallet.md. Тильт и переплата за пул — отдельные задачи.
import type { Candle } from '../../src/contracts/market.ts';
import type { EntryTimingFn } from '../../src/contracts/liquidity.ts';
import type { Diagnosis } from '../../src/contracts/wallet.ts';
import { HOUR_MS, THIN_ICE_PCT } from '../thresholds.ts';
import type { Trade } from './history.ts';

const found = (trade: Trade, kind: Diagnosis['kind'], costUsd: number): Diagnosis =>
  ({ kind, digest: trade.digest, at: trade.at, symbol: trade.token.symbol, costUsd, estimate: false });

/** Покупка сдвинула цену пула на порог и больше. Сдвиг — отношение, доллары для него не нужны. */
export const movedThePrice = ({ side, price }: Trade): boolean =>
  side === 'buy' && price !== null && (price.after - price.before) * 100 >= THIN_ICE_PCT * price.before;

/** amountUsd — сколько потрачено на покупку (A). */
export function thinIce(trade: Trade, amountUsd: number): Diagnosis | null {
  if (!movedThePrice(trade)) return null;
  return found(trade, 'thin_ice', amountUsd * (1 - Math.sqrt(trade.price!.before / trade.price!.after)));
}

export interface Entry {
  amountUsd: number;
  priceUsd: number;          // P(вход): средняя цена исполнения
  priceBeforeUsd: number;    // цена до сделки (ADR-0013); не Cetus — цена исполнения
  candles: Candle[];         // часовые, монеты сделки, в USD
}

/** Покупка на пике, цена ошибки — падение за следующие 24 часа. Нет свечей — нет диагноза. */
export function fomo(trade: Trade, e: Entry, entryTiming: EntryTimingFn, now: number): Diagnosis | null {
  const at = Date.parse(trade.at);
  const end = at + 24 * HOUR_MS;
  if (trade.side !== 'buy' || end > now) return null;
  if (entryTiming(e.candles, trade.at, e.priceBeforeUsd).check.status !== 'warn') return null;
  const later = lastClosed(e.candles, end);
  // Час, закрывшийся ещё до сделки, ничего не говорит о том, что было после неё.
  if (!later || Date.parse(later.at) + HOUR_MS <= at) return null;
  return found(trade, 'fomo', e.amountUsd * Math.max(0, 1 - later.close / e.priceUsd));
}

/** Последний час, закрывшийся к моменту `time`. */
export function lastClosed(candles: Candle[], time: number): Candle | undefined {
  return candles
    .filter((c) => Date.parse(c.at) + HOUR_MS <= time)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .at(-1);
}

/** Итог ошибок: у сделки с несколькими диагнозами — самый дорогой, а не сумма. */
export function mistakesUsd(diagnoses: Diagnosis[]): number {
  const worst = new Map<string, number>();
  for (const { digest, costUsd } of diagnoses) worst.set(digest, Math.max(costUsd, worst.get(digest) ?? 0));
  return [...worst.values()].reduce((sum, cost) => sum + cost, 0);
}
