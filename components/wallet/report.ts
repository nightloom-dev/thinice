// Отчёт о кошельке: спрашивают страница кошелька и меню в верхней панели, а панель стоит на каждой странице — экранов здесь нет.
import { HOUR_MS } from '../../lib/thresholds';
import type { ApiError, Stamp, WalletReport } from '../../src/contracts';
import { load } from '../load';

export type Answer = { report?: WalletReport; error?: ApiError['error'] };

export async function loadWallet(address: string, request: typeof fetch = fetch): Promise<Answer> {
  const { data, error } = await load<WalletReport>(`/api/wallet?address=${encodeURIComponent(address)}`, undefined, request);
  return data ? { report: data } : { error };
}

/** Было ли это за последние `days` дней до отчёта. */
export function within(stamp: Stamp | undefined, days: number) {
  const since = stamp ? Date.parse(stamp.at) - days * 24 * HOUR_MS : 0;
  return ({ at }: { at: string }) => Date.parse(at) >= since;
}
