import { describe, expect, test } from 'vitest';
import { linkWallets } from '../../lib/clusters/links.ts';
import type { RawClusterData, Transfer } from '../../lib/clusters/types.ts';

const boughtAt = '2026-12-22T12:00:00.000Z';   // на связи не влияет

/** Покупатели в разных чекпоинтах с одним размером: слабой пары нет. */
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
  // каждый получатель дважды: считаются разные адреса, а не переводы
  funderRecipients: new Map([[funder, Array.from({ length: recipients * 2 }, (_, i) => `r${i % recipients}`)]]),
});
const send = (from: string, to: string): Transfer => ({ from, to });
const wallets = (d: RawClusterData, creator: string | null = null, hubs?: Map<string, string>) =>
  linkWallets(d, creator, hubs).map((g) => [g.kind, [...g.wallets].sort()]);
const abc = ['a', 'b', 'c'];

describe('общий источник денег и хабы', () => {
  test('склеивает; 50 получателей — ещё не хаб', () => {
    const [group] = linkWallets(data(abc, fundedBy('f', abc, 50)), null);
    expect(group).toEqual({
      kind: 'linked',
      wallets: abc,
      links: [{ from: 'a', to: 'b', type: 'funding' }, { from: 'a', to: 'c', type: 'funding' }],
    });
  });
  test('51 получатель — хаб, не склеивает', () => {
    expect(wallets(data(abc, fundedBy('f', abc, 51)))).toEqual([]);
  });
  test('биржа из списка не склеивает и при малом числе получателей', () => {
    expect(wallets(data(abc, fundedBy('cex', abc, 3)), null, new Map([['cex', 'src']]))).toEqual([]);
  });
  test('получатели источника неизвестны — связи нет', () => {
    expect(wallets(data(abc, { funders: new Map(abc.map((a) => [a, 'f'])) }))).toEqual([]);
  });
  test('источник, сам купивший, входит в группу', () => {
    expect(wallets(data(abc, fundedBy('a', ['b', 'c'], 2)))).toEqual([['linked', abc]]);
  });
});

describe('пересылки', () => {
  test('прямая пересылка склеивает, получатель входит в группу', () => {
    expect(wallets(data(['a', 'b'], { transfers: [send('a', 'x'), send('b', 'x')] }))).toEqual([['linked', ['a', 'b', 'x']]]);
  });
  test('два перехода входят, третий — нет', () => {
    const transfers = [send('y', 'z'), send('x', 'y'), send('a', 'x')];
    expect(wallets(data(['a'], { transfers }))).toEqual([['linked', ['a', 'x', 'y']]]);
  });
  test('пересылка на адрес биржи не склеивает', () => {
    const transfers = abc.map((a) => send(a, 'cex'));
    expect(wallets(data(abc, { transfers }), null, new Map([['cex', 'src']]))).toEqual([]);
  });
  const many = (from: string, n: number) => Array.from({ length: n }, (_, i) => send(from, `r${i}`));
  const toCex = abc.map((a) => send(a, 'cex'));

  test('без списка: получатель с 50 адресами по деньгам склеивает, с 51 — нет', () => {
    const d = (n: number) => data(abc, { transfers: toCex, funderRecipients: fundedBy('cex', [], n).funderRecipients! });
    expect(wallets(d(50))).toEqual([['linked', ['a', 'b', 'c', 'cex']]]);
    expect(wallets(d(51))).toEqual([]);
  });
  test('без списка: 50 исходящих пересылок — не хаб, 51 — хаб', () => {
    const d = (n: number) => data(['a'], { transfers: [send('a', 'cex'), ...many('cex', n)] });
    expect(wallets(d(50))[0]?.[1]).toHaveLength(52);
    expect(wallets(d(51))).toEqual([]);
  });
  test('покупатель с 51 получателем даёт ту же группу, что и с 50: он не хаб', () => {
    for (const n of [50, 51]) {
      const [group] = wallets(data(['a'], { transfers: many('a', n) }));
      expect([group?.[0], group?.[1]?.length]).toEqual(['linked', n + 1]);
    }
  });
  test('двух адресов для группы мало', () => {
    expect(wallets(data(['a'], { transfers: [send('a', 'b')] }))).toEqual([]);
  });
});

describe('слабые связи', () => {
  const buyers = (...rows: [number, bigint][]): RawClusterData =>
    data([], { buyers: rows.map(([checkpoint, amount], i) => ({ address: abc[i]!, checkpoint, boughtAt, amount })) });

  test('по одной не склеивают: только чекпоинт или только размер', () => {
    expect(wallets(buyers([1, 100n], [1, 200n], [1, 400n]))).toEqual([]);
    expect(wallets(buyers([1, 100n], [2, 100n], [3, 100n]))).toEqual([]);
  });
  test('обе вместе склеивают, разница ровно 10% — близко', () => {
    const [group] = linkWallets(buyers([1, 1100n], [1, 1000n], [1, 1000n]), null);
    expect(group?.wallets).toEqual(abc);
    expect(group?.links.map((l) => l.type)).toEqual(['checkpoint', 'size', 'checkpoint', 'size', 'checkpoint', 'size']);
  });
  test('разница больше 10% — не близко', () => {
    expect(wallets(buyers([1, 1101n], [1, 1000n], [1, 1000n]))).toEqual([]);
  });
});

describe('группа creator', () => {
  test('создатель и его раздача — отдельно, в linked не входят', () => {
    const transfers = [send('dev', 'a'), send('a', 'w')];
    const d = data(['a', 'b', 'c', 'd'], { ...fundedBy('f', ['a', 'b', 'c', 'd'], 4), transfers });
    expect(wallets(d, 'dev')).toEqual([
      ['creator', ['a', 'dev', 'w']],
      ['linked', ['b', 'c', 'd']],
    ]);
  });
  test('раздача больше 50 адресов остаётся группой creator', () => {
    const transfers = Array.from({ length: 60 }, (_, i) => send('dev', `r${i}`));
    const [group] = linkWallets(data([], { transfers }), 'dev');
    expect([group?.kind, group?.wallets.length]).toEqual(['creator', 61]);
  });
  test('биржа на пути раздачи не собирает своих клиентов в creator', () => {
    const transfers = [send('dev', 'cex'), ...Array.from({ length: 51 }, (_, i) => send('cex', `r${i}`))];
    expect(wallets(data([], { transfers }), 'dev')).toEqual([['creator', ['dev']]]);
  });
  test('создатель с 51 получателем монеты и денег даёт те же группы, что и с 50', () => {
    for (const n of [50, 51]) {
      const transfers = Array.from({ length: n }, (_, i) => send('dev', `w${i}`));
      const groups = linkWallets(data(abc, { ...fundedBy('dev', abc, n), transfers }), 'dev');
      expect(groups.map((g) => [g.kind, g.wallets.length])).toEqual([['creator', n + 1], ['linked', 3]]);
    }
  });
  test('покупатель-источник денег с 51 получателем склеивает, как с 50', () => {
    for (const n of [50, 51]) {
      expect(wallets(data(abc, fundedBy('a', ['b', 'c'], n)))).toEqual([['linked', abc]]);
    }
  });
  test('создатель без раздачи — группа из него одного', () => {
    expect(wallets(data([]), 'dev')).toEqual([['creator', ['dev']]]);
  });
});
