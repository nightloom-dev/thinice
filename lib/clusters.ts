// Связанные кошельки среди ранних покупателей, их доля сейчас и крупнейший держатель (SPEC §5.3, §5.4).
import { normalizeStructTag } from '@mysten/sui/utils';
import type { Check, Status } from '../src/contracts/common.ts';
import type { Cluster, ClusterInput, ClusterReport } from '../src/contracts/clusters.ts';
import type { SuiReader } from '../src/contracts/sui.ts';
import { at, collectClusterData, pageBack, recipients } from './clusters/collect.ts';
import { hubs, linkWallets } from './clusters/links.ts';
import type { CollectedData } from './clusters/types.ts';
import {
  ADDRESS_BATCH, CRACKING_CLUSTER_SUPPLY_PCT, GRAPHQL_PAGE, SENT_PER_WALLET,
} from './thresholds.ts';

type Reader = Pick<SuiReader, 'query' | 'batch'>;
interface Checkpoint { sequenceNumber: number; timestamp: string }
interface DayTx {
  effects: { timestamp: string; balanceChanges: { nodes: { owner: { address: string } | null; amount: string; coinType: { repr: string } }[] } };
}

const SOURCE = 'Sui GraphQL';
const DAY_MS = 86_400_000;
const RATE_SAMPLE = 300_000;   // чекпоинтов, по которым меряем их темп
const HOLDER_CANDIDATES = 3;    // сколько крупнейших балансов проверяем за заход: проверка на хаб — тяжёлый запрос

const check = (status: Status, detail: string): Check =>
  ({ id: 'clusters', status, title: 'Linked wallets', detail, source: SOURCE });
const percent = (pct: number) => (pct > 0 && pct < 0.01 ? 'under 0.01%' : `${Number(pct.toFixed(2))}%`);

/**
 * Крупнейший баланс не у пула и не у сервисного адреса. Пул и контракт — адрес объекта; биржа — хаб. Посторонних,
 * которых сбор на хаб не проверял, проверяем здесь.
 */
async function largest(sui: Reader, data: CollectedData, creator: string | null) {
  const ranked = [...data.balances].filter(([, tokens]) => tokens > 0n).sort((a, b) => (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0));
  const own = new Set([creator, ...data.buyers.map((b) => b.address)]);
  for (let from = 0; from < ranked.length; from += HOLDER_CANDIDATES) {
    const top = ranked.slice(from, from + HOLDER_CANDIDATES);
    const [objects, checked] = await Promise.all([
      sui.batch<(typeof top)[number], { asObject: { address: string } | null }>(
        top, ([a]) => `${at(a)}{asObject{address}}`, ADDRESS_BATCH,
      ),
      recipients(sui, top.map(([a]) => a).filter((a) => !own.has(a) && !data.funderRecipients.has(a))),
    ]);
    const isHub = hubs({ ...data, funderRecipients: new Map([...data.funderRecipients, ...checked]) }, creator);
    const holder = top.find(([a], i) => !objects[i]?.asObject && !isHub(a));
    if (holder) return holder;
  }
  return null;
}

/** Изменение балансов монеты за сутки до `now` по каждому из адресов. */
async function dayChanges(sui: Reader, addresses: string[], coin: string, now: Checkpoint): Promise<Map<string, bigint>> {
  const changed = new Map<string, bigint>();
  if (!addresses.length) return changed;
  const sample = Math.max(now.sequenceNumber - RATE_SAMPLE, 0);
  const { checkpoint: old } = await sui.query<{ checkpoint: Checkpoint }>(
    `{ checkpoint(sequenceNumber: ${sample}) { sequenceNumber timestamp } }`,
  );
  const since = Date.parse(now.timestamp) - DAY_MS;
  const perMs = (now.sequenceNumber - old.sequenceNumber) / (Date.parse(now.timestamp) - Date.parse(old.timestamp));
  // Окно с запасом в четверть на неровный темп чекпоинтов; точную границу режет время транзакции.
  const after = Math.max(Math.floor(now.sequenceNumber - DAY_MS * 1.25 * perMs), 0);

  // ponytail: не больше HUB_TRANSACTIONS транзакций за сутки на адрес; у бота с большим числом изменение неполное.
  await pageBack<DayTx>(
    sui, addresses, `relation:AFFECTED,filter:{afterCheckpoint:${after}}`,
    `nodes{effects{timestamp balanceChanges(first:${GRAPHQL_PAGE}){nodes{owner{address} amount coinType{repr}}}}}`,
    (address, txs) => {
      for (const { effects } of txs) {
        if (Date.parse(effects.timestamp) < since) continue;
        for (const c of effects.balanceChanges.nodes) {
          if (c.owner?.address !== address || c.coinType.repr !== coin) continue;
          changed.set(address, (changed.get(address) ?? 0n) + BigInt(c.amount));
        }
      }
      return true;
    },
  );
  return changed;
}

/** Статус по доле групп linked (H). Неполный сбор не даёт зелёного, если непроверенное могло изменить ответ. */
function verdict(data: CollectedData, linkedPct: number, analysedPct: number, creatorPct: number): Check {
  const { unchecked, truncated } = data.dropped;
  const scope = `Checked ${data.buyers.length} early buyers; transfers are searched in each wallet's first ${SENT_PER_WALLET} transactions.`
    + (creatorPct > 0 ? ` The creator and the wallets it sent coins to hold ${percent(creatorPct)}.` : '');
  const held = `${percent(linkedPct)} of the supply is held by linked wallets`;
  if (linkedPct >= CRACKING_CLUSTER_SUPPLY_PCT) return check('warn', `${held}. ${scope}`);
  if (truncated > 0 || (unchecked > 0 && analysedPct >= CRACKING_CLUSTER_SUPPLY_PCT)) {
    const gaps = [
      ...(unchecked > 0 ? [`${unchecked} wallets could not be checked`] : []),
      ...(truncated > 0 ? [`${truncated} transactions could not be read in full`] : []),
    ].join(', ');
    return check('unknown', `At least ${percent(linkedPct)} is held by linked wallets, ${gaps}. ${scope}`);
  }
  return check('ok', `${held}. ${scope}`);
}

const empty = (detail: string, at: Checkpoint | null): ClusterReport => ({
  check: check('unknown', detail), clusters: [], largestHolder: null, analysedWallets: 0,
  stamp: at
    ? { source: SOURCE, at: at.timestamp, checkpoint: at.sequenceNumber }
    : { source: SOURCE, at: new Date().toISOString() },
});

export async function findClusters(sui: Reader, input: ClusterInput): Promise<ClusterReport> {
  let now: Checkpoint | null = null;
  try {
    const coin = normalizeStructTag(input.coinType);
    now = (await sui.query<{ checkpoint: Checkpoint }>('{ checkpoint { sequenceNumber timestamp } }')).checkpoint;
    const data = await collectClusterData(sui, input);
    if (data.launchpad) return empty('Launchpad tokens are not supported yet: the early history is in the bonding curve', now);
    if (!data.buyers.length) return empty('No early buyers were found in the first pool transactions', now);

    const groups = linkWallets(data, input.creator);
    const { balances } = data;
    const [holder, changed] = await Promise.all([
      largest(sui, data, input.creator),
      dayChanges(sui, groups.flatMap((g) => g.wallets), coin, now),
    ]);

    const share = (tokens: bigint) => Number((tokens * 1_000_000n) / input.supply) / 10_000;
    const sum = (wallets: Iterable<string>, of: Map<string, bigint>) =>
      [...wallets].reduce((total, a) => total + (of.get(a) ?? 0n), 0n);
    const held = (kind: Cluster['kind']) => share(sum(groups.filter((g) => g.kind === kind).flatMap((g) => g.wallets), balances));
    const clusters = groups
      .map((group) => ({ group, tokens: sum(group.wallets, balances) }))
      .sort((a, b) => (a.tokens < b.tokens ? 1 : a.tokens > b.tokens ? -1 : 0))
      .map(({ group, tokens }, i): Cluster => ({
        ...group,
        id: `${group.kind}-${i + 1}`,
        tokens: String(tokens),
        supplyPct: share(tokens),
        netChange24h: String(sum(group.wallets, changed)),
        valueUsd: null,
      }));

    return {
      check: verdict(data, held('linked'), share(sum(balances.keys(), balances)), held('creator')),
      clusters,
      largestHolder: holder && { address: holder[0], tokens: String(holder[1]), supplyPct: share(holder[1]) },
      analysedWallets: balances.size,
      stamp: { source: SOURCE, at: now.timestamp, checkpoint: now.sequenceNumber },
    };
  } catch (error) {
    if ((error as { code?: string }).code !== 'UPSTREAM_UNAVAILABLE') throw error;
    return empty('Could not check linked wallets: the data source failed', now);
  }
}
