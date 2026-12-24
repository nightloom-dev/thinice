import { describe, expect, test } from 'vitest';
import { boughtIn, mapSellers, soldRaw, walletGroups } from '../../components/map/model.ts';
import type { Cluster, ClusterReport } from '../../src/contracts';

const at = (seconds: number) => new Date(Date.UTC(2026, 0, 1) + seconds * 1_000).toISOString();
const wallet = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;
const members = (...list: [tokens: string, seconds: number | null][]) => list.map(([tokens, s], i) => ({ address: wallet(i + 1), tokens, boughtAt: s === null ? null : at(s) }));
const seconds = (...list: (number | null)[]) => boughtIn(members(...list.map((s): [string, number | null] => ['1', s])));

const own = members(['700', 0], ['0', 12], ['200', 40], ['100', null]);
const cluster = (over: Partial<Cluster> = {}): Cluster => ({
  id: 'linked-1', kind: 'linked', wallets: own.map(({ address }) => address), tokens: '1000', supplyPct: 5, netChange24h: '0', valueUsd: null, links: [], members: own, ...over,
});
const report = (clusters: Cluster[], largestHolder: ClusterReport['largestHolder'] = null): ClusterReport => ({
  check: { id: 'clusters', status: 'warn', title: 'Linked wallets', detail: '', source: 'Sui GraphQL' }, clusters, largestHolder, analysedWallets: 4,
  stamp: { source: 'Sui GraphQL', at: at(0) },
});

describe('за сколько купила группа', () => {
  test('все купили — «all», переслали кому-то — считаем только купивших', () => {
    expect(seconds(0, 12, 40)).toBe('all in 40 seconds');
    expect(seconds(null, 0, 40)).toBe('2 bought in 40 seconds');
    expect(seconds(5, 5)).toBe('all in 1 second');
  });

  test('единицы крупнее, округление вверх', () => {
    expect(seconds(0, 121)).toBe('all in 3 minutes');
    expect(seconds(0, 7_201)).toBe('all in 3 hours');
    expect(seconds(0, 86_400)).toBe('all in 24 hours');
  });

  test('дольше суток или меньше двух покупок — фразы нет', () => {
    for (const list of [[0, 86_401], [0, null], [null, null], []]) expect(seconds(...list)).toBeNull();
  });
});

describe('доли по кошелькам', () => {
  test('доля и время — из members, подпись группы говорит, за сколько купили', () => {
    const [group] = walletGroups(mapSellers(report([cluster()])));
    expect(group!.wallets.map(({ supplyPct }) => supplyPct)).toEqual([3.5, 0, 1, 0.5]);
    expect(group!.wallets.map(({ boughtAt }) => boughtAt)).toEqual([at(0), at(12), at(40), null]);
    expect(group!.note).toBe('4 linked wallets\n3 bought in 40 seconds\n5% of supply');
  });

  test('нажатые продают свой остаток, вся группа — ровно её tokens', () => {
    const sellers = mapSellers(report([cluster({ tokens: '1003' })]));   // сумма members — 1000: группу и остатки сняли не в один миг
    const sold = (...n: number[]) => soldRaw(sellers, new Set(n.map(wallet)));
    expect(sold()).toBe(0n);
    expect(sold(1)).toBe(700n);
    expect(sold(2)).toBe(0n);
    expect(sold(3, 4)).toBe(300n);
    expect(sold(1, 2, 3, 4)).toBe(1003n);
  });

  test('старый кэш без members — доли неизвестны, нажатые делят группу поровну', () => {
    const sellers = mapSellers(report([cluster({ members: undefined })]));
    const [group] = walletGroups(sellers);
    expect(group!.note).toBe('4 linked wallets\n5% of supply');
    expect(group!.wallets).toEqual(own.map(({ address }) => ({ address, supplyPct: null })));
    expect(soldRaw(sellers, new Set([wallet(2)]))).toBe(250n);
  });
});
