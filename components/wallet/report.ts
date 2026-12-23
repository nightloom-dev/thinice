import { HOUR_MS } from '../../lib/thresholds';
import type { ApiError, Stamp, WalletReport } from '../../src/contracts';
import { load } from '../load';

export type Answer = { report?: WalletReport; error?: ApiError['error'] };

export async function loadWallet(address: string, request: typeof fetch = fetch): Promise<Answer> {
  const { data, error } = await load<WalletReport>(`/api/wallet?address=${encodeURIComponent(address)}`, undefined, request);
  return data ? { report: data } : { error };
}

export function within(stamp: Stamp | undefined, days: number) {
  const since = stamp ? Date.parse(stamp.at) - days * 24 * HOUR_MS : 0;
  return ({ at }: { at: string }) => Date.parse(at) >= since;
}
