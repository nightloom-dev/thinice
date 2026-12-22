import type { ErrorCode } from '../../src/contracts/common.ts';
import { RETRIES_ON_429 } from '../thresholds.ts';

export class UpstreamError extends Error {
  readonly code: ErrorCode = 'UPSTREAM_UNAVAILABLE';
}

export async function retry429<T>(call: () => Promise<T>, limited: (result: T) => boolean): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const result = await call();
    if (!limited(result)) return result;
    if (attempt === RETRIES_ON_429) throw new UpstreamError('429: retries exhausted');
    await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
  }
}
