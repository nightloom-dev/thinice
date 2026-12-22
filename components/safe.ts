import { buy, exitAtMostUsd, queueUsd, sell, soldAtMostUsd } from '../lib/curve.ts';
import type { Check, Curves, Verdict } from '../src/contracts';

/** "Not checked" is not "Safe": no safe amount until every check is ok or warn. */
export function safetyOf(checks: Check[]): 'danger' | 'unknown' | undefined {
  const required = (['mint', 'freeze', 'upgrade', 'sellable', 'clusters'] as const).map((id) => checks.find((c) => c.id === id)?.status);
  return required.includes('danger') ? 'danger'
    : required.some((status) => status !== 'ok' && status !== 'warn') ? 'unknown' : undefined;
}

/** `sellFirst` is the verdict without the exit loss and the queue. undefined: no such reason. */
export function noSafeAmount(safety?: 'danger' | 'unknown', sellFirst?: Verdict): { unknown?: true; reason?: string } | undefined {
  if (safety) return safety === 'unknown' ? { unknown: true } : {};
  return sellFirst && sellFirst.level !== 'solid' ? { reason: sellFirst.reason.text } : undefined;
}

/** usd null: can't be calculated; atMost: only an upper bound is known. */
export interface Exit { usd: number | null; atMost?: boolean }

/** In "Holding" it is S(X + Q) − S(X), with no purchase. */
export function exitUsd(c: Curves, amountUsd: number, tokens: number, holding?: number): number | null {
  if (holding === undefined) return queueUsd(c, amountUsd, tokens);
  const before = sell(c, tokens);
  const after = sell(c, tokens + holding);
  return before === null || after === null ? null : after - before;
}

/** Rounded up once, here: every number on the screen comes from it. */
const under = (limit: number | null): Exit => (limit === null ? { usd: null } : { usd: Math.floor(limit) + 1, atMost: true });

/** If the grid covers the sale and the quote failed, usd is null: the curve must not stand in. */
export function exitOf(c: Curves, amountUsd: number, tokens: number, tvlUsd: number,
  { holding, quote, more }: { holding?: number; quote?: { usd: number | null }; more?: boolean } = {}): Exit {
  const exact = quote ? quote.usd : exitUsd(c, amountUsd, tokens, holding);
  if (exact !== null && !more) return { usd: exact };
  const limit = under(exact ?? exitAtMostUsd(c, holding ?? buy(c, amountUsd) ?? NaN, tokens, tvlUsd));
  // A bound above your own exit says nothing about the sellers.
  const own = exitUsd(c, amountUsd, 0, holding);
  return limit.usd !== null && own !== null && limit.usd > own ? { usd: null } : limit;
}

/** An upper bound only proves a loss above the limit, otherwise the amount is unknown. */
export const proven = ({ usd, atMost }: Exit, amountUsd: number, pct: number) => (atMost && !((1 - usd! / amountUsd) * 100 > pct) ? null : usd);

export function soldOf(c: Curves, tokens: number, tvlUsd: number): Exit {
  const usd = sell(c, tokens);
  return usd === null ? under(soldAtMostUsd(c, tokens, tvlUsd)) : { usd };
}
