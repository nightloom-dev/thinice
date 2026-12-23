import { describe, expect, test } from 'vitest';
import recorded from '../../components/demo/snapshot.json';
import type { Snapshot } from '../../components/demo';
import { model, type OutcomeId, type ScreenState } from '../../components/token-screen/model';
import { events, inWords, runScenario, type ScenarioInput } from '../../components/token-screen/scenario';
import { buy, priceDropPct, priceRisePct, sell } from '../../lib/curve.ts';
import type { ClusterReport, QueueSource, Status, TokenResponse } from '../../src/contracts';

// Live route responses for LOFI (components/demo/record.mjs): the curve and the rights are real. The snapshot gets
// overwritten, so expectations are computed from it instead of hardcoded.
const { token, curve, clusters } = (recorded as unknown as Snapshot[])[0]!;
const amountUsd = 1000;
const decimals = token.rights.token.decimals!;
const raw = (coins: number) => String(BigInt(coins) * 10n ** BigInt(decimals));

// The snapshot has no addresses: these are made up.
const linked = { ...clusters.clusters.find((c) => c.kind === 'linked')!, wallets: Array.from({ length: 390 }, (_, i) => `0xb${i}`) };
/** Three sellers that together with the buy fit in the grid of this curve. */
const report: ClusterReport = {
  ...clusters,
  clusters: [{ ...linked, id: 'linked-1', tokens: raw(3_000_000) }, { ...linked, id: 'creator-2', kind: 'creator', tokens: raw(500_000) }],
  largestHolder: { address: '0xa11', tokens: raw(1_200_000), supplyPct: 0.12 },
};
const withRights = (mint: Status, freeze: Status): TokenResponse => {
  const [m, f, upgrade] = token.rights.checks;
  return { ...token, rights: { ...token.rights, checks: [{ ...m, status: mint }, { ...f, status: freeze }, upgrade] } };
};
const risky = withRights('danger', 'warn');
const list = events({ token: risky, report });
const run = (at: ScenarioInput['at'], sellAt = 6, part: Partial<ScenarioInput> = {}) =>
  runScenario({ curves: curve, amountUsd, events: list, at, sellAt, quoted: () => undefined, ...part });
const screen = (part: Partial<ScreenState> = {}) =>
  model({ token: { data: risky }, curve: { data: curve }, wider: { data: curve }, clusters: { data: report }, amountUsd, ...part });
const outcomes = (part: Partial<ScreenState> = {}) => {
  const m = screen(part);
  return (id: OutcomeId) => m.outcomes.find((o) => o.id === id)!.usd!;
};

describe('list of events', () => {
  const ids = (input: Parameters<typeof events>[0]) => events(input).map((e) => e.id);

  test('sellers, SUI, minting and blocking, when there are grounds for them', () => {
    expect(ids({ token: risky, report })).toEqual(['linked-1', 'creator-2', 'holder', 'sui', 'mint', 'freeze']);
    expect(list.map((e) => e.title)).toEqual([
      `${linked.wallets.length} linked wallets sell`, `The creator’s ${report.clusters[1]!.wallets.length} wallets sell`, 'The largest among analysed wallets sells',
      'SUI falls 10%', 'The creator mints 1%', 'The creator blocks sales',
    ]);
    for (const e of list) expect(e.pen.split(' ').length).toBeLessThanOrEqual(5);
  });

  test('clean rights: neither minting nor blocking; not checked does not mean clean', () => {
    expect(ids({ token: withRights('ok', 'ok') })).toEqual(['sui']);
    expect(ids({ token: withRights('unknown', 'ok') })).toEqual(['sui', 'mint']);
    expect(ids({ token: withRights('ok', 'unknown') })).toEqual(['sui', 'freeze']);
  });

  test('SUI only when the main pool is paired with it', () => {
    const { pools, mainPool } = token.liquidity;
    const clean = withRights('ok', 'ok');
    const paired = (pair: string, symbol = 'LOFI') => ids({ token: {
      ...clean,
      rights: { ...clean.rights, token: { ...clean.rights.token, symbol } },
      liquidity: { ...token.liquidity, pools: pools.map((p) => (p.address === mainPool ? { ...p, pair } : p)) },
    } });
    expect(paired('SUI / LOFI')).toEqual(['sui']);
    expect(paired('LOFI / USDC')).toEqual([]);                  // other LOFI pools are still paired with SUI
    expect(paired('SUI / USDC', 'SUI')).toEqual([]);
    expect(ids({ token: { ...clean, liquidity: { ...token.liquidity, mainPool: null } } })).toEqual([]);
  });

  test('no data, no events; a group without coins does not sell; a holder from a group is not repeated', () => {
    expect(ids({})).toEqual([]);
    const [first, second] = report.clusters;
    const inside = { ...report, clusters: [{ ...first!, wallets: ['0xa11'] }, { ...second!, tokens: '0' }] };
    expect(ids({ report: inside })).toEqual(['linked-1']);
  });

  test('a number tells groups with the same wallet count apart, the same one as in the list of groups', () => {
    const group = (id: string, wallets: number, tokens: string) => ({ ...linked, id, tokens, wallets: linked.wallets.slice(0, wallets) });
    const named = (...groups: ClusterReport['clusters']) => events({ report: { ...report, clusters: groups, largestHolder: null } });
    const empty = group('b', 3, '0');
    const shown = named(group('a', 3, '9'), empty, { ...linked, id: 'c', kind: 'creator', tokens: '5' }, group('d', 3, '4'), group('e', 4, '2'));
    expect(shown.map((e) => e.title)).toEqual([
      '3 linked wallets sell (group 1)', `The creator’s ${linked.wallets.length} wallets sell`, '3 linked wallets sell (group 3)', '4 linked wallets sell',
    ]);
    expect(shown.map((e) => e.pen)).toEqual(['3 linked wallets, group 1', `the creator’s ${linked.wallets.length} wallets`, '3 linked wallets, group 3', '4 linked wallets']);
    for (const e of shown) expect(e.pen.split(' ').length).toBeLessThanOrEqual(5);
    // The twin has already sold everything and is not in the list, so no number is needed.
    expect(named(group('a', 3, '9'), empty).map((e) => e.title)).toEqual(['3 linked wallets sell']);
  });
});

describe('share of supply in words', () => {
  const [group, creator] = report.clusters;
  const cluster = (id: string, wallets: number, supplyPct: number) => ({ ...group!, id, wallets: Array.from({ length: wallets }, (_, i) => `0x${id}${i}`), supplyPct });
  const unknown = { ...report.check, status: 'unknown' as const };
  const names = (part: Partial<ClusterReport>) => screen({ clusters: { data: { ...report, ...part } } }).outcomes.map((o) => o.name);

  test("phrase: every seller has a share, there is one 'first' in its own place, the group number is at the end", () => {
    const said = (part: Partial<ClusterReport>) => inWords(events({ token: risky, report: { ...report, ...part } }));
    expect(said({
      clusters: [cluster('a', 3, 1.5), cluster('b', 3, 0.7), cluster('c', 5, 0.001), cluster('d', 7, 0), { ...creator!, wallets: ['0xc'], supplyPct: 54.435 }],
      largestHolder: { ...report.largestHolder!, scannedAt: '2026-12-21T09:15:40Z' },
    })).toEqual([
      '3 linked wallets sell their 1.5% of supply first (group 1)', '3 linked wallets sell their 0.7% of supply first (group 2)',
      '5 linked wallets sell under 0.01% of supply first', '7 linked wallets sell first', 'the creator sells their 54.44% of supply first',
      'the largest holder sells their 0.12% of supply first', 'SUI falls 10%', 'the creator mints 1%', 'the creator blocks sales',
    ]);
    expect(said({ clusters: [cluster('a', 3, 1.5)], check: unknown }).slice(0, 2)).toEqual([
      '3 linked wallets we found sell their 1.5% of supply first', 'the largest among analysed wallets sells their 0.12% of supply first',
    ]);
  });

  test("list: 'All big sellers' is the sum of those in the queue, without repeating a holder from a group; without a share the words stay the same", () => {
    const clusters = [cluster('a', 3, 6.66), cluster('b', 2, 1), { ...creator!, supplyPct: 0.01 }, { ...cluster('c', 4, 9), tokens: '0' }];
    expect(names({ clusters })).toEqual(['You sell first', 'Linked wallets sell 6.66%', 'Largest holder sells 0.12%', 'All big sellers sell 7.79%']);
    expect(names({ clusters, largestHolder: { ...report.largestHolder!, address: '0xa0' } })).toEqual(['You sell first', 'Linked wallets sell 6.66%', 'All big sellers sell 7.67%']);
    expect(names({ clusters, check: unknown })).toEqual(['You sell first', 'Linked wallets sell', 'Largest holder sells 0.12%', 'Big sellers sell']);
    expect(names({ clusters: [cluster('a', 3, 0)], largestHolder: null })).toEqual(['You sell first', 'Linked wallets sell first']);
    expect(screen({ clusters: { error: { code: 'UPSTREAM_UNAVAILABLE', message: '' } } }).outcomes.map((o) => o.name)).toEqual(['You sell first']);
  });
});

describe('ready outcomes are a special case', () => {
  const presets: [OutcomeId, string[]][] = [
    ['you', []], ['linked', ['linked-1']], ['holder', ['holder']], ['all', ['linked-1', 'creator-2', 'holder']], [1, ['mint']],
  ];
  test.each(presets)('%s: the amount is the same as in model()', (id, who) => {
    const at = Object.fromEntries(who.map((e) => [e, 2]));
    const holding = buy(curve, amountUsd)!;
    expect(run(at).exitUsd).toBeCloseTo(outcomes({ outcome: id })(id), 6);
    expect(run(at, 6, { holding }).exitUsd).toBeCloseTo(outcomes({ outcome: id, holding })(id), 6);
  });
});

describe('exact quote: one set of sellers has one amount', () => {
  const at = '2026-12-23T12:00:00Z';
  // The quote is noticeably below the curve, so replacing one with the other would be visible.
  const quote = (x: QueueSource, part: { returnedUsd?: number | null; queueUsd?: number | null } = {}) =>
    ({ amountUsd, x, data: { returnedUsd: 7, queueUsd: 3, stamp: { source: 'Aftermath', at }, ...part } });
  const cluster = (clusterId: string): QueueSource => ({ source: 'cluster', clusterId });
  const ready: [OutcomeId, string[], QueueSource, number][] = [
    ['you', [], cluster('linked-1'), 7], ['linked', ['linked-1'], cluster('linked-1'), 3],
    ['holder', ['holder'], { source: 'holder' }, 3], [1, ['mint'], { source: 'preset', supplyPct: 1 }, 3],
  ];
  const steps = (who: string[]) => Object.fromEntries(who.map((id) => [id, 2]));

  test.each(ready)('%s: the amount is the same as for the ready outcome', (id, who, x, usd) => {
    const m = screen({ outcome: id, stress: quote(x) });
    const outcome = m.outcomes.find((o) => o.id === id)!;
    expect(outcome).toMatchObject({ usd, quoted: true });
    expect(run(steps(who), 6, { quoted: m.quoted })).toMatchObject({ exitUsd: outcome.usd, stamp: { at } });
  });

  test('without decimals the number of coins is unknown but the quote works, in both places', () => {
    const { rights } = risky;
    const blind = { ...risky, rights: { ...rights, token: { ...rights.token, decimals: null } } };
    const m = screen({ token: { data: blind }, stress: quote(cluster('linked-1')) });
    const own = run(steps(['linked-1']), 6, { events: events({ token: blind, report }), quoted: m.quoted });
    expect(own.exitUsd).toBe(3);
    expect(own.exitUsd).toBe(m.outcomes.find((o) => o.id === 'linked')!.usd);
  });

  test('the quote failed: null, the curve is not used instead', () => {
    const { quoted } = screen({ stress: quote(cluster('linked-1'), { queueUsd: null }) });
    expect(run(steps(['linked-1'])).exitUsd).not.toBeNull();
    expect(run(steps(['linked-1']), 6, { quoted })).toMatchObject({ exitUsd: null, stamp: { at } });
  });

  test('a fall of SUI is counted from the quote, blocking is still 0', () => {
    const { quoted } = screen({ stress: quote(cluster('linked-1')) });
    expect(run(steps(['linked-1', 'sui']), 6, { quoted }).exitUsd).toBeCloseTo(3 * 0.9, 9);
    expect(run(steps(['linked-1', 'freeze']), 6, { quoted })).toMatchObject({ exitUsd: 0, stamp: undefined });
  });

  test("there is no quote behind this set, so the curve is used: several sellers, another seller, 'Holding'", () => {
    const stress = quote(cluster('linked-1'));
    const { quoted } = screen({ stress });
    for (const who of [['linked-1', 'creator-2'], ['holder'], ['linked-1', 'creator-2', 'holder']]) {
      const own = run(steps(who), 6, { quoted });
      expect(own).toEqual(run(steps(who)));
      expect(own.stamp).toBeUndefined();
    }
    const holding = buy(curve, amountUsd)!;
    expect(run(steps(['linked-1']), 6, { holding, quoted: screen({ stress, holding }).quoted })).toEqual(run(steps(['linked-1']), 6, { holding }));
  });
});

describe('amount', () => {
  test('the order of sales before you does not change it, the set does', () => {
    const orders = [[1, 2, 3], [3, 2, 1], [2, 5, 0], [4, 4, 4]].map(([a, b, c]) => run({ 'linked-1': a!, 'creator-2': b!, holder: c! }));
    expect(new Set(orders.map((r) => r.exitUsd)).size).toBe(1);
    expect(orders[0]!.soldBefore).toBe(4_700_000);
    expect(orders[0]!.exitUsd).toBeLessThan(run({ 'linked-1': 1 }).exitUsd!);
  });

  test('an event after your sale does not change it, at the same step it already counts as before you', () => {
    const alone = run({ 'linked-1': 1 });
    const later = run({ 'linked-1': 1, holder: 7, sui: 8, mint: 9, freeze: 10 });
    expect(later).toMatchObject({ exitUsd: alone.exitUsd, blocked: false, soldBefore: alone.soldBefore });
    expect(run({ 'linked-1': 6 }).exitUsd).toBe(alone.exitUsd);
  });

  test('SUI −10% is exactly 10% less, in any order with the sales', () => {
    const without = run({ 'linked-1': 3 }).exitUsd!;
    expect(run({ 'linked-1': 3, sui: 1 }).exitUsd).toBeCloseTo(without * 0.9, 9);
    expect(run({ 'linked-1': 3, sui: 5 }).exitUsd).toBeCloseTo(without * 0.9, 9);
  });

  test('blocking before the sale gives 0, even when the amount is beyond the grid', () => {
    expect(run({ freeze: 2 })).toMatchObject({ exitUsd: 0, blocked: true });
    expect(run({ freeze: 2 }, 6, { holding: 1e12 })).toMatchObject({ exitUsd: 0, blocked: true });
  });

  test('«Holding»: S(X + Q) − S(X)', () => {
    const [x, q] = [3_000_000, 250_000];
    expect(run({ 'linked-1': 2 }, 6, { holding: q }).exitUsd).toBeCloseTo(sell(curve, x + q)! - sell(curve, x)!, 9);
  });

  test('beyond the grid the amount and the price are upper bounds, without decimals null', () => {
    const huge = { ...report, clusters: [{ ...linked, id: 'linked-1', tokens: raw(1_000_000_000) }] };
    const far = run({ 'linked-1': 2, sui: 1 }, 6, { events: events({ token: risky, report: huge }) });
    expect(far.atMost).toBe(true);
    expect(far.exitUsd).toBeGreaterThan(0);
    expect(far.exitUsd).toBeLessThan(run({ 'linked-1': 2, sui: 1 }).exitUsd!);
    expect(far.frames.map((f) => !!f.atMost)).toEqual([...Array(2).fill(false), ...Array(10).fill(true)]);
    expect(far.frames.every((f) => f.price! > 0)).toBe(true);
    expect(run({ 'linked-1': 2 }).atMost).toBeFalsy();

    const blind = run({ 'linked-1': 2 }, 6, { events: events({ report }) });
    expect(blind.exitUsd).toBeNull();
    expect(blind.frames[2]!.price).toBeNull();
  });

  test("there may be more sellers: the amount is a bound, while the price inside the grid is the same estimate and not 'under'", () => {
    const [sure, more] = [run({ 'linked-1': 2 }), run({ 'linked-1': 2 }, 6, { more: true })];
    expect(more.atMost).toBe(true);
    expect(more.frames).toEqual(sure.frames);
    expect(more.frames.some((f) => f.atMost)).toBe(false);
    // Beyond the grid the price is a bound here too.
    const huge = events({ token: risky, report: { ...report, clusters: [{ ...linked, id: 'linked-1', tokens: raw(1_000_000_000) }] } });
    expect(run({ 'linked-1': 2 }, 6, { events: huge, more: true }).frames.map((f) => f.atMost)).toEqual([...Array(2).fill(false), ...Array(10).fill(true)]);
  });

  test('a sale up to the very edge of the grid is still an estimate, even if the coin sum exceeds the edge by a rounding error', () => {
    const top = curve.sell.at(-1)!.tokens;
    const [seller] = list;
    const edge = run({ 'linked-1': 2 }, 6, { events: [{ ...seller!, tokens: top * (1 + 1e-12) }] });
    expect(edge.frames[2]).toEqual({ step: 2, price: 1 - priceDropPct(curve, top)! / 100, atMost: false });
    expect(edge.frames[6]!.atMost).toBe(true);
  });
});

describe('price by steps', () => {
  const prices = (...args: Parameters<typeof run>) => run(...args).frames.map((f) => f.price);
  const after = (tokens: number) => 1 - priceDropPct(curve, tokens)! / 100;
  const q = buy(curve, amountUsd)!;
  const near = (got: (number | null)[], wanted: number[]) => {
    expect(got).toHaveLength(12);
    got.forEach((p, i) => expect(p, `step ${i}`).toBeCloseTo(wanted[i]!, 9));
  };
  const line = (...parts: [price: number, steps: number][]) => parts.flatMap(([p, n]) => Array<number>(n).fill(p));

  test('the buy raised it, the price came back, they sold, you sold, others sold after', () => {
    near(prices({ 'linked-1': 3, holder: 9 }), line(
      [1 + priceRisePct(curve, amountUsd)! / 100, 1], [1, 2], [after(3_000_000), 3], [after(3_000_000 + q), 3], [after(4_200_000 + q), 3],
    ));
  });

  test("'Holding': no buy; SUI lowers the price from the step where it fell", () => {
    near(prices({ sui: 2 }, 6, { holding: q }), line([1, 2], [0.9, 4], [0.9 * after(q), 6]));
  });

  test('sales are blocked: your sale is not on the chart', () => {
    near(prices({ 'linked-1': 1, freeze: 4 }, 6, { holding: q }), line([1, 1], [after(3_000_000), 11]));
  });
});
