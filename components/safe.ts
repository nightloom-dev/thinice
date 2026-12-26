// Когда ни одну сумму не называем безопасной и сколько вернётся за продавцами. Чистые функции без React: экран и маршруты.
import { buy, exitAtMostUsd, queueUsd, sell, soldAtMostUsd } from '../lib/curve.ts';
import type { Check, Curves, Verdict } from '../src/contracts';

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

/** Сколько вернётся; usd = null — посчитать нельзя, atMost — известен только предел сверху: меньше этой суммы (ADR-0037). */
export interface Exit { usd: number | null; atMost?: boolean }

/** Сколько вернётся, если `tokens` проданы раньше: в «Holding» — S(X + Q) − S(X), без покупки. */
export function exitUsd(c: Curves, amountUsd: number, tokens: number, holding?: number): number | null {
  if (holding === undefined) return queueUsd(c, amountUsd, tokens);
  const before = sell(c, tokens);
  const after = sell(c, tokens + holding);
  return before === null || after === null ? null : after - before;
}

/** Предел сверху (ADR-0037). Округляем вверх один раз здесь: сумма, потеря и процент на экране считаются от него. */
const under = (limit: number | null): Exit => (limit === null ? { usd: null } : { usd: Math.floor(limit) + 1, atMost: true });

/**
 * Сумма для экрана за продавцами `tokens`: точная котировка, без неё кривая, а если продают больше её сетки — предел.
 * Пределом сумма становится и тогда, когда продавцов может быть больше: `more`. Сетка сумму покрывает, а котировка
 * отказала — usd: null, кривую вместо неё не подставляем.
 */
export function exitOf(c: Curves, amountUsd: number, tokens: number, tvlUsd: number,
  { holding, quote, more }: { holding?: number; quote?: { usd: number | null }; more?: boolean } = {}): Exit {
  const exact = quote ? quote.usd : exitUsd(c, amountUsd, tokens, holding);
  if (exact !== null && !more) return { usd: exact };
  const limit = under(exact ?? exitAtMostUsd(c, holding ?? buy(c, amountUsd) ?? NaN, tokens, tvlUsd));
  // Предел выше собственного выхода о продавцах ничего не говорит.
  const own = exitUsd(c, amountUsd, 0, holding);
  return limit.usd !== null && own !== null && limit.usd > own ? { usd: null } : limit;
}

/** Для decide(): предел сверху доказывает только потерю больше порога, не доказал — сумма неизвестна. */
export const proven = ({ usd, atMost }: Exit, amountUsd: number, pct: number) => (atMost && !((1 - usd! / amountUsd) * 100 > pct) ? null : usd);

/** Сколько дадут за монеты, если продать их разом; за краем кривой — предел сверху. */
export function soldOf(c: Curves, tokens: number, tvlUsd: number): Exit {
  const usd = sell(c, tokens);
  return usd === null ? under(soldAtMostUsd(c, tokens, tvlUsd)) : { usd };
}
