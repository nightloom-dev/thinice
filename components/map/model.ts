// Карта кошельков: кто на ней есть и сколько монет продадут нажатые. Без сети и React.
import { HOUR_MS } from '../../lib/thresholds.ts';
import type { Cluster, ClusterReport } from '../../src/contracts';
import { count, sharePct } from '../ink/pen.ts';
import type { WalletGroup } from '../ink/wallets.tsx';
import { events } from '../token-screen/scenario.ts';

type Holder = NonNullable<ClusterReport['largestHolder']>;

export interface MapSeller {
  id: string;                       // как у events()
  title: string;                    // печать: «390 linked wallets sell»
  pen: string;                      // пером, до 5 слов
  group?: Cluster;                  // нет — крупнейший держатель вне групп
  wallets: string[];
  tokens: bigint;
  supplyPct: number;
  known?: Holder;                   // крупнейший держатель, если он здесь: без `members` в группе известна только его доля
}

/** Продавцы — те же, что на графике и в строке Holders: группы, которые всё продали, сюда не попадают. */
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

/** За сколько группа купила: «all in 40 seconds». Кому монету переслали, тот не покупал — в счёт не идёт. Дольше суток — `null`. */
export function boughtIn(members: NonNullable<Cluster['members']>): string | null {
  const times = members.flatMap(({ boughtAt }) => (boughtAt ? [Date.parse(boughtAt)] : []));
  const ms = Math.max(...times) - Math.min(...times);
  if (times.length < 2 || ms > 24 * HOUR_MS) return null;
  const whole = (unit: number) => Math.max(1, Math.ceil(ms / unit));   // вверх: короче, чем было, не пишем
  const seconds = whole(1_000);
  const minutes = whole(60_000);
  const long = seconds <= 120 ? count(seconds, 'second') : minutes <= 120 ? count(minutes, 'minute') : count(whole(HOUR_MS), 'hour');
  return `${times.length === members.length ? 'all' : `${times.length} bought`} in ${long}`;
}

export const walletGroups = (sellers: MapSeller[]): WalletGroup[] =>
  sellers.map(({ id, pen, group, wallets, tokens, supplyPct, known }) => ({
    id, linked: !!group, supplyPct,
    // Мелкая группа рисуется не вся: сколько в ней кошельков, говорят слова.
    note: [
      pen, group?.members && boughtIn(group.members),
      `${group?.kind === 'creator' ? `${count(wallets.length, 'wallet')}, ` : ''}${sharePct(supplyPct)}`,
    ].filter(Boolean).join('\n'),
    wallets: group?.members?.map((member) => ({
      address: member.address, boughtAt: member.boughtAt,
      supplyPct: (supplyPct * Number(member.tokens)) / Number(tokens),   // пустых групп среди продавцов нет
    })) ?? wallets.map((address) => ({
      address,
      supplyPct: wallets.length === 1 ? supplyPct : address === known?.address ? known.supplyPct : null,
    })),
  }));

const pressedIn = ({ wallets }: MapSeller, sold: ReadonlySet<string>) => wallets.filter((address) => sold.has(address));
export const isWhole = (seller: MapSeller, sold: ReadonlySet<string>) => pressedIn(seller, sold).length === seller.wallets.length;

/**
 * Сколько монет продадут нажатые, в целых единицах. Вся группа — ровно её `tokens`, та же сумма, что у готового исхода.
 * Часть группы — остатки нажатых; отчёт без `members` (старый кэш) — поровну от того, что не у известного держателя.
 */
export function soldRaw(sellers: MapSeller[], sold: ReadonlySet<string>): bigint {
  return sellers.reduce((sum, seller) => {
    const { wallets, tokens, known, group } = seller;
    const pressed = pressedIn(seller, sold).length;
    if (pressed === 0 || pressed === wallets.length) return pressed ? sum + tokens : sum;
    if (group?.members) return group.members.reduce((own, member) => (sold.has(member.address) ? own + BigInt(member.tokens) : own), sum);
    let own = known ? BigInt(known.tokens) : 0n;
    if (own > tokens) own = tokens;   // обход держателей и группы сняты в разное время
    const knownSells = !!known && sold.has(known.address);
    const equal = ((tokens - own) * BigInt(pressed - (knownSells ? 1 : 0))) / BigInt(wallets.length - (known ? 1 : 0));
    return sum + equal + (knownSells ? own : 0n);
  }, 0n);
}

/** Печать над суммой: кто продаёт раньше пользователя. */
export function whoSells(sellers: MapSeller[], sold: ReadonlySet<string>): { words: string; wallets: number } {
  const active = sellers.filter((seller) => pressedIn(seller, sold).length);
  const wallets = active.reduce((n, seller) => n + pressedIn(seller, sold).length, 0);
  const verb = wallets === 1 ? 'sells' : 'sell';
  const [one] = active;
  let words: string;
  if (!one) words = 'You sell first,';
  else if (active.length > 1) words = `${wallets} wallets sell first,`;
  else if (!one.group) words = one.known?.scannedAt ? `${one.title} first,` : '1 wallet sells first,';   // «largest among analysed» — в списке
  else {
    const all = one.wallets.length;
    const kind = one.group.kind === 'linked' ? 'linked' : 'creator group';
    words = all === 1 ? 'The creator sells first,' : `${wallets === all ? all : `${wallets} of ${all}`} ${kind} wallets ${verb} first,`;
  }
  return { words, wallets };
}
