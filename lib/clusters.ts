// Связанные кошельки среди ранних покупателей, их доля сейчас и крупнейший держатель (SPEC §5.3, §5.4).
import { normalizeStructTag } from '@mysten/sui/utils';
import type { Check, Status } from '../src/contracts/common.ts';
import type { Cluster, ClusterInput, ClusterReport } from '../src/contracts/clusters.ts';
import type { SuiReader } from '../src/contracts/sui.ts';
import { collectClusterData, pageBack, recipients } from './clusters/collect.ts';
import { hubs, linkWallets } from './clusters/links.ts';
import type { CollectedData } from './clusters/types.ts';
import {
  CHECKPOINT_RATE_SAMPLE, CHECKPOINT_WINDOW_SLACK, CRACKING_CLUSTER_SUPPLY_PCT, GRAPHQL_PAGE,
  HOUR_MS, HUB_TRANSACTIONS, SENT_PER_WALLET,
} from './thresholds.ts';

type Reader = Pick<SuiReader, 'query' | 'batch'>;
interface Checkpoint { sequenceNumber: number; timestamp: string }
interface DayTx {
  effects: { timestamp: string; balanceChanges: { pageInfo: { hasNextPage: boolean }; nodes: { owner: { address: string } | null; amount: string; coinType: { repr: string } }[] } };
}

const SOURCE = 'Sui GraphQL';

const check = (status: Status, detail: string): Check =>
  ({ id: 'clusters', status, title: 'Linked wallets', detail, source: SOURCE });
const percent = (pct: number) => (pct > 0 && pct.toFixed(2) === '0.00' ? 'under 0.01%' : `${Number(pct.toFixed(2))}%`);

const byTokens = <T>(tokens: (item: T) => bigint) => (a: T, b: T) => (tokens(a) < tokens(b) ? 1 : tokens(a) > tokens(b) ? -1 : 0);

/**
 * Крупнейший баланс не у сервисного адреса (биржа — хаб; пулы и контракты сбор в балансы не кладёт). Посторонних,
 * которых на хаб не проверяли, проверяем здесь; не удалось проверить — не называем.
 */
async function largest(sui: Reader, data: CollectedData, creator: string | null) {
  const own = new Set([creator, ...data.buyers.map((b) => b.address)]);
  const isHub = hubs(data, creator);
  const ranked = [...data.balances].filter(([, tokens]) => tokens > 0n).sort(byTokens(([, tokens]) => tokens));
  // Проверка на хаб — тяжёлый запрос: по одному кандидату, обычно хватает первого.
  for (const holder of ranked) {
    const [address] = holder;
    if (isHub(address)) continue;
    if (own.has(address) || data.funderRecipients.has(address)) return holder;
    const checked = await recipients(sui, [address]);
    if (checked.has(address) && !hubs({ ...data, funderRecipients: checked }, creator)(address)) return holder;
  }
  return null;
}

/**
 * Изменение балансов монеты за сутки до `now` по каждому из адресов. `partial` — адреса, у которых оно может быть
 * неполным: транзакций за сутки не меньше HUB_TRANSACTIONS или своё изменение не видно в обрезанной транзакции.
 */
async function dayChanges(sui: Reader, addresses: string[], coin: string, now: Checkpoint, old: Checkpoint) {
  const changed = new Map<string, bigint>();
  const partial = new Set<string>();
  if (!addresses.length) return { changed, partial };
  const day = 24 * HOUR_MS;
  const since = Date.parse(now.timestamp) - day;
  const perMs = (now.sequenceNumber - old.sequenceNumber) / (Date.parse(now.timestamp) - Date.parse(old.timestamp));
  // Окно с запасом на неровный темп чекпоинтов; точную границу режет время транзакции.
  const after = Math.max(Math.floor(now.sequenceNumber - day * CHECKPOINT_WINDOW_SLACK * perMs), 0);

  const read = new Map<string, number>();
  await pageBack<DayTx>(
    sui, addresses, `relation:AFFECTED,filter:{afterCheckpoint:${after}}`,
    `nodes{effects{timestamp balanceChanges(first:${GRAPHQL_PAGE}){pageInfo{hasNextPage} nodes{owner{address} amount coinType{repr}}}}}`,
    (address, txs) => {
      for (const { effects } of txs) {
        if (Date.parse(effects.timestamp) < since) continue;
        read.set(address, (read.get(address) ?? 0) + 1);
        const own = effects.balanceChanges.nodes.filter((c) => c.owner?.address === address && c.coinType.repr === coin);
        if (!own.length && effects.balanceChanges.pageInfo.hasNextPage) partial.add(address);
        for (const c of own) changed.set(address, (changed.get(address) ?? 0n) + BigInt(c.amount));
      }
      return true;
    },
  );
  for (const [address, n] of read) if (n >= HUB_TRANSACTIONS) partial.add(address);
  return { changed, partial };
}

const many = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

/** Статус по доле групп linked (H). Неполный сбор не даёт зелёного, если непроверенное могло изменить ответ. */
function verdict(data: CollectedData, linkedPct: number, analysedPct: number, creatorPct: number, partial: number): Check {
  const { recipients: unsearched, unchecked, truncated } = data.dropped;
  const scope = `Checked ${many(data.buyers.length, 'early buyer')}; transfers are searched in each wallet's first ${SENT_PER_WALLET} transactions.`
    + (unsearched > 0 ? ` Transfers from ${many(unsearched, 'recipient wallet')} ${unsearched === 1 ? 'was' : 'were'} not searched.` : '')
    + (creatorPct > 0 ? ` The creator and the wallets it sent coins to hold ${percent(creatorPct)}.` : '')
    + (partial > 0 ? ` The 24-hour change may be incomplete for ${many(partial, 'wallet')}.` : '');
  const held = `${percent(linkedPct)} of the supply is held by linked wallets`;
  if (linkedPct >= CRACKING_CLUSTER_SUPPLY_PCT) return check('warn', `${held}. ${scope}`);
  if (truncated > 0 || (unchecked > 0 && analysedPct >= CRACKING_CLUSTER_SUPPLY_PCT)) {
    // Отдельным предложением: строка Holders убирает из причины части с долей и печатает остаток после точки.
    const gaps = [
      ...(unchecked > 0 ? [`${many(unchecked, 'wallet')} could not be checked`] : []),
      ...(truncated > 0 ? [`${unchecked > 0 ? 'we' : 'We'} could not read ${many(truncated, 'transaction')}, so some links may be missing`] : []),
    ].join(', and ');
    return check('unknown', `${linkedPct > 0 ? `At least ${percent(linkedPct)} is held by linked wallets. ` : 'The check is not complete: '}${gaps}. ${scope}`);
  }
  return check('ok', `${held}. ${scope}`);
}

const empty = (detail: string, at: Checkpoint | null): ClusterReport => ({
  check: check('unknown', detail), clusters: [], largestHolder: null, analysedWallets: 0,
  stamp: at
    ? { source: SOURCE, at: at.timestamp, checkpoint: at.sequenceNumber }
    : { source: SOURCE, at: new Date().toISOString() },
});

/** Текущий чекпоинт и более старый — по расстоянию между ними меряем темп чекпоинтов. */
async function readClock(sui: Reader) {
  const read = async (args: string) =>
    (await sui.query<{ checkpoint: Checkpoint }>(`{ checkpoint${args} { sequenceNumber timestamp } }`)).checkpoint;
  const now = await read('');
  const sample = Math.max(now.sequenceNumber - CHECKPOINT_RATE_SAMPLE, 0);
  return { now, old: await read(`(sequenceNumber: ${sample})`) };
}

export async function findClusters(sui: Reader, input: ClusterInput): Promise<ClusterReport> {
  let now: Checkpoint | null = null;
  try {
    const coin = normalizeStructTag(input.coinType);
    const [clock, data] = await Promise.all([
      readClock(sui).then((read) => { now = read.now; return read; }),
      collectClusterData(sui, input),
    ]);
    if (data.launchpad) return empty('Launchpad tokens are not supported yet: the early history is in the bonding curve', clock.now);
    if (!data.buyers.length) return empty('No early buyers were found in the first pool transactions', clock.now);

    const groups = linkWallets(data, input.creator);
    const [holder, { changed, partial }] = await Promise.all([
      largest(sui, data, input.creator),
      dayChanges(sui, groups.flatMap((g) => g.wallets), coin, clock.now, clock.old),
    ]);

    const isHub = hubs(data, input.creator);
    const balances = new Map([...data.balances].filter(([a]) => !isHub(a)));
    const share = (tokens: bigint) => Number((tokens * 1_000_000n) / input.supply) / 10_000;
    const sum = (wallets: Iterable<string>, of: Map<string, bigint>) =>
      [...wallets].reduce((total, a) => total + (of.get(a) ?? 0n), 0n);
    const bought = new Set(data.buyers.map((b) => b.address));
    const tokensOf = (address: string) => balances.get(address) ?? 0n;
    // Покупатели собраны в порядке сделок пула, то есть по времени; за ними остальные — по остатку.
    const members = (wallets: string[]) => [
      ...data.buyers.filter((b) => wallets.includes(b.address)),
      ...wallets.filter((a) => !bought.has(a)).sort(byTokens(tokensOf)).map((address) => ({ address, boughtAt: null })),
    ].map(({ address, boughtAt }) => ({ address, tokens: String(tokensOf(address)), boughtAt }));
    const held = (kind: Cluster['kind']) => share(sum(groups.filter((g) => g.kind === kind).flatMap((g) => g.wallets), balances));
    const clusters = groups
      .map((group) => ({ group, tokens: sum(group.wallets, balances) }))
      .sort(byTokens(({ tokens }) => tokens))
      .map(({ group, tokens }, i): Cluster => ({
        ...group,
        id: `${group.kind}-${i + 1}`,
        tokens: String(tokens),
        supplyPct: share(tokens),
        netChange24h: String(sum(group.wallets, changed)),
        valueUsd: null,
        members: members(group.wallets),
      }));
    const incomplete = groups.flatMap((g) => g.wallets).filter((a) => partial.has(a)).length;

    return {
      check: verdict(data, held('linked'), share(sum(balances.keys(), balances)), held('creator'), incomplete),
      clusters,
      largestHolder: holder && { address: holder[0], tokens: String(holder[1]), supplyPct: share(holder[1]) },
      analysedWallets: balances.size,
      stamp: { source: SOURCE, at: clock.now.timestamp, checkpoint: clock.now.sequenceNumber },
    };
  } catch (error) {
    if ((error as { code?: string }).code !== 'UPSTREAM_UNAVAILABLE') throw error;
    return empty('Could not check linked wallets: the data source failed', now);
  }
}
