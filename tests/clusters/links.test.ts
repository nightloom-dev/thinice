import { describe, expect, test } from 'vitest';
import { linkWallets } from '../../lib/clusters/links.ts';
import type { RawClusterData, Transfer } from '../../lib/clusters/types.ts';

const boughtAt = '2026-12-22T12:00:00.000Z';   // does not affect links

/** Buyers in different checkpoints with the same size: no weak pair. */
function data(addresses: string[], extra: Partial<RawClusterData> = {}): RawClusterData {
  return {
    buyers: addresses.map((address, i) => ({ address, checkpoint: i, boughtAt, amount: 1000n })),
    funders: new Map(),
    funderRecipients: new Map(),
    transfers: [],
    ...extra,
  };
}
const fundedBy = (funder: string, addresses: string[], recipients: number): Partial<RawClusterData> => ({
  funders: new Map(addresses.map((a) => [a, funder])),
  // every recipient twice: distinct addresses are counted, not transfers
  funderRecipients: new Map([[funder, Array.from({ length: recipients * 2 }, (_, i) => `r${i % recipients}`)]]),
});
const send = (from: string, to: string): Transfer => ({ from, to });
const wallets = (d: RawClusterData, creator: string | null = null, hubs?: Map<string, string>) =>
  linkWallets(d, creator, hubs).map((g) => [g.kind, [...g.wallets].sort()]);
const abc = ['a', 'b', 'c'];

describe('shared funding source and hubs', () => {
  test('links; 50 recipients is not a hub yet', () => {
    const [group] = linkWallets(data(abc, fundedBy('f', abc, 50)), null);
    expect(group).toEqual({
      kind: 'linked',
      wallets: abc,
      links: [{ from: 'a', to: 'b', type: 'funding' }, { from: 'a', to: 'c', type: 'funding' }],
    });
  });
  test('51 recipients is a hub, does not link', () => {
    expect(wallets(data(abc, fundedBy('f', abc, 51)))).toEqual([]);
  });
  test('an exchange from the list does not link even with few recipients', () => {
    expect(wallets(data(abc, fundedBy('cex', abc, 3)), null, new Map([['cex', 'src']]))).toEqual([]);
  });
  test('the recipients of the source are unknown: no link', () => {
    expect(wallets(data(abc, { funders: new Map(abc.map((a) => [a, 'f'])) }))).toEqual([]);
  });
  test('a source that bought too is part of the group', () => {
    expect(wallets(data(abc, fundedBy('a', ['b', 'c'], 2)))).toEqual([['linked', abc]]);
  });
});

describe('transfers', () => {
  test('a direct transfer links, the recipient is part of the group', () => {
    expect(wallets(data(['a', 'b'], { transfers: [send('a', 'x'), send('b', 'x')] }))).toEqual([['linked', ['a', 'b', 'x']]]);
  });
  test('two hops are included, a third is not', () => {
    const transfers = [send('y', 'z'), send('x', 'y'), send('a', 'x')];
    expect(wallets(data(['a'], { transfers }))).toEqual([['linked', ['a', 'x', 'y']]]);
  });
  test('a transfer to an exchange address does not link', () => {
    const transfers = abc.map((a) => send(a, 'cex'));
    expect(wallets(data(abc, { transfers }), null, new Map([['cex', 'src']]))).toEqual([]);
  });
  const many = (from: string, n: number) => Array.from({ length: n }, (_, i) => send(from, `r${i}`));
  const toCex = abc.map((a) => send(a, 'cex'));

  test('not on the list: a recipient with 50 funded addresses links, with 51 it does not', () => {
    const d = (n: number) => data(abc, { transfers: toCex, funderRecipients: fundedBy('cex', [], n).funderRecipients! });
    expect(wallets(d(50))).toEqual([['linked', ['a', 'b', 'c', 'cex']]]);
    expect(wallets(d(51))).toEqual([]);
  });
  test('not on the list: 50 outgoing transfers is not a hub, 51 is a hub', () => {
    const d = (n: number) => data(['a'], { transfers: [send('a', 'cex'), ...many('cex', n)] });
    expect(wallets(d(50))[0]?.[1]).toHaveLength(52);
    expect(wallets(d(51))).toEqual([]);
  });
  test('a buyer with 51 recipients gives the same group as with 50: it is not a hub', () => {
    for (const n of [50, 51]) {
      const [group] = wallets(data(['a'], { transfers: many('a', n) }));
      expect([group?.[0], group?.[1]?.length]).toEqual(['linked', n + 1]);
    }
  });
  test('two addresses are not enough for a group', () => {
    expect(wallets(data(['a'], { transfers: [send('a', 'b')] }))).toEqual([]);
  });
});

describe('weak links', () => {
  const buyers = (...rows: [number, bigint][]): RawClusterData =>
    data([], { buyers: rows.map(([checkpoint, amount], i) => ({ address: abc[i]!, checkpoint, boughtAt, amount })) });

  test('one alone does not link: only the checkpoint or only the size', () => {
    expect(wallets(buyers([1, 100n], [1, 200n], [1, 400n]))).toEqual([]);
    expect(wallets(buyers([1, 100n], [2, 100n], [3, 100n]))).toEqual([]);
  });
  test('both together link, a difference of exactly 10% is close', () => {
    const [group] = linkWallets(buyers([1, 1100n], [1, 1000n], [1, 1000n]), null);
    expect(group?.wallets).toEqual(abc);
    expect(group?.links.map((l) => l.type)).toEqual(['checkpoint', 'size', 'checkpoint', 'size', 'checkpoint', 'size']);
  });
  test('a difference above 10% is not close', () => {
    expect(wallets(buyers([1, 1101n], [1, 1000n], [1, 1000n]))).toEqual([]);
  });
});

describe('creator group', () => {
  test('the creator and its distribution are separate and not part of linked', () => {
    const transfers = [send('dev', 'a'), send('a', 'w')];
    const d = data(['a', 'b', 'c', 'd'], { ...fundedBy('f', ['a', 'b', 'c', 'd'], 4), transfers });
    expect(wallets(d, 'dev')).toEqual([
      ['creator', ['a', 'dev', 'w']],
      ['linked', ['b', 'c', 'd']],
    ]);
  });
  test('a distribution to more than 50 addresses stays a creator group', () => {
    const transfers = Array.from({ length: 60 }, (_, i) => send('dev', `r${i}`));
    const [group] = linkWallets(data([], { transfers }), 'dev');
    expect([group?.kind, group?.wallets.length]).toEqual(['creator', 61]);
  });
  test('an exchange on the distribution path does not pull its clients into creator', () => {
    const transfers = [send('dev', 'cex'), ...Array.from({ length: 51 }, (_, i) => send('cex', `r${i}`))];
    expect(wallets(data([], { transfers }), 'dev')).toEqual([['creator', ['dev']]]);
  });
  test('a creator with 51 recipients of coins and funding gives the same groups as with 50', () => {
    for (const n of [50, 51]) {
      const transfers = Array.from({ length: n }, (_, i) => send('dev', `w${i}`));
      const groups = linkWallets(data(abc, { ...fundedBy('dev', abc, n), transfers }), 'dev');
      expect(groups.map((g) => [g.kind, g.wallets.length])).toEqual([['creator', n + 1], ['linked', 3]]);
    }
  });
  test('a buyer that is a funding source with 51 recipients links, same as with 50', () => {
    for (const n of [50, 51]) {
      expect(wallets(data(abc, fundedBy('a', ['b', 'c'], n)))).toEqual([['linked', abc]]);
    }
  });
  test('a creator without a distribution is a group of one', () => {
    expect(wallets(data([]), 'dev')).toEqual([['creator', ['dev']]]);
  });
});
