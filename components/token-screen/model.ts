import { buy, depthUsd, sell } from '../../lib/curve.ts';
import { CRACKING_CLUSTER_SUPPLY_PCT, CRACKING_LOSS_PCT, CRACKING_QUEUE_LOSS_PCT, QUEUE_PRESETS_PCT } from '../../lib/thresholds.ts';
import { decide } from '../../lib/verdict.ts';
import type { Remote } from '../load';
import type { Post } from '../post-memo';
import { lossLevel, queueLevel, shareOf, withShare } from '../ink/pen.ts';
import { NO_QUEUE_QUOTE, NO_SELL_ROUTE, sellsFirst, usdSmall } from '../ui';
import type {
  Check, Cluster, ClusterReport, CurveResponse, Curves, ExplainResponse, QueueSource, SimulateResponse, StressResponse, TokenResponse, Verdict,
} from '../../src/contracts';
import { type Exit, exitOf, exitUsd, noSafeAmount, proven, safetyOf } from '../safe';

export interface Asked<T> extends Remote<T> { amountUsd: number; x: QueueSource }

export interface ScreenState {
  token: Remote<TokenResponse>;
  curve: Remote<CurveResponse>;
  clusters: Remote<ClusterReport>;
  wider?: Remote<CurveResponse>;            // once the sellers don't fit into the first curve
  amountUsd: number;
  holding?: number;                         // coins held: amounts come from the curve, with no purchase or quotes
  outcome?: OutcomeId;                      // missing: linked, or "you" if there is no group
  settled?: number;
  moving?: boolean;
  fixUsd?: number;                          // the amount of the open "Fix this trade" plan
  fixClosed?: boolean;
  stress?: Asked<StressResponse>;
  base?: Asked<StressResponse>;             // the verdict uses it whatever is selected
  proof?: Asked<SimulateResponse & { at: string }>;
  explainUsd?: number;
  explain?: Remote<ExplainResponse> & { amountUsd: number; post?: Post };
}

interface Sellers { groups: Record<string, Exit>; holder?: Exit }

export type Sale = Exit & { tokens: number };

export type OutcomeId = 'you' | 'linked' | 'holder' | 'all' | (typeof QUEUE_PRESETS_PCT)[number];

export const NO_DECIMALS = 'Token decimals are unknown, so coin amounts cannot be converted.';
export const OUT_OF_RANGE = 'This amount is outside the measured range.';

export const outcomeName = (id: OutcomeId) =>
  typeof id === 'number' ? `${id}% of supply sells`
    : { you: 'You sell first', linked: 'Linked wallets sell first', holder: 'Largest holder sells first', all: 'All big sellers sell first' }[id];
/** With "under $924" next to it a longer name would wrap on a phone and push everything down. */
const FOUND = { linked: 'Linked wallets sell', all: 'Big sellers sell' };

export type Tone = 'bad' | 'warn' | 'unknown' | 'ok';

const TONES = { danger: 'bad', warn: 'warn', unknown: 'unknown', ok: 'ok' } as const;
const ORDER: Tone[] = ['bad', 'warn', 'unknown', 'ok'];

function rows(
  { token, curve, amountUsd, holding }: ScreenState, curves: Curves | undefined, counted: ClusterReport | undefined, linkedQueueUsd: number | null,
): Record<'holders' | 'money', { tone: Tone }> {
  const { data } = token;
  let holders: Tone = 'unknown';
  if (counted && counted.check.status !== 'unknown') {
    const linked = counted.clusters.filter((c) => c.kind === 'linked');
    const heavy = linked.reduce((sum, c) => sum + c.supplyPct, 0) >= CRACKING_CLUSTER_SUPPLY_PCT
      || (linkedQueueUsd !== null && (1 - linkedQueueUsd / amountUsd) * 100 >= CRACKING_QUEUE_LOSS_PCT);
    if (!linked.length) holders = 'ok';
    else holders = heavy ? 'bad' : 'warn';
  }
  const money: Tone[] = [];
  if (curve.error) money.push(curve.error.code === 'NO_MARKET' ? 'bad' : 'unknown');
  if (curves) {
    const depth = depthUsd(curves, 10);
    money.push(depth !== null && depth < amountUsd ? 'bad' : 'ok');
  }
  const checks = data ? [data.lp, data.volume, data.liquidity.feeCheck, holding === undefined ? data.liquidity.entry.check : undefined] : [];
  for (const c of checks) if (c) money.push(TONES[c.status]);
  if (!data || !curves) money.push('unknown');
  return { holders: { tone: holders }, money: { tone: ORDER.find((tone) => money.includes(tone))! } };
}

export const toTokens = (raw: string, decimals: number) => Number(raw) / 10 ** decimals;
export const largestLinked = (report?: ClusterReport): Cluster | undefined => report?.clusters.find((c) => c.kind === 'linked');
export const holds = (c: Cluster) => BigInt(c.tokens) > 0n;

export const linkedPct = ({ check, clusters }: ClusterReport) => (check.status === 'unknown' ? null
  : clusters.filter((c) => c.kind === 'linked').reduce((sum, c) => sum + c.supplyPct, 0));

function outsideHolder(report: ClusterReport) {
  const holder = report.largestHolder;
  return holder && !report.clusters.some((c) => c.wallets.includes(holder.address)) ? holder : undefined;
}

export const sellers = (report: ClusterReport) => {
  const outside = outsideHolder(report);
  return [...report.clusters.filter(holds), ...(outside ? [outside] : [])];
};
const rawSum = (list: { tokens: string }[]) => String(list.reduce((sum, c) => sum + BigInt(c.tokens), 0n));

/** The curve was calculated before the clusters, so its grid may not reach all sellers. */
function needsWiderCurve({ token, curve, clusters }: ScreenState): boolean {
  const decimals = token.data?.rights.token.decimals;
  const entry = curve.data?.buy.at(-1);
  const top = curve.data?.sell.at(-1);
  if (decimals == null || !clusters.data || !entry || !top) return false;
  const all = toTokens(rawSum(sellers(clusters.data)), decimals);
  // A tolerance for floats: the server sums whole minimal units.
  return all > 0 && all + entry.tokens > top.tokens * (1 + 1e-9);
}

export const sameRequest = (a: Asked<unknown>, amountUsd: number, x: QueueSource) =>
  a.amountUsd === amountUsd && JSON.stringify(a.x) === JSON.stringify(x);

export const answerFor = (s: ScreenState, amountUsd: number, x: QueueSource) =>
  [s.stress, s.base].find((a) => a && sameRequest(a, amountUsd, x));

function baseSource(report?: ClusterReport): QueueSource {
  const linked = largestLinked(report);
  if (linked && holds(linked)) return { source: 'cluster', clusterId: linked.id };
  return report?.largestHolder ? { source: 'holder' } : { source: 'preset', supplyPct: QUEUE_PRESETS_PCT[2] };
}

function sourceOf(id: OutcomeId, report?: ClusterReport): QueueSource {
  if (typeof id === 'number') return { source: 'preset', supplyPct: id };
  return id === 'holder' ? { source: 'holder' } : baseSource(report);
}

/** Only an exact quote can answer for this purchase. */
export function offCurve({ holding, curve, wider, amountUsd }: ScreenState): boolean {
  const curves = wider?.data ?? curve.data;
  return holding === undefined && !curve.error && !!curves && buy(curves, amountUsd) === null;
}

export function awaitsQuote(s: ScreenState, x: QueueSource): boolean {
  const asked = answerFor(s, s.amountUsd, x);
  return offCurve(s) && !asked?.data && !asked?.error;
}

export function dueQuote(s: ScreenState): { amountUsd: number; x: QueueSource } | undefined {
  const { x, base, queueReady } = model(s);
  const still = s.settled === s.amountUsd || (!s.moving && offCurve(s));
  if (s.holding !== undefined || s.curve.error || !queueReady || !still) return undefined;
  const due = [x, ...(s.clusters.data || s.clusters.error ? [base] : [])].find((q) => !answerFor(s, s.amountUsd, q));
  return due && { amountUsd: s.amountUsd, x: due };
}

export function reopened(s: ScreenState, amountUsd: number): ScreenState {
  return {
    ...s,
    amountUsd,
    moving: undefined,
    holding: undefined,
    explainUsd: undefined,
    explain: undefined,
    ...(s.amountUsd !== amountUsd && { settled: undefined }),
    ...(s.fixUsd !== undefined && !s.fixClosed && { fixUsd: amountUsd }),
  };
}

/** `own` is judged by the loss, an exit behind others by the queue thresholds and never milder than your own. */
export function outcomeLevel(amountUsd: number, back: number, own: number | null, othersFirst: boolean): Verdict['level'] {
  const level = own === null ? 'solid' : lossLevel(amountUsd, own);
  return othersFirst ? queueLevel(amountUsd, back, level) : level;
}

export function model(s: ScreenState) {
  const { token, clusters, holding } = s;
  const curve = s.wider?.data ? s.wider : s.curve;
  const bid = curve.data?.sell[0];
  const ask = curve.data?.buy[0];
  const midUsd = bid && ask ? Math.sqrt((ask.usd / ask.tokens) * (bid.usd / bid.tokens)) : null;
  /** On paper, not what they would sell for. null: no price. */
  const paperUsd = (tokens: number) => midUsd && tokens * midUsd;
  const worthUsd = holding === undefined ? s.amountUsd : paperUsd(holding);
  const amountUsd = worthUsd ?? 0;
  const recurve = needsWiderCurve(s);
  const info = token.data?.rights.token;
  const decimals = info?.decimals ?? null;
  const tokenSettled = !!(token.data || token.error);
  // Without decimals, or while the wider curve is loading, this is still "loading".
  const counted = tokenSettled && !(recurve && !s.wider) ? clusters.data : undefined;
  // NaN: there is an amount, but it can't be calculated.
  const coins = (raw: string) => (decimals === null ? NaN : toTokens(raw, decimals));
  const largest = largestLinked(counted);
  const linked = largest && holds(largest) ? largest : undefined;
  const clusterTokens = linked ? coins(linked.tokens) : null;
  const clustersSupplyPct = counted ? linkedPct(counted) : null;

  // Not every wallet was checked, so the amount behind the sellers found is an upper bound.
  const partial = counted?.check.status === 'unknown';
  const uncounted = (id: OutcomeId) => partial && (id === 'linked' || id === 'all');
  const creator = counted?.clusters.find((c) => c.kind === 'creator' && c.supplyPct >= CRACKING_CLUSTER_SUPPLY_PCT);
  const creatorAlone = !!creator && !partial && sellers(counted!).every((seller) => seller === creator);
  const found: OutcomeId[] = [
    'you',
    ...(linked || partial ? ['linked' as const] : []),
    ...(counted && outsideHolder(counted) ? ['holder' as const] : []),
    ...(counted && (partial || creatorAlone || sellers(counted).length > 1) ? ['all' as const] : []),
  ];
  const initial: OutcomeId = linked && !partial ? 'linked' : 'you';
  // No sellers found and not everyone checked: such an outcome can't be selected.
  const missing = (id: OutcomeId) => uncounted(id) && !(id === 'linked' ? linked : sellers(counted!).length);
  const shown = s.outcome !== undefined && (typeof s.outcome === 'number' || (found.includes(s.outcome) && !missing(s.outcome))) ? s.outcome : initial;
  const x = sourceOf(shown, clusters.data);
  const base = baseSource(clusters.data);
  const queueReady = typeof shown === 'number' || !!clusters.data || !!clusters.error;

  const checks: Check[] = token.data
    ? [...token.data.rights.checks, token.data.sellable, token.data.liquidity.feeCheck,
      ...(holding === undefined ? [token.data.liquidity.entry.check] : [])] : [];
  if (counted) checks.push(counted.check);
  // A failed route is an unknown check, not "still loading".
  else if (clusters.error) checks.push({ id: 'clusters', status: 'unknown', title: 'Linked wallets', detail: clusters.error.message, source: '/api/clusters' });

  const curves = curve.data;
  // An exact quote is for a purchase, so it doesn't fit a holder.
  const quoteFor = (source: QueueSource) => (holding === undefined && !s.curve.error ? answerFor(s, amountUsd, source)?.data : undefined);
  /** Several sellers never have a common quote. usd null: can't be calculated, and the curve must not stand in for it. */
  const quoted = (who: QueueSource[]) => {
    const quote = who.length > 1 ? undefined : quoteFor(who[0] ?? base);
    return quote && { usd: who.length ? quote.queueUsd : quote.returnedUsd, stamp: quote.stamp };
  };
  const afterOthers = (tokens: number) => (curves ? exitUsd(curves, amountUsd, tokens, holding) : null);
  const tvlUsd = token.data?.liquidity.tvlUsd ?? 0;
  const back = (tokens: number, quote?: { usd: number | null }, more?: boolean): Exit => (
    curves ? exitOf(curves, amountUsd, tokens, tvlUsd, { holding, quote, more }) : { usd: quote?.usd ?? null }
  );
  // The verdict doesn't depend on the selected outcome.
  const judged = quoteFor(base);
  const noMarket = s.curve.error?.code === 'NO_MARKET';
  let verdict: Verdict | undefined;
  let sellFirst: Verdict | undefined;
  // The exact quote failed or the curve doesn't cover the group.
  let queueGap: 'refused' | 'uncovered' | undefined;
  if (tokenSettled && (curves || s.curve.error)) {
    // For decide() null means "no cluster", so a queue that can't be calculated is NaN: the verdict must not
    // be solid. The found part of a group doesn't soften the verdict.
    const queue = clusterTokens === null ? undefined : back(clusterTokens, quoted([base]));
    const clusterQueueUsd = !queue ? null : proven(queue, amountUsd, CRACKING_QUEUE_LOSS_PCT) ?? (partial ? null : NaN);
    const own = judged ? { usd: judged.returnedUsd } : back(0);
    // Without decimals the reason is different, see answer.reason.
    if (holding === undefined && Number.isNaN(clusterQueueUsd) && decimals !== null) queueGap = judged?.queueUsd === null ? 'refused' : 'uncovered';
    const input = {
      checks,
      entryUsd: amountUsd,
      returnedUsd: proven(own, amountUsd, CRACKING_LOSS_PCT),
      clusterQueueUsd,
      clustersSupplyPct,
    };
    verdict = decide(input, { returned: own.atMost, queue: queue?.atMost });
    if (holding !== undefined && verdict.reason.checkId === 'exit' && verdict.reason.lossUsd !== null) {
      verdict = { ...verdict, reason: { ...verdict.reason, text: `If you sell now, you lose ${own.atMost ? 'at least ' : ''}${usdSmall(verdict.reason.lossUsd)} of your ${usdSmall(amountUsd)}` } };
    }
    sellFirst = decide({ ...input, returnedUsd: amountUsd, clusterQueueUsd: null });
  }

  const ahead = (id: OutcomeId): number => {
    if (id === 'you') return 0;
    if (missing(id)) return NaN;
    if (typeof id === 'number') return info?.supply == null ? NaN : (coins(info.supply) * id) / 100;
    if (id === 'linked') return clusterTokens!;
    return coins(id === 'holder' ? counted!.largestHolder!.tokens : rawSum(sellers(counted!)));
  };
  const sold = (id: OutcomeId) => {
    if (typeof id === 'number' || id === 'you' || missing(id)) return undefined;
    const who = id === 'linked' ? [linked!] : id === 'holder' ? [counted!.largestHolder!] : sellers(counted!);
    return shareOf(who.reduce((sum, { supplyPct }) => sum + supplyPct, 0), uncounted(id));
  };
  const sale = (id: OutcomeId) => {
    const tokens = ahead(id);
    const quote = id === 'all' || missing(id) ? undefined : quoted(id === 'you' ? [] : [sourceOf(id, clusters.data)]);
    const sum = back(tokens, quote, uncounted(id));
    const first = id === 'all' && creatorAlone ? sellsFirst('creator').replace(/^the/, 'The') : outcomeName(id);
    const share = sold(id);
    const name = uncounted(id) && !missing(id) ? FOUND[id as keyof typeof FOUND]
      : share ? withShare(first.replace(/ first$/, ''), share) : first;
    return { id, name, share, tokens, ...sum, quoted: !!quote && !sum.atMost };
  };
  const sales = (typeof shown === 'number' ? [...found, shown] : found).map(sale);
  const known: Sale[] = [
    ...sales, sale(QUEUE_PRESETS_PCT[2]),
    ...(counted?.clusters ?? []).map((c) => ({ tokens: coins(c.tokens), ...back(coins(c.tokens), quoted([{ source: 'cluster', clusterId: c.id }])) })),
  ];
  /**
   * A bound is never above the amount behind a smaller sale on the same screen; `beside` is a sale that isn't
   * in the report. Exact amounts are not changed.
   */
  const capped = <T extends Exit>(sum: T, tokens: number, beside: Sale[] = []): T => {
    // Inside the grid an amount is missing only because the quote failed: no bound then.
    if (!sum.atMost && (sum.usd !== null || !curves || afterOthers(tokens) !== null)) return sum;
    const smaller = [...known, ...beside].flatMap((o) => (o.usd !== null && o.tokens > 0 && o.tokens <= tokens ? [o.usd] : []));
    const usd = Math.min(sum.usd ?? Infinity, ...smaller);
    return usd === Infinity ? sum : { ...sum, usd, atMost: usd > 0 };
  };
  const bounded = (o: ReturnType<typeof sale>) => (o.id === shown && o.id !== 'all' && o.usd === null && awaitsQuote(s, x) ? o : capped(o, o.tokens));
  const outcome = (id: OutcomeId) => bounded(sale(id));
  const outcomes = sales.map(bounded);
  const chosen = outcomes.find((o) => o.id === shown)!;

  const report = clusters.data && {
    ...clusters.data,
    clusters: clusters.data.clusters.map((c) => {
      const tokens = coins(c.tokens);
      return { ...c, valueUsd: curves ? sell(curves, tokens) : null };
    }),
  };

  const linkedQueueUsd = outcomes.find((o) => o.id === 'linked')?.usd ?? null;
  const first = (tokens: string, source: QueueSource) => capped(back(coins(tokens), quoted([source])), coins(tokens));
  const holder = clusters.data?.largestHolder;
  const sellersFirst: Sellers = {
    groups: Object.fromEntries((clusters.data?.clusters ?? []).map((c) => [c.id, first(c.tokens, { source: 'cluster', clusterId: c.id })])),
    holder: holder ? first(holder.tokens, { source: 'holder' }) : undefined,
  };

  const reason = chosen.usd !== null ? undefined
    : shown !== 'you' && tokenSettled && decimals === null ? NO_DECIMALS
      : chosen.quoted ? (shown === 'you' ? NO_SELL_ROUTE : NO_QUEUE_QUOTE)
        : holding !== undefined ? OUT_OF_RANGE
          : `${OUT_OF_RANGE} It needs an exact quote.`;

  const sellable = token.data?.sellable.status;
  const dead = noMarket || sellable === 'danger';
  // The screen then shows $0, as on the card, and no exit amounts.
  const unsellable = sellable === 'danger';
  const refused = noSafeAmount(safetyOf(checks), sellFirst);
  /** 0: no safe amount, null: not checked, undefined: still loading. */
  let safeUpTo: number | null | undefined;
  if (tokenSettled && refused && !refused.unknown) safeUpTo = 0;
  else if (s.curve.error) safeUpTo = null;
  else if (curves && tokenSettled && (counted || clusters.error)) safeUpTo = refused ? null : curves.iceHoldsUsd ?? 0;
  const ownUsd = outcomes.find((o) => o.id === 'you')!.usd;

  const answer = {
    shown: unsellable ? undefined : shown,
    share: chosen.share,
    /** null: a linked group with a share of 0%. */
    named: shown === 'linked' && !chosen.share ? null : shown,
    sumUsd: unsellable ? 0 : chosen.usd,
    atMost: !unsellable && chosen.atMost,
    reason: unsellable ? undefined : reason,
    estimate: !unsellable && shown === 'all',
    queueGap: unsellable ? undefined : queueGap,
    analysedOnly: !holder?.scannedAt, // without a full scan it is the largest only among analysed wallets
  };

  return {
    answer, dead, unsellable,
    rows: rows({ ...s, amountUsd }, curves, counted, linkedQueueUsd),
    /** null: coins are held but there is no price. That is not zero. */
    amountUsd: worthUsd,
    info, decimals, tokenSettled, x, base, queueReady, recurve, curves, tvlUsd, quoted, capped, outcomes, outcome, verdict, counted, partial, report, noMarket,
    sellers: unsellable ? undefined : sellersFirst,
    creator, creatorAlone,
    valueLoading: !tokenSettled || (!curve.data && !curve.error) || (recurve && !s.wider),
    ownUsd,
    paperUsd, groupPaperUsd: clusterTokens && paperUsd(clusterTokens),
    /** For comparison with the simulation. null: can't be calculated or must not be shown. */
    formulaUsd: unsellable || !queueReady || (x.source !== 'preset' && !counted) ? null
      : afterOthers(ahead(x.source === 'preset' ? x.supplyPct : x.source === 'cluster' ? 'linked' : 'holder')),
    refused, safeUpTo,
  };
}
