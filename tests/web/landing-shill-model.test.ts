// The snapshot gets overwritten, so expectations are computed from it instead of hardcoded.
import { describe, expect, test } from 'vitest';
import type { Snapshot } from '../../components/demo';
import { backText, penText, sharePct } from '../../components/ink/pen.ts';
import { times } from '../../components/landing/layout.ts';
import { coins, rows } from '../../components/landing/model.ts';
import { answers, type Say, words } from '../../components/landing/shill-model.ts';
import { largestLinked, sellers, toTokens } from '../../components/token-screen/model';
import { queueUsd } from '../../lib/curve.ts';
import type { Cluster, Status } from '../../src/contracts';

const [uni, fud, turbos, truth] = coins as [Snapshot, Snapshot, Snapshot, Snapshot];
const sums = [500, 3_000, 20_000];
const said: Say = { early: 'Hidden gem', team: 'No rug', size: 'Aped $3k', moon: '10x soon' };
const ask = (coin: Snapshot, say: Partial<Say> = {}) => answers(coin, { ...said, ...say });

/** The same coin with other groups and another status of the wallet check. */
const withGroups = (coin: Snapshot, status: Status, clusters: Cluster[], sells: string[] = []): Snapshot =>
  ({ ...coin, sells, clusters: { ...coin.clusters, clusters, check: { ...coin.clusters.check, status } } });
const linked = largestLinked(uni.clusters)!;
const creator = turbos.clusters.clusters.find((c) => c.kind === 'creator')!;

test("words: an amount is read from every 'Aped …', there are four coins", () => {
  expect(words.size.map((word) => Number(word.replace('Aped $', '').replace('k', '000')))).toEqual(sums);
  expect(coins).toHaveLength(4);
});

describe('size', () => {
  test('the amount, the stroke and the tick are the same as in rows()', () => {
    for (const coin of coins) {
      words.size.forEach((size, i) => {
        const { sumUsd, atMost, ice, solid } = rows([coin], sums[i]!)[0]!;
        expect(ask(coin, { size }).size).toEqual({ pen: `${backText(sumUsd!, atMost)} back`, ice, solid });
      });
    }
  });

  test('no amount: no answer, no stroke, no tick', () => {
    const { rights } = uni.token;
    const blind = { ...uni, token: { ...uni.token, rights: { ...rights, token: { ...rights.token, decimals: null } } } };
    expect(ask(blind).size).toEqual({});
  });
});

describe('moon', () => {
  test('Uni: the remainder to invested when every seller found left earlier is queueUsd', () => {
    words.size.forEach((size, i) => {
      const all = sellers(uni.clusters).reduce((sum, { tokens }) => sum + BigInt(tokens), 0n);
      const left = queueUsd(uni.curve, sums[i]!, toTokens(String(all), uni.token.rights.token.decimals!))!;
      expect(ask(uni, { size }).moon).toEqual({ pen: `${times(left / sums[i]!)} if they sell first`, ice: 'through' });
    });
  });

  test('words about growth are always crossed out and have no tick, even when the coin holds', () => {
    expect(ask(truth).size.solid).toBe(true);
    for (const coin of coins) {
      for (const moon of words.moon) {
        const { ice, solid } = ask(coin, { moon }).moon;
        expect(ice).toMatch(/^(cracks|through)$/);
        expect(solid).toBeUndefined();
      }
    }
  });

  test('an upper bound is called a bound and is not rounded down', () => {
    expect([times(0.0142, true), times(0.0142), times(0.002, true)]).toEqual(['under 0.015x', '0.014x', 'under 0.01x']);
    expect(ask(turbos).moon.pen).toMatch(/^under [\d.]+x after they sell$/);
  });

  test('no sellers found: no answer', () => {
    const alone = withGroups(uni, 'ok', []);
    expect(ask({ ...alone, clusters: { ...alone.clusters, largestHolder: null } }).moon).toEqual({});
  });
});

describe('early', () => {
  test('there is a group: how many wallets and what share; crossed out from the verdict threshold', () => {
    expect(ask(uni).early).toEqual({ pen: `${uni.sells.length} linked wallets hold ${sharePct(linked.supplyPct)}`, ice: 'cracks' });
    expect(ask(withGroups(uni, 'warn', [{ ...linked, supplyPct: 4.99 }], ['1'])).early).toEqual({ pen: '1 linked wallet holds 4.99%', ice: undefined });
  });

  test("the check is incomplete but linked ones were found: 'at least …' without a share; crossed out from the same threshold", () => {
    expect(fud.clusters.check.status).toBe('unknown');
    expect(ask(fud).early).toEqual({ pen: `at least ${fud.sells.length} linked wallets`, ice: undefined });
    expect(ask(withGroups(uni, 'unknown', [{ ...linked, supplyPct: 4.99 }], ['1'])).early).toEqual({ pen: 'at least 1 linked wallet', ice: undefined });
    expect(ask(withGroups(uni, 'unknown', [linked], uni.sells)).early).toEqual({ pen: `at least ${uni.sells.length} linked wallets`, ice: 'cracks' });
  });

  test("'no linked wallets' only after a complete check and without a single group", () => {
    expect(ask(withGroups(uni, 'ok', [])).early).toEqual({ pen: 'no linked wallets' });
    expect(ask(withGroups(uni, 'ok', [{ ...linked, tokens: '0', supplyPct: 0 }])).early).toEqual({ pen: 'linked wallets hold 0%' });
    expect(ask(withGroups(uni, 'unknown', [])).early).toEqual({});
  });
});

describe('team', () => {
  test('a creator right matters more than its share, the share counts from 5%', () => {
    expect(ask(turbos).team).toEqual({ pen: 'can mint more', ice: 'cracks' });
    expect(ask(withGroups(turbos, 'ok', [{ ...creator, supplyPct: 40 }])).team.pen).toBe('can mint more');
    expect(ask(withGroups(uni, 'ok', [{ ...creator, supplyPct: 40.2 }])).team).toEqual({ pen: 'creator holds 40%', ice: 'cracks' });
    expect(ask(withGroups(uni, 'ok', [{ ...creator, supplyPct: 4.99 }])).team).toEqual({ pen: 'can’t be checked' });
  });

  test("the team name is not checked for any coin; a clean check does not mean an 'honest team'", () => {
    for (const coin of coins) expect(ask(coin, { team: 'Doxxed dev' }).team).toEqual({ pen: 'can’t be checked' });
    for (const team of ['Based team', 'No rug']) expect(ask(truth, { team }).team).toEqual({ pen: 'can’t be checked' });
  });
});

test('pen: up to five words, lowercase, without a period or forbidden words', () => {
  for (const coin of coins) {
    for (const size of words.size) {
      for (const { pen } of Object.values(ask(coin, { size }))) {
        if (pen === undefined) continue;
        expect(pen.split(' ').length).toBeLessThanOrEqual(5);
        expect(pen).toBe(penText(pen));
        expect(pen).not.toMatch(/^[A-Z]|\.$/);
        expect(pen).not.toMatch(/scam|insider|sniper|risk|one owner|already up/i);
      }
    }
  }
});
