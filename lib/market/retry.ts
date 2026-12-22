// Общий повтор на 429 для Quoter и MarketData (contracts/market.md).
import type { ErrorCode } from '../../src/contracts/common.ts';
import { RETRIES_ON_429 } from '../thresholds.ts';

export class UpstreamError extends Error {
  readonly code: ErrorCode = 'UPSTREAM_UNAVAILABLE';
}

/** Повторяет вызов с растущей паузой, пока источник отвечает 429; потом — UpstreamError. */
export async function retry429<T>(call: () => Promise<T>, limited: (result: T) => boolean): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const result = await call();
    if (!limited(result)) return result;
    if (attempt === RETRIES_ON_429) throw new UpstreamError('429: повторы исчерпаны');
    await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
  }
}
