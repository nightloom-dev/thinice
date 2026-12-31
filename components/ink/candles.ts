import { HOUR_MS } from '../../lib/thresholds.ts';
import type { Candle } from '../../src/contracts';

/** Without candles prices are percentages of the start. atMost: an upper bound, so round up. */
export function start(candles: Candle[] | undefined) {
  const close = candles?.at(-1)?.close;
  const p0 = close ?? 100;
  const price = (p: number, atMost?: boolean) => {
    if (close !== undefined) return `$${p.toLocaleString('en-US', { maximumSignificantDigits: 4, roundingMode: atMost ? 'ceil' : 'halfExpand' })}`;
    const change = atMost ? Math.ceil((p - p0) * 10) / 10 : p - p0;
    return `${change > 0 ? '+' : change < 0 ? '−' : ''}${Math.abs(change).toFixed(1)}%`;
  };
  return { p0, price };
}

/**
 * One candle for each of the last `hours` up to `at`. The source skips hours without trades: the price held then.
 * Hours before the first candle stay out, their price is unknown.
 */
export function byHour(candles: Candle[], hours: number, at: string): Candle[] {
  const hourOf = (time: string) => Math.floor(Date.parse(time) / HOUR_MS);
  const traded = new Map(candles.map((c) => [hourOf(c.at), c]));
  const last = Math.max(hourOf(at), ...traded.keys());
  const from = Math.max(last - hours + 1, Math.min(...traded.keys()));
  let held = candles.findLast((c) => hourOf(c.at) <= from)?.close ?? 0;
  return Array.from({ length: candles.length && last - from + 1 }, (_, i) => {
    const candle = traded.get(from + i)
      ?? { at: new Date((from + i) * HOUR_MS).toISOString(), open: held, high: held, low: held, close: held, volumeUsd: 0 };
    held = candle.close;
    return candle;
  });
}

export function merge(candles: Candle[], most: number): Candle[] {
  const size = Math.max(1, Math.ceil(candles.length / most));
  const merged: Candle[] = [];
  // From the end, so that the last candle is complete and closes at the start price.
  for (let end = candles.length; end > 0; end -= size) {
    const group = candles.slice(Math.max(0, end - size), end);
    merged.unshift({
      at: group[0]!.at,
      open: group[0]!.open,
      close: group.at(-1)!.close,
      high: Math.max(...group.map((c) => c.high)),
      low: Math.min(...group.map((c) => c.low)),
      volumeUsd: group.reduce((sum, c) => sum + (c.volumeUsd ?? 0), 0),
    });
  }
  return merged;
}
