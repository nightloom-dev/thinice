import { buy, priceDropAtLeastPct, priceDropPct, priceRisePct } from '../../lib/curve.ts';
import { QUEUE_PRESETS_PCT, SUI_DROP_PCT } from '../../lib/thresholds.ts';
import type { ClusterReport, Curves, QueueSource, TokenResponse } from '../../src/contracts';
import { type Share, shareOf, withTheirs } from '../ink/pen.ts';
import { exitOf } from '../safe.ts';
import { type OutcomeId, sellers, toTokens, type model } from './model.ts';

export const SUPPLY = QUEUE_PRESETS_PCT[2];

export interface ScenarioEvent {
  id: string;
  kind: 'sell' | 'sui' | 'block';
  title: string;
  pen: string;
  tokens: number;                   // NaN: there is a seller, but the amount is unknown
  x?: QueueSource;                  // every "sell" has one
  share?: Share;                    // missing: unknown
  dust?: boolean;                   // the check is complete and the share is below the report's precision
}

/** The coins of the main pool. undefined: unknown. */
export const poolPair = ({ liquidity: { pools, mainPool } }: TokenResponse) => pools.find((p) => p.address === mainPool)?.pair.split(' / ');

export function events({ token, report }: { token?: TokenResponse; report?: ClusterReport }): ScenarioEvent[] {
  const info = token?.rights.token;
  const coins = (raw: string | null | undefined) => (raw == null || info?.decimals == null ? NaN : toTokens(raw, info.decimals));
  const list: ScenarioEvent[] = [];
  const add = (id: string, kind: ScenarioEvent['kind'], title: string, pen: string, tokens = 0, x?: QueueSource, share?: Share, dust?: boolean) =>
    list.push({ id, kind, title, pen, tokens, x, share, dust });

  const linked = report?.clusters.filter((c) => c.kind === 'linked') ?? [];
  for (const seller of report ? sellers(report) : []) {
    if (BigInt(seller.tokens) === 0n) continue;
    const tokens = coins(seller.tokens), share = shareOf(seller.supplyPct);
    if ('address' in seller) {
      // Without a full scan it is the largest only among analysed wallets.
      if (seller.scannedAt) add('holder', 'sell', 'The largest holder sells', 'the largest holder', tokens, { source: 'holder' }, share);
      else add('holder', 'sell', 'The largest among analysed wallets sells', 'largest among analysed', tokens, { source: 'holder' }, share);
      continue;
    }
    const x: QueueSource = { source: 'cluster', clusterId: seller.id };
    const dust = seller.supplyPct === 0 && report!.check.status !== 'unknown';
    if (seller.kind === 'creator') {
      // Without a count, the name next to "390 linked wallets" reads as all of them together.
      const many = seller.wallets.length > 1 && `creator’s ${seller.wallets.length} wallets`;
      add(seller.id, 'sell', many ? `The ${many} sell` : 'The creator sells', `the ${many || 'creator'}`, tokens, x, share, dust);
    } else {
      const name = `${seller.wallets.length} linked wallets`;
      const twin = linked.some((c) => c !== seller && BigInt(c.tokens) > 0n && c.wallets.length === seller.wallets.length);
      const group = `group ${linked.indexOf(seller) + 1}`;
      add(seller.id, 'sell', twin ? `${name} sell (${group})` : `${name} sell`, twin ? `${name}, ${group}` : name, tokens, x,
        shareOf(seller.supplyPct, report!.check.status === 'unknown'), dust);
    }
  }

  if (token && info) {
    // The proceeds of SUI itself don't depend on its own price in the pair.
    if (info.symbol !== 'SUI' && poolPair(token)?.includes('SUI')) add('sui', 'sui', `SUI falls ${SUI_DROP_PCT}%`, `SUI falls ${SUI_DROP_PCT}%`);
    const [mint, freeze] = token.rights.checks;
    if (mint.status !== 'ok') add('mint', 'sell', `The creator mints ${SUPPLY}%`, `creator mints ${SUPPLY}%`, (coins(info.supply) * SUPPLY) / 100, { source: 'preset', supplyPct: SUPPLY });
    if (freeze.status !== 'ok') add('freeze', 'block', 'The creator blocks sales', 'sales blocked');
  }
  return list;
}

const supplyId = (pct: number) => `supply-${pct}`;

export const screenEvents = (token: TokenResponse | undefined, m: ReturnType<typeof model>): ScenarioEvent[] => [
  ...events({ token, report: m.counted }),
  ...QUEUE_PRESETS_PCT.map((supplyPct): ScenarioEvent => ({
    id: supplyId(supplyPct), kind: 'sell', title: `${supplyPct}% of supply sells`, pen: `${supplyPct}% of supply`,
    tokens: m.outcome(supplyPct).tokens, x: { source: 'preset', supplyPct },
  })),
  { id: 'blocked', kind: 'block', title: 'Sales are blocked', pen: 'sales blocked', tokens: 0 },
];

/** A group with 0% of supply is left out: "group 1 sells" would contradict "no insider wallets". */
export function eventsOf(outcome: OutcomeId, all: ScenarioEvent[], base: QueueSource): string[] {
  if (outcome === 'you') return [];
  if (typeof outcome === 'number') return [supplyId(outcome)];
  const found = all.filter((e) => e.x && e.x.source !== 'preset' && !e.dust);
  return found.filter(({ x }) => outcome === 'all' || (outcome === 'holder' ? x!.source === 'holder'
    : x!.source === 'cluster' && base.source === 'cluster' && x!.clusterId === base.clusterId)).map((e) => e.id);
}

export const inTurn = (ids: string[], sellAt: number) =>
  Object.fromEntries(ids.map((id, i) => [id, Math.round((sellAt * (i + 1)) / (ids.length + 1))]));

/** Steps are 0-11. An event after your own sale doesn't change the amount. */
export interface Plan { at: Record<string, number>; sellAt: number }

/** Only one share of supply at a time: a new one replaces the old. */
const put = (at: Plan['at'], id: string, step: number): Plan['at'] => {
  const isShare = (other: string) => QUEUE_PRESETS_PCT.some((pct) => supplyId(pct) === other);
  return { ...Object.fromEntries(Object.entries(at).filter(([other]) => !isShare(id) || !isShare(other))), [id]: step };
};

export function toggled({ at, sellAt }: Plan, id: string): Plan {
  if (id in at) return { sellAt, at: Object.fromEntries(Object.entries(at).filter(([other]) => other !== id)) };
  const taken = [0, ...Object.values(at).filter((step) => step < sellAt), sellAt].sort((a, b) => a - b);
  const gaps = taken.slice(1).map((to, i) => ({ from: taken[i]!, size: to - taken[i]! }));
  const { from, size } = gaps.reduce((widest, gap) => (gap.size > widest.size ? gap : widest));
  return { sellAt, at: put(at, id, from + Math.ceil(size / 2)) };
}

export const planText = ({ at, sellAt }: Plan) => [...Object.entries(at), ['sell', sellAt]].map((pair) => pair.join('.')).join('_');
/** URLs can be typed by hand: invalid steps are skipped. No sale of your own, no scenario. */
export function readPlan(text: string | null, last: number): Plan | undefined {
  let steps: Plan['at'] = {};
  // The server parses it too, so long garbage is cut off.
  for (const pair of (text ?? '').split('_', 100)) {
    const [, id, step] = pair.match(/^(.+)\.(\d+)$/) ?? [];
    if (id && Number(step) <= last) steps = put(steps, id, Number(step));
  }
  const { sell: sellAt, ...at } = steps;
  return sellAt === undefined ? undefined : { at, sellAt };
}

export const inWords = (events: ScenarioEvent[]) => events.map((e) =>
  withTheirs(e.title.replace(/^The /, 'the ').replace(/sells?(?= \(|$)/, '$& first'), e.share));

/** null: the sellers are unknown; undefined: no such step. */
export function steps(c: Curves, amountUsd: number, tokens: number | null, p0: number, holding?: number, tvlUsd = 0) {
  const fall = (sold: number) => priceDropPct(c, sold) ?? priceDropAtLeastPct(c, sold, tvlUsd);
  const after = (pct: number | null, sign: 1 | -1) => (pct === null ? null : p0 * (1 + (sign * pct) / 100));
  const q = holding ?? buy(c, amountUsd);
  return [
    holding === undefined ? after(priceRisePct(c, amountUsd), 1) : undefined,
    holding === undefined ? p0 : undefined,
    tokens === 0 ? undefined : after(tokens === null ? null : fall(tokens), -1),
    after(tokens === null || q === null ? null : fall(tokens + q), -1),
  ] as const;
}

export interface ScenarioInput {
  curves: Curves;
  amountUsd: number;
  holding?: number;
  events: ScenarioEvent[];
  at: Record<string, number>;
  sellAt: number;
  tvlUsd?: number;                  // for the bound past the curve
  more?: boolean;                   // not every wallet was checked
  quoted: ReturnType<typeof model>['quoted'];
  capped?: ReturnType<typeof model>['capped'];
}

/**
 * Prices are shares of the price before the purchase. An event on the step of your sale goes
 * first, so the amount is not overstated.
 * kept: the share of the proceeds that is left. stamp: of the amount; step prices always come from the curve.
 */
export function runScenario({ curves, amountUsd, holding, events: all, at, sellAt, tvlUsd = 0, more, quoted, capped = (sum) => sum }: ScenarioInput) {
  const by = (step: number) => {
    // In list order, not by time: the same set has to give the same amount to the last digit.
    const happened = all.filter((e) => (at[e.id] ?? Infinity) <= step);
    return {
      sold: happened.reduce((sum, e) => sum + e.tokens, 0),
      who: happened.flatMap((e) => e.x ?? []),
      sui: happened.some((e) => e.kind === 'sui') ? 1 - SUI_DROP_PCT / 100 : 1,
      blocked: happened.some((e) => e.kind === 'block'),
    };
  };
  const { sold: soldBefore, who, sui, blocked } = by(sellAt);
  const quote = blocked ? undefined : quoted(who);
  const { usd: back, atMost } = capped(exitOf(curves, amountUsd, soldBefore, tvlUsd, { holding, quote, more }), soldBefore);
  const own = holding ?? buy(curves, amountUsd) ?? NaN;

  const frames = Array.from({ length: 12 }, (_, step) => {
    const now = by(step);
    const [bought, , others, out] = steps(curves, amountUsd, now.sold, now.sui, holding, tvlUsd);
    const yours = step >= sellAt && !blocked;
    let price: number | null;
    if (yours) price = out;
    else if (others !== undefined) price = others;
    else price = step === 0 && bought !== undefined ? bought : now.sui;
    return { step, price, atMost: price !== null && priceDropPct(curves, now.sold + (yours ? own : 0)) === null };
  });
  return {
    // A bound is rounded up, never below the real value.
    frames, exitUsd: blocked ? 0 : back === null ? null : atMost && sui < 1 ? Math.ceil(back * sui) : back * sui, atMost: !blocked && !!atMost,
    blocked, soldBefore, kept: blocked ? 0 : sui, stamp: atMost && quote?.usd == null ? undefined : quote?.stamp,
  };
}
