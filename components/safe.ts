// Когда ни одну сумму не называем безопасной. Чистые функции без React: ползунок, план покупки и POST /api/explain.
import type { Check, Verdict } from '../src/contracts';

/** Права, продаваемость и кластеры: пока не все ok или warn, безопасной суммы нет («не проверено — не Safe»). */
export function safetyOf(checks: Check[]): 'danger' | 'unknown' | undefined {
  const required = (['mint', 'freeze', 'upgrade', 'sellable', 'clusters'] as const).map((id) => checks.find((c) => c.id === id)?.status);
  return required.includes('danger') ? 'danger'
    : required.some((status) => status !== 'ok' && status !== 'warn') ? 'unknown' : undefined;
}

/**
 * Причины без суммы, по которым ни одну сумму не называем безопасной. `sellFirst` — вердикт без потерь на выходе и очереди.
 * undefined — таких причин нет.
 */
export function noSafeAmount(safety?: 'danger' | 'unknown', sellFirst?: Verdict): { unknown?: true; reason?: string } | undefined {
  if (safety) return safety === 'unknown' ? { unknown: true } : {};
  return sellFirst && sellFirst.level !== 'solid' ? { reason: sellFirst.reason.text } : undefined;
}
