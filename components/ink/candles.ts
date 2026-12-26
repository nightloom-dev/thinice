// Настоящие свечи до «сейчас»: отсчёт цены, окно по часам, склейка соседних. Без сети и React.
import { HOUR_MS } from '../../lib/thresholds.ts';
import type { Candle } from '../../src/contracts';

/**
 * P0 — close последней свечи; без свечей 100, и цены пишутся процентами от него.
 * `atMost` — цена не точная, а предел сверху (ADR-0037): округляем вверх, иначе он окажется ниже настоящей.
 */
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

/** Свечи за последние `hours` часов от последней. По времени: часов без сделок в ряду нет. */
export function recent(candles: Candle[], hours: number): Candle[] {
  const since = Date.parse(candles.at(-1)?.at ?? '') - hours * HOUR_MS;
  return candles.filter((c) => Date.parse(c.at) > since);
}

/** Соседние часы в одну свечу, чтобы их было не больше `most`. */
export function merge(candles: Candle[], most: number): Candle[] {
  const size = Math.max(1, Math.ceil(candles.length / most));
  const merged: Candle[] = [];
  // С конца: последняя свеча всегда полная и кончается на P0.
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
