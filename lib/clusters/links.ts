// Связи кошельков и группы из них (SPEC §5.3, шаги 4–6). Чистая функция, сети нет.
import type { Cluster } from '../../src/contracts/clusters.ts';
import { CLOSE_SIZE_PCT, CLUSTER_MIN_ADDRESSES, HUB_RECIPIENTS, TRANSFER_HOPS_MAX } from '../thresholds.ts';
import type { Buyer, RawClusterData, Transfer } from './types.ts';

export type Group = Pick<Cluster, 'kind' | 'wallets' | 'links'>;
type Link = Cluster['links'][number];

// A-24: адреса бирж и мостов, адрес → ссылка на источник. Проверенных адресов пока нет,
// хабы ловит правило «больше 50 получателей» — одно для денег и для пересылок.
const KNOWN_HUBS: ReadonlyMap<string, string> = new Map();

/** Пересылки от стартовых адресов и дальше, не глубже TRANSFER_HOPS_MAX переходов. */
function walk(start: string[], transfers: Transfer[], skip: (a: string) => boolean): Link[] {
  const links = new Map<string, Link>();
  const seen = new Set(start);
  let front = start;
  for (let hop = 0; hop < TRANSFER_HOPS_MAX; hop++) {
    const from = new Set(front);
    front = [];
    for (const t of transfers) {
      if (!from.has(t.from) || t.from === t.to || skip(t.from) || skip(t.to)) continue;
      links.set(`${t.from} ${t.to}`, { from: t.from, to: t.to, type: 'transfer' });
      if (!seen.has(t.to)) {
        seen.add(t.to);
        front.push(t.to);
      }
    }
  }
  return [...links.values()];
}

/** Общий источник денег: звезда от источника, если он сам покупатель, иначе от первого из получивших. */
function funding(data: RawClusterData, buyers: Buyer[], isHub: (a: string) => boolean): Link[] {
  const funded = new Map<string, string[]>();
  for (const { address } of buyers) {
    const funder = data.funders.get(address);
    if (funder === undefined || funder === address) continue;
    funded.set(funder, [...(funded.get(funder) ?? []), address]);
  }
  const addresses = new Set(buyers.map((b) => b.address));
  return [...funded].flatMap(([funder, children]) => {
    if (!data.funderRecipients.has(funder) || isHub(funder)) return [];
    const [root, ...rest] = addresses.has(funder) ? [funder, ...children] : children;
    return rest.map((to): Link => ({ from: root!, to, type: 'funding' }));
  });
}

/**
 * Хаб: адрес из списка либо посторонний с больше чем HUB_RECIPIENTS разных получателей денег или монеты.
 * Ранние покупатели и создатель — предмет проверки (SPEC §5.3, шаг 6): по числу получателей их не отсеиваем.
 */
export function hubs(data: RawClusterData, creator: string | null, knownHubs: ReadonlyMap<string, string> = KNOWN_HUBS): (a: string) => boolean {
  const checked = new Set([creator, ...data.buyers.map((b) => b.address)]);
  const sent = new Map<string, Set<string>>();
  for (const { from, to } of data.transfers) {
    if (from !== to) sent.set(from, (sent.get(from) ?? new Set()).add(to));
  }
  return (a) =>
    knownHubs.has(a) ||
    (!checked.has(a) &&
      (new Set(data.funderRecipients.get(a)).size > HUB_RECIPIENTS || (sent.get(a)?.size ?? 0) > HUB_RECIPIENTS));
}

/** Слабые связи: засчитываются только вдвоём — один чекпоинт и размер в пределах CLOSE_SIZE_PCT от меньшего. */
function weak(buyers: Buyer[]): Link[] {
  return buyers.flatMap((a, i) =>
    buyers.slice(i + 1).flatMap((b): Link[] => {
      const [low, high] = a.amount < b.amount ? [a.amount, b.amount] : [b.amount, a.amount];
      if (a.checkpoint !== b.checkpoint || (high - low) * 100n > low * BigInt(CLOSE_SIZE_PCT)) return [];
      return (['checkpoint', 'size'] as const).map((type) => ({ from: a.address, to: b.address, type }));
    }),
  );
}

/** Union-find: компоненты связности по связям. */
function components(links: Link[]): { wallets: string[]; links: Link[] }[] {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    const p = parent.get(x) ?? x;
    if (p === x) return x;
    const root = find(p);
    parent.set(x, root);
    return root;
  };
  for (const { from, to } of links) parent.set(find(from), find(to));
  const groups = new Map<string, { wallets: Set<string>; links: Link[] }>();
  for (const link of links) {
    const root = find(link.from);
    const group = groups.get(root) ?? { wallets: new Set<string>(), links: [] };
    group.wallets.add(link.from).add(link.to);
    group.links.push(link);
    groups.set(root, group);
  }
  return [...groups.values()].map((g) => ({ wallets: [...g.wallets], links: g.links }));
}

/**
 * Группа creator (создатель и те, кому он раздал монеты) и группы linked от CLUSTER_MIN_ADDRESSES адресов.
 * Адреса группы creator в linked не попадают.
 */
export function linkWallets(data: RawClusterData, creator: string | null, knownHubs = KNOWN_HUBS): Group[] {
  const isHub = hubs(data, creator, knownHubs);
  const given = creator === null ? [] : walk([creator], data.transfers, isHub);
  const team = new Set(creator === null ? [] : [creator, ...given.map((l) => l.to)]);
  const buyers = data.buyers.filter((b) => !team.has(b.address) && !knownHubs.has(b.address));
  const links = [
    ...funding(data, buyers, isHub),
    ...walk(buyers.map((b) => b.address), data.transfers, (a) => isHub(a) || team.has(a)),
    ...weak(buyers),
  ];
  const linked = components(links)
    .filter((g) => g.wallets.length >= CLUSTER_MIN_ADDRESSES)
    .map((g): Group => ({ kind: 'linked', ...g }));
  return team.size ? [{ kind: 'creator', wallets: [...team], links: given }, ...linked] : linked;
}
