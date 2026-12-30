import { statSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { Snapshot } from '../../components/demo';
import recorded from '../../components/demo/snapshot.json';
import { fall, rows } from '../../components/landing/model';
import { model } from '../../components/token-screen/model';
import { buy, returnedUsd } from '../../lib/curve.ts';
import { CRACKING_CLUSTER_SUPPLY_PCT } from '../../lib/thresholds';
import type { Status } from '../../src/contracts';

// The snapshot gets overwritten, so expectations are computed from it instead of hardcoded.
const coins = recorded as unknown as Snapshot[];
const [uni, , , safe] = coins as [Snapshot, Snapshot, Snapshot, Snapshot];
const amountUsd = 2000;
const screen = ({ token, curve, clusters }: Snapshot, amount = amountUsd) =>
  model({ token: { data: token }, curve: { data: curve }, wider: { data: curve }, clusters: { data: clusters }, amountUsd: amount });

/** The same coin with another group: balances are in whole coins. An empty one means there is no group at all. */
function withGroup(coin: Snapshot, holds: number[], status: Status = 'ok'): Snapshot {
  const sells = holds.map((coins) => String(BigInt(coins) * 10n ** BigInt(coin.token.rights.token.decimals!)));
  const tokens = String(sells.reduce((sum, own) => sum + BigInt(own), 0n));
  const group = { ...uni.clusters.clusters.find((c) => c.kind === 'linked')!, tokens, supplyPct: 0.1, wallets: [] };
  const clusters = { ...coin.clusters, check: { ...coin.clusters.check, status }, clusters: holds.length ? [group] : [], largestHolder: null };
  return { ...coin, sells, clusters };
}
/** The same coin where the creator and its wallets hold this percentage of supply. */
function withCreator(coin: Snapshot, supplyPct: number): Snapshot {
  const creator = { ...coins[2]!.clusters.clusters.find((c) => c.kind === 'creator')!, supplyPct };
  return { ...coin, clusters: { ...coin.clusters, clusters: [creator, ...coin.clusters.clusters] } };
}
function withMint(coin: Snapshot, status: Status): Snapshot {
  const [mint, ...others] = coin.token.rights.checks;
  return { ...coin, token: { ...coin.token, rights: { ...coin.token.rights, checks: [{ ...mint, status }, ...others] } } };
}

describe('snapshot', () => {
  test('four coins, under 40 KB, without candles or wallet lists', () => {
    expect(coins.map((c) => c.token.rights.token.symbol)).toEqual(['Uni', 'FUD', 'TURBOS', 'TRUTH']);
    expect(statSync('components/demo/snapshot.json').size).toBeLessThan(40_000);
    for (const { token, clusters } of coins) {
      expect(token.liquidity.candles).toBeUndefined();
      for (const c of clusters.clusters) expect([c.links, c.members]).toEqual([[], undefined]);
    }
  });

  test('sells is the whole largest linked group: non-zero balances in ascending order', () => {
    expect(uni.sells.length).toBeGreaterThan(6);
    for (const { sells, clusters } of coins) {
      const own = sells.map(BigInt);
      expect(own.every((tokens, i) => tokens > 0n && (i === 0 || tokens >= own[i - 1]!))).toBe(true);
      expect(String(own.reduce((sum, tokens) => sum + tokens, 0n))).toBe(clusters.clusters.find((c) => c.kind === 'linked')?.tokens ?? '0');
    }
  });
});

describe('fall', () => {
  test.each([500, 2000, 20_000])('Uni at $%d: from your own exit to the amount of the token screen, six steps down', (amount) => {
    const { backUsd, steps } = fall(uni, amount);
    const { outcomes } = screen(uni, amount);
    expect(backUsd).toBe(outcomes.find((o) => o.id === 'you')!.usd);
    expect(steps).toHaveLength(6);
    expect(steps.at(-1)).toEqual({ sold: uni.sells.length, usd: outcomes.find((o) => o.id === 'linked')!.usd });
    steps.forEach(({ sold, usd }, i) => {
      expect(sold).toBeGreaterThan(steps[i - 1]?.sold ?? 0);
      expect(usd).toBeLessThan(steps[i - 1]?.usd ?? backUsd!);
    });
  });

  test('a step is the first wallet after which the amount is not above its part of the way', () => {
    // Equal balances: every wallet lowers the amount almost equally, so the steps have the same number of wallets.
    const { backUsd, steps } = fall(withGroup(uni, Array<number>(60).fill(100)), amountUsd);
    const end = steps.at(-1)!.usd;
    steps.forEach(({ sold, usd }, i) => {
      expect(usd).toBeLessThanOrEqual(backUsd! - ((backUsd! - end) * (i + 1)) / 6 + 1e-9);
      expect(Math.abs(sold - 10 * (i + 1))).toBeLessThanOrEqual(1);
    });
  });

  test('one wallet holds everything: the last drop is not split into made-up steps', () => {
    expect(fall(withGroup(uni, [1, 1, 1, 1, 1, 1, 1, 5_000_000]), amountUsd).steps.map((s) => s.sold)).toEqual([8]);
  });

  test('up to six wallets: one step per wallet', () => {
    expect(fall(withGroup(uni, [1, 20, 3_000_000]), amountUsd).steps.map((s) => s.sold)).toEqual([1, 2, 3]);
    expect(fall(withGroup(uni, [1, 2, 3, 4, 5, 6_000_000]), amountUsd).steps.map((s) => s.sold)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  test('there is no group or it is beyond the grid: no steps, your own exit is known', () => {
    const backUsd = returnedUsd(uni.curve, amountUsd);
    expect(fall(withGroup(uni, []), amountUsd)).toEqual({ backUsd, steps: [] });
    expect(fall(withGroup(uni, [1, 1_000_000_000]), amountUsd)).toEqual({ backUsd, steps: [] });
  });
});

describe('rows', () => {
  const row = (coin: Snapshot, amount = amountUsd) => rows([coin], amount)[0]!;

  test('the amount and the verdict are those of the token screen; a tick only for solid', () => {
    for (const amount of [100, 2000, 20_000]) {
      rows(coins, amount).forEach((r, i) => {
        const { answer, verdict } = screen(coins[i]!, amount);
        expect(r).toMatchObject({ symbol: coins[i]!.token.rights.token.symbol, sumUsd: answer.sumUsd, solid: verdict!.level === 'solid' });
        expect(r.ice === 'holds').toBe(r.solid);
      });
    }
  });

  test('the group takes more than your own exit: it is named, even when minting is open', () => {
    const linked = `${uni.sells.length} linked wallets`;
    // At $2,000 the pool itself takes more than the group.
    expect(row(uni, 500)).toMatchObject({ reason: linked, ice: 'through', solid: false });
    expect(row(withMint(uni, 'danger'), 500).reason).toBe(linked);
  });

  test('a live mint right comes before a thin pool', () => {
    expect(row(withMint(withGroup(uni, []), 'danger'), 20_000).reason).toBe('Can mint more');
  });

  test('the loss is on your own exit: thin pool, even when the wallets are not checked or the group is small', () => {
    expect(row(withGroup(uni, [], 'unknown'), 20_000).reason).toBe('Thin pool');
    expect(row(withGroup(uni, [1, 1, 1]), 20_000).reason).toBe('Thin pool');
  });

  test('wallets not checked: it says so, without a tick', () => {
    expect(row(withGroup(safe, [], 'unknown'), 100)).toMatchObject({ reason: 'Linked wallets not checked', ice: 'cracks', solid: false });
  });

  test("nothing found: 'No linked wallets' with a tick; a group that hardly matters is named", () => {
    expect(row(withGroup(safe, []), 100)).toMatchObject({ reason: 'No linked wallets', ice: 'holds', solid: true });
    expect(row(withGroup(safe, [1, 1, 1]), 100)).toMatchObject({ reason: '3 linked wallets', ice: 'holds', solid: true });
  });

  test("a large creator share is named before the wallets: 'No linked wallets' next to it would be untrue", () => {
    for (const holds of [[], [1, 1, 1]]) {
      expect(row(withCreator(withGroup(safe, holds), CRACKING_CLUSTER_SUPPLY_PCT), 100).reason).toBe(`Creator holds ${CRACKING_CLUSTER_SUPPLY_PCT}%`);
    }
    expect(row(withCreator(withGroup(safe, []), 39.85), 100)).toMatchObject({ reason: 'Creator holds 40%', ice: 'holds', solid: true });
    expect(row(withCreator(withGroup(safe, []), CRACKING_CLUSTER_SUPPLY_PCT - 1), 100).reason).toBe('No linked wallets');
    expect(row(withCreator(withGroup(safe, [], 'unknown'), 54), 100).reason).toBe('Linked wallets not checked');
  });

  test('groups were found but all their balances are zero: it says so', () => {
    const empty = { ...withGroup(safe, [0]), sells: [] };
    expect(row(empty, 100)).toMatchObject({ reason: 'Linked wallets hold 0%', ice: 'holds', solid: true });
  });

  test('they sell more than the curve covers: the amount is an upper bound, and it does not make the ice hold', () => {
    const far = row(withGroup(uni, [1_000_000_000]));
    expect(far).toMatchObject({ atMost: true, ice: 'through', solid: false });
    expect(far.sumUsd).toBeGreaterThan(0);
    // Your coins cannot sell for more than the last segment of the curve; +1 is "under $X" rounded up.
    const [before, last] = uni.curve.sell.slice(-2) as [{ tokens: number; usd: number }, { tokens: number; usd: number }];
    const price = (last.usd - before.usd) / (last.tokens - before.tokens);
    expect(far.sumUsd).toBeLessThanOrEqual(buy(uni.curve, amountUsd)! * price + 1);
  });

  test('no amount, no stroke', () => {
    const { token } = uni.token.rights;
    const blind = { ...uni, token: { ...uni.token, rights: { ...uni.token.rights, token: { ...token, decimals: null } } } };
    expect(row(blind)).toMatchObject({ sumUsd: null, ice: undefined, solid: false });
  });
});
