// Снимок монеты из трёх ответов, «было — стало» и новая проверка списка. Без React.
import { returnedUsd, sell } from '../../lib/curve.ts';
import type { Check, ClusterReport, CurveResponse, TokenResponse } from '../../src/contracts';
import { REASON_NAMES } from '../figures';
import { lossLevel, sharePct } from '../ink/pen.ts';
import { askReports, type Remote, room } from '../load';
import { linkedPct, OUT_OF_RANGE } from '../token-screen/model';
import { addCheck, type Coin, findCoin, put, RIGHTS, type Snapshot } from './store';

export interface Reports { token: Remote<TokenResponse>; curve: Remote<CurveResponse>; clusters: Remote<ClusterReport> }

const answered = ({ data, error }: Remote<unknown>) => !!(data || error);
export const settled = ({ token, curve, clusters }: Reports) => [token, curve, clusters].every(answered);

/** Сумма — из кривой, та же, что у «You sell first»: купили или держат — продажа этих монет, иначе покупка на сумму и сразу выход. */
export function snapshot({ token, curve, clusters }: Reports, { amountUsd, tokens, boughtAt }: Pick<Coin, 'amountUsd' | 'tokens' | 'boughtAt'>): Snapshot {
  const checks = token.data ? [token.data.sellable, ...token.data.rights.checks] : [];
  const status = (id: Check['id']) => checks.find((check) => check.id === id)?.status ?? 'unknown';
  const uncounted = boughtAt !== undefined && tokens === undefined;   // сеть не сказала, сколько монет пришло
  let backUsd: number | null = null;
  if (status('sellable') === 'danger' || curve.error?.code === 'NO_MARKET') backUsd = 0;
  else if (curve.data && !uncounted) backUsd = tokens === undefined ? returnedUsd(curve.data, amountUsd) : sell(curve.data, tokens);
  const held = clusters.data ? linkedPct(clusters.data) : null;
  const why = [
    backUsd === null && (curve.error?.message ?? (uncounted ? 'The network did not say how many coins you got.' : OUT_OF_RANGE)),
    token.error?.message, clusters.error?.message,
    held === null && clusters.data && 'Linked wallets were not fully checked.',   // служебный текст проверки — в «Holders» экрана монеты
    checks.find((check) => check.status === 'unknown')?.detail,
  ].find((text) => typeof text === 'string');
  return {
    backUsd,
    linkedPct: held,
    rights: { sellable: status('sellable'), mint: status('mint'), freeze: status('freeze'), upgrade: status('upgrade') },
    stamp: curve.data?.stamp ?? { source: '/api/curve', at: new Date().toISOString() },
    why,
  };
}

/**
 * `gaps` — чего сравнить не с чем: пока они есть, «ничего не изменилось» сказать нельзя. `sum` — сумма стала другой, слова о ней —
 * последние в `changes`. `rights` — те из `changes`, что о правах, `worse` — хоть одно право стало хуже.
 */
export interface Difference { changes: string[]; gaps: string[]; rights: string[]; worse: boolean; sum?: { amount: number; back: number } }

/** Стало другим, а не дрогнуло: граница та же, что у «держит», в обе стороны. */
const moved = (a: number, b: number) => a !== b && lossLevel(Math.max(a, b), Math.min(a, b)) !== 'solid';

export function compare(was: Snapshot, now: Snapshot): Difference {
  const result: Difference = { changes: [], gaps: [], rights: [], worse: false };
  if (was.linkedPct === null || now.linkedPct === null) result.gaps.push('linked wallets');
  else {
    // Не «продали»: монеты могли уйти и на другой адрес, а доля — это то, что мы посчитали.
    const [before, after] = [sharePct(was.linkedPct), sharePct(now.linkedPct)];
    // Мелкие доли на экране совпадают: «0.01%, not 0.01%» — не новость.
    if (before !== after && moved(was.linkedPct, now.linkedPct)) result.changes.push(`Linked wallets now hold ${after} of supply, not ${before}.`);
  }
  for (const id of RIGHTS) {
    const [before, after] = [was.rights[id], now.rights[id]];
    if (before === 'unknown' || after === 'unknown') result.gaps.push(REASON_NAMES[id].toLowerCase());
    else if (before !== after) {
      const worse = before === 'ok' || after === 'danger';   // по порядку ok, warn, danger
      result.rights.push(`${REASON_NAMES[id]} ${worse ? 'got worse' : id === 'sellable' ? 'looks better' : 'look better'} since your last check.`);
      result.worse ||= worse;
    }
  }
  result.changes.push(...result.rights);
  if (was.backUsd === null || now.backUsd === null) result.gaps.push('what comes back');
  else if (moved(was.backUsd, now.backUsd)) {
    result.changes.push(now.backUsd < was.backUsd ? 'Less comes back.' : 'More comes back.');
    result.sum = { amount: was.backUsd, back: now.backUsd };
  }
  return result;
}

/** Словами для строки: что изменилось, и чего сравнить не смогли. Что назвала сама причина, второй раз не пишем. `shown` — перемены, о которых ещё не сказано. */
export function inWords({ changes, gaps }: Difference, why?: string, shown = changes) {
  const unnamed = gaps.filter((gap) => !why?.toLowerCase().startsWith(gap));
  return [...shown, unnamed.length && `Could not compare: ${unnamed.join(', ')}.`, gaps.length ? why : !changes.length && 'Nothing changed.'].filter(Boolean).join(' ');
}

/** Новость: монета из списка изменилась с тех пор, как прошлую новость закрыли. */
export function newsOf({ on, was, now, seen }: Coin): Difference | undefined {
  const known = seen ?? was;
  const found = on && now && known ? compare(known, now) : undefined;
  return found?.changes.length ? found : undefined;
}

/** Пришёл новый ответ о монете: если она в списке или куплена здесь, это её новая проверка. */
export function remember(coinType: string, reports: Reports) {
  const coin = findCoin(coinType);
  if (coin) addCheck(coinType, snapshot(reports, coin));
}

/** Покупка в этом браузере. Докупили — суммы складываются, а точка отсчёта — первая проверка после последней покупки. */
export function addPurchase(paid: Pick<Coin, 'coinType' | 'symbol' | 'amountUsd' | 'tokens'>) {
  const known = findCoin(paid.coinType);
  const before = known?.boughtAt ? known : { amountUsd: 0, tokens: 0 };
  return put({
    ...paid,
    amountUsd: before.amountUsd + paid.amountUsd,
    lookedUsd: known?.boughtAt ? known.lookedUsd : known?.amountUsd,
    tokens: before.tokens === undefined || paid.tokens === undefined ? undefined : before.tokens + paid.tokens,
    boughtAt: new Date().toISOString(),
    on: known?.on ?? false,
    was: null,
  });
}

/** Проверка списка: монеты по одной, и только когда в минутном пределе сервера есть место на все её запросы. */
export async function checkCoins(coins: Pick<Coin, 'coinType'>[], { signal, onStep, request }: {
  signal: AbortSignal; onStep: (index: number) => void; request?: typeof fetch;
}) {
  for (const [index, { coinType }] of coins.entries()) {
    if (signal.aborted) return;
    onStep(index);
    await room(4);                                               // три отчёта и повтор связанных кошельков
    if (signal.aborted) return;
    remember(coinType, await askReports(coinType, request).all);
  }
}
