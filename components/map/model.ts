import { HOUR_MS } from '../../lib/thresholds.ts';
import type { Cluster, ClusterReport } from '../../src/contracts';
import { count, sharePct } from '../ink/pen.ts';
import type { WalletGroup } from '../ink/wallets.tsx';
import { events } from '../token-screen/scenario.ts';

type Holder = NonNullable<ClusterReport['largestHolder']>;

export interface MapSeller {
  id: string;
  title: string;
  pen: string;
  group?: Cluster;                  // missing: the largest holder outside the groups
  wallets: string[];
  tokens: bigint;
  supplyPct: number;
  known?: Holder;                   // the largest holder, if in this group: without `members` only its share is known
}

export function mapSellers(report: ClusterReport): MapSeller[] {
  const holder = report.largestHolder;
  return events({ report }).flatMap(({ id, title, pen }) => {
    const group = report.clusters.find((c) => c.id === id);
    const owner = group ?? holder!;
    const wallets = group ? group.wallets : [holder!.address];
    const known = holder && wallets.includes(holder.address) ? holder : undefined;
    return wallets.length ? [{ id, title, pen, group, wallets, tokens: BigInt(owner.tokens), supplyPct: owner.supplyPct, known }] : [];
  });
}

/** A wallet that was sent the coin didn't buy it and isn't counted. null: longer than a day. */
export function boughtIn(members: NonNullable<Cluster['members']>): string | null {
  const times = members.flatMap(({ boughtAt }) => (boughtAt ? [Date.parse(boughtAt)] : []));
  const ms = Math.max(...times) - Math.min(...times);
  if (times.length < 2 || ms > 24 * HOUR_MS) return null;
  const whole = (unit: number) => Math.max(1, Math.ceil(ms / unit));
  const seconds = whole(1_000);
  const minutes = whole(60_000);
  const long = seconds <= 120 ? count(seconds, 'second') : minutes <= 120 ? count(minutes, 'minute') : count(whole(HOUR_MS), 'hour');
  return `${times.length === members.length ? 'all' : `${times.length} bought`} in ${long}`;
}

export const walletGroups = (sellers: MapSeller[]): WalletGroup[] =>
  sellers.map(({ id, pen, group, wallets, tokens, supplyPct, known }) => ({
    id, linked: !!group, supplyPct,
    note: [pen, group?.members && boughtIn(group.members), `${sharePct(supplyPct)} of supply`].filter(Boolean).join('\n'),
    wallets: group?.members?.map((member) => ({
      address: member.address, boughtAt: member.boughtAt,
      supplyPct: (supplyPct * Number(member.tokens)) / Number(tokens),
    })) ?? wallets.map((address) => ({
      address,
      supplyPct: wallets.length === 1 ? supplyPct : address === known?.address ? known.supplyPct : null,
    })),
  }));

const pressedIn = ({ wallets }: MapSeller, sold: ReadonlySet<string>) => wallets.filter((address) => sold.has(address));
export const isWhole = (seller: MapSeller, sold: ReadonlySet<string>) => pressedIn(seller, sold).length === seller.wallets.length;

/** In whole coins. Without `members` (old cache), equal parts of what the known holder doesn't have. */
export function soldRaw(sellers: MapSeller[], sold: ReadonlySet<string>): bigint {
  return sellers.reduce((sum, seller) => {
    const { wallets, tokens, known, group } = seller;
    const pressed = pressedIn(seller, sold).length;
    if (pressed === 0 || pressed === wallets.length) return pressed ? sum + tokens : sum;
    if (group?.members) return group.members.reduce((own, member) => (sold.has(member.address) ? own + BigInt(member.tokens) : own), sum);
    let own = known ? BigInt(known.tokens) : 0n;
    if (own > tokens) own = tokens;   // holders and groups were read at different times
    const knownSells = !!known && sold.has(known.address);
    const equal = ((tokens - own) * BigInt(pressed - (knownSells ? 1 : 0))) / BigInt(wallets.length - (known ? 1 : 0));
    return sum + equal + (knownSells ? own : 0n);
  }, 0n);
}

export function whoSells(sellers: MapSeller[], sold: ReadonlySet<string>): { words: string; wallets: number } {
  const active = sellers.filter((seller) => pressedIn(seller, sold).length);
  const wallets = active.reduce((n, seller) => n + pressedIn(seller, sold).length, 0);
  const verb = wallets === 1 ? 'sells' : 'sell';
  const [one] = active;
  let words: string;
  if (!one) words = 'You sell first,';
  else if (active.length > 1) words = `${wallets} wallets sell first,`;
  else if (!one.group) words = one.known?.scannedAt ? `${one.title} first,` : '1 wallet sells first,';
  else {
    const all = one.wallets.length;
    if (one.group.kind === 'linked') words = `${wallets === all ? all : `${wallets} of ${all}`} linked wallets ${verb} first,`;
    else words = wallets < all ? `${wallets} of ${one.pen} ${verb} first,` : `${one.title} first,`;
  }
  return { words, wallets };
}
