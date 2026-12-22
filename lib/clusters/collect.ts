import { bcs } from '@mysten/sui/bcs';
import { normalizeStructTag } from '@mysten/sui/utils';
import type { ClusterInput } from '../../src/contracts/clusters.ts';
import type { SuiReader } from '../../src/contracts/sui.ts';
import {
  ADDRESS_BATCH, EARLY_BUYERS_MAX, EARLY_PAGES_MAX, EARLY_TRANSACTIONS, FIRST_TRANSACTIONS_PER_ADDRESS, GAS_NOISE_SUI,
  GRAPHQL_PAGE, HUB_CHECKS,
  HUB_RECIPIENTS, HUB_TRANSACTIONS, SENT_PER_WALLET, TRANSFER_HOPS_MAX,
} from '../thresholds.ts';
import type { Buyer, CollectedData, Transfer } from './types.ts';

type Reader = Pick<SuiReader, 'query' | 'batch'>;
interface BalanceChanges {
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
  nodes: { owner: { address: string } | null; amount: string; coinType: { repr: string } }[];
}
interface Tx { digest: string; effects: { balanceChanges: BalanceChanges } }
interface Sent { sender: { address: string } | null }
interface Dated { effects: { checkpoint: { sequenceNumber: number } } }
type PoolTx = Tx & Sent & Dated & { effects: { timestamp: string } };

const balanceChanges = (after = '') =>
  `balanceChanges(first:${GRAPHQL_PAGE}${after}){pageInfo{hasNextPage endCursor} nodes{owner{address} amount coinType{repr}}}`;
// Requested only where it is read, and no spaces between fields: every byte counts towards GRAPHQL_BODY_MAX_BYTES.
const SENDER = 'sender{address} ';
const CHECKPOINT = 'checkpoint{sequenceNumber} ';
const txNodes = (sender: string, checkpoint: string) => `nodes{digest ${sender}effects{${checkpoint}${balanceChanges()}}}`;
const SUI = normalizeStructTag('0x2::sui::SUI');
const GAS_NOISE_MIST = BigInt(GAS_NOISE_SUI * 1e9);
// Pool types of the DEXes on GeckoTerminal. Anything else in place of a pool is a launchpad curve.
const DEX_POOL = /::(pool::Pool|spot_dex::Pool|swap::Pool|lb_pair::LBPair|pair::Pair(Metadata)?)\b/;
// Modules that open a DEX pool the normal way. An allowlist, so that an unfamiliar
// launchpad gives unknown and not a false ok.
const POOL_OPENER = /^(pool_creator|pool_script|pool_factory|factory|gateway|create_pool|pool|utils|config|liquidity_lock)/;
const SYSTEM_PACKAGE = /^0x0{63}[123]$/;

// MovePump, the only supported launchpad.
const MOVE_PUMP = '0x92fecee99603c0628ced2fbd37f85c05f6c0049c183eb6b1b58db24764c6c7bc';
const MOVE_PUMP_CONFIG = '0xd746495d04a6119987c2b9334c5fefd7d8cff52a8a02a3ea4e3995b9a041ace4';
// TurbosPump is not supported. Its pools look ordinary, so it is recognized by the
// coin being listed in its Configuration.
const TURBOS_PUMP = '0x96e1396c8a771c8ae404b86328dc27e7b66af39847a31926980c96dbc1096a15';
const TURBOS_PUMP_CONFIG = '0xd86685fc3c3d989385b9311ef55bfc01653105670209ac4276ebb6c83d7df928';

const changes = (tx: Tx) => tx.effects.balanceChanges.nodes.flatMap((c) =>
  c.owner ? [{ owner: c.owner.address, coin: c.coinType.repr, amount: BigInt(c.amount) }] : []);

// A transaction longer than four pages, or beyond ADDRESS_BATCH per run, stays
// cut and is counted in dropped.truncated.
const isCut = (tx: Tx) => tx.effects.balanceChanges.pageInfo.hasNextPage;

type ReadRest = (txs: Tx[]) => Promise<void>;

function restReader(sui: Reader): ReadRest {
  const read = new Map<string, Promise<BalanceChanges>>();

  async function rest(cut: Tx[]): Promise<BalanceChanges[]> {
    const full = cut.map((tx) => tx.effects.balanceChanges);
    for (let page = 0; page < 3; page++) {
      const open = cut.flatMap(({ digest }, i) => (full[i]!.pageInfo.hasNextPage ? [{ digest, i }] : []));
      if (!open.length) break;
      const pages = await sui.batch<(typeof open)[number], { effects: { balanceChanges: BalanceChanges } }>(
        open,
        ({ digest, i }) => `transaction(digest:${JSON.stringify(digest)}){effects{${balanceChanges(`,after:${JSON.stringify(full[i]!.pageInfo.endCursor)}`)}}}`,
        ADDRESS_BATCH,
      ).catch((error: { code?: string }) => {
        if (error.code !== 'UPSTREAM_UNAVAILABLE') throw error;
        return null;
      });
      if (!pages) break;
      open.forEach(({ i }, n) => {
        const next = pages[n]?.effects.balanceChanges;
        if (next) full[i] = { pageInfo: next.pageInfo, nodes: [...full[i]!.nodes, ...next.nodes] };
      });
    }
    return full;
  }

  return async (txs) => {
    const cut = txs.filter(isCut);
    const fresh = [...new Map(cut.filter((tx) => !read.has(tx.digest)).map((tx) => [tx.digest, tx])).values()]
      .slice(0, ADDRESS_BATCH - read.size);
    const full = rest(fresh);
    fresh.forEach((tx, i) => read.set(tx.digest, full.then((all) => all[i]!)));
    await Promise.all(cut.map(async (tx) => {
      tx.effects.balanceChanges = await (read.get(tx.digest) ?? tx.effects.balanceChanges);
    }));
  };
}

const at = (address: string) => `address(address:${JSON.stringify(address)})`;

/**
 * A call to an unknown module opens the pool on migration from a launchpad. Commands
 * that are not fully visible count as one.
 */
async function openedByLaunchpad(sui: Reader, pool: string) {
  const data: { transactions: { nodes: { kind: { commands?: {
    pageInfo: { hasNextPage: boolean };
    nodes: { function?: { module: { name: string; package: { address: string } } } | null }[];
  } } | null }[] } } = await sui.query(
    `query($pool: SuiAddress!) { transactions(first: 1, filter: { affectedObject: $pool }) { nodes { kind { ... on ProgrammableTransaction {
      commands(first: ${GRAPHQL_PAGE}) { pageInfo { hasNextPage } nodes { ... on MoveCallCommand { function { module { name package { address } } } } } } } } } } }`,
    { pool },
  );
  const [first] = data.transactions.nodes;
  if (!first) return false;
  const commands = first.kind?.commands;
  return !commands || commands.pageInfo.hasNextPage || commands.nodes.some(({ function: called }) =>
    called && !SYSTEM_PACKAGE.test(called.module.package.address) && !POOL_OPENER.test(called.module.name));
}

/**
 * A dynamic object of Configuration, keyed by the coin's package address without 0x. On MovePump all
 * purchases before migration go through it.
 */
async function curveOf(sui: Reader, config: string, type: string, coin: string): Promise<string | null> {
  const data = await sui.query<{ address?: { dynamicObjectField: { value: { address: string; contents: { type: { repr: string } } } } | null } | null }>(
    `query($config: SuiAddress!, $key: Base64!) { address(address: $config) { dynamicObjectField(name: { type: "0x1::ascii::String", bcs: $key }) {
      value { ... on MoveObject { address contents { type { repr } } } } } } }`,
    { config, key: bcs.string().serialize(coin.slice(2, coin.indexOf('::'))).toBase64() },
  );
  const curve = data.address?.dynamicObjectField?.value;
  // The key doesn't tell coins of one package apart, so check the type.
  return curve?.contents.type.repr === `${type}<${coin}>` ? curve.address : null;
}

/** Failed bot purchases before trading opened don't move the coin and don't count towards EARLY_TRANSACTIONS. */
async function earlyBuyers(sui: Reader, readRest: ReadRest, pool: string, coin: string, isCurve: boolean) {
  const buyers = new Map<string, Buyer>();
  const opening = isCurve ? Promise.resolve(false) : openedByLaunchpad(sui, pool);
  let launchpad = false;
  let truncated = 0;
  let opened: number | null = null;
  let moved = 0;
  let after: string | null = null;
  const moves = (tx: Tx) => isCut(tx) || changes(tx).some((c) => c.coin === coin);
  /** null: the sender's change is in the part that was not read. */
  const bought = (tx: PoolTx) => {
    const own = changes(tx).filter((c) => c.owner === tx.sender?.address && c.coin === coin);
    return isCut(tx) && !own.length ? null : own.reduce((sum, c) => sum + c.amount, 0n);
  };
  /** Cut transactions that can still change the buyer list. One per sender first: a purchase settles that sender. */
  const undecided = (nodes: PoolTx[], tried: Set<Tx>) => {
    const settled = new Set(buyers.keys());
    const cut: Tx[] = [];
    let seen = moved;
    for (const tx of nodes) {
      if (seen >= EARLY_TRANSACTIONS || settled.size >= EARLY_BUYERS_MAX) break;
      if (moves(tx)) seen++;
      const address = tx.sender?.address;
      if (!address || settled.has(address)) continue;
      const amount = bought(tx);
      if (amount === null && !tried.has(tx)) cut.push(tx);
      if (amount === null ? !tried.size : amount > 0n) settled.add(address);
    }
    return cut;
  };
  for (let page = 0; !launchpad && page < EARLY_PAGES_MAX; page++) {
    const data: {
      object?: { asMoveObject: { contents: { type: { repr: string } } } | null } | null;
      transactions: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: PoolTx[] };
    } = (await Promise.all([page ? false : opening.then((yes) => { launchpad = yes; }), sui.query<typeof data>(
      `query($pool: SuiAddress!, $after: String) { ${page ? '' : 'object(address: $pool) { asMoveObject { contents { type { repr } } } }'}
        transactions(first: ${GRAPHQL_PAGE}, after: $after, filter: { affectedObject: $pool }) { pageInfo { hasNextPage endCursor } nodes { effects { timestamp } } ${txNodes(SENDER, CHECKPOINT)} } }`,
      { pool, after },
    )]))[1];
    const type = data.object?.asMoveObject?.contents.type.repr;
    if (!isCurve && type !== undefined && !DEX_POOL.test(type)) launchpad = true;
    if (launchpad) break;
    opened ??= data.transactions.nodes[0]?.effects.checkpoint.sequenceNumber ?? null;
    const { nodes } = data.transactions;
    const tried = new Set<Tx>();
    for (let cut = undecided(nodes, tried); cut.length; cut = undecided(nodes, tried)) {
      for (const tx of cut) tried.add(tx);
      await readRest(cut);
    }
    for (const tx of nodes) {
      const address = tx.sender?.address;
      const checkpoint = tx.effects.checkpoint.sequenceNumber;
      if (moved >= EARLY_TRANSACTIONS) break;
      if (moves(tx)) moved++;
      if (!address || buyers.has(address) || buyers.size >= EARLY_BUYERS_MAX) continue;
      const amount = bought(tx);
      if (amount === null) truncated++;
      else if (amount > 0n) buyers.set(address, { address, checkpoint, boughtAt: tx.effects.timestamp, amount });
    }
    const { hasNextPage, endCursor } = data.transactions.pageInfo;
    if (!hasNextPage || buyers.size >= EARLY_BUYERS_MAX || moved >= EARLY_TRANSACTIONS) break;
    after = endCursor;
  }
  return { buyers: [...buyers.values()], launchpad, opened, truncated };
}

/** An earlier cut transaction may hide the first funder, so the source is then unknown. */
async function firstFunders(sui: Reader, readRest: ReadRest, addresses: string[]) {
  const found = await sui.batch<string, { transactions: { nodes: (Tx & Sent)[] } }>(
    addresses,
    (a) => `${at(a)}{transactions(first:${FIRST_TRANSACTIONS_PER_ADDRESS},relation:AFFECTED){${txNodes(SENDER, '')}}}`,
    ADDRESS_BATCH,
  );
  const own = (tx: Tx, address: string) => changes(tx).filter((c) => c.owner === address && c.coin === SUI);
  const funds = (tx: Tx, address: string) => own(tx, address).some((c) => c.amount > 0n);
  const incoming = addresses.map((address, i) =>
    (found[i]?.transactions.nodes ?? []).filter((tx) => tx.sender && tx.sender.address !== address));
  // Anything later than the visible source can't change the answer.
  await readRest(addresses.flatMap((address, i) => {
    const known = incoming[i]!.findIndex((tx) => funds(tx, address));
    return incoming[i]!.slice(0, known < 0 ? undefined : known).filter((tx) => !own(tx, address).length);
  }));
  const funders = new Map<string, string>();
  let truncated = 0;
  addresses.forEach((address, i) => {
    for (const tx of incoming[i]!) {
      if (funds(tx, address)) funders.set(address, tx.sender!.address);
      else if (isCut(tx) && !own(tx, address).length) truncated++;
      else continue;
      break;
    }
  });
  return { funders, truncated };
}

/** Once this is true, unread pages can't change the answer. */
const isSale = (from: string, tx: Tx, coin: string) =>
  changes(tx).some((c) => c.owner === from && c.coin !== coin && c.amount > (c.coin === SUI ? GAS_NOISE_MIST : 0n));

/** Counts "bought and passed on at once", but not an aggregator fee paid in the coin: it is smaller than the purchase. */
function transfersOf(from: string, tx: Tx, coin: string): Transfer[] {
  if (isSale(from, tx, coin)) return [];
  const all = changes(tx);
  const net = all.reduce((sum, c) => (c.owner === from && c.coin === coin ? sum + c.amount : sum), 0n);
  const kept = net > 0n ? net : 0n;
  return all.filter((c) => c.coin === coin && c.owner !== from && c.amount > kept).map((c) => ({ from, to: c.owner }));
}

/** Checkpoints: transfers are searched after `after`, and also in the last transactions before `before`. */
interface Wallet { address: string; after: number | null; before?: number }

async function follow(sui: Reader, readRest: ReadRest, start: Wallet[], coin: string) {
  const balances = new Map<string, bigint>();
  const objects = new Set<string>();
  const transfers = new Map<string, Transfer>();
  const seen = new Set(start.map((w) => w.address));
  let front = start;
  let skipped = 0;
  let truncated = 0;
  const unclear = (address: string, txs: Tx[]) => txs.filter((tx) => isCut(tx) && !isSale(address, tx, coin));
  for (let hop = 0; hop <= TRANSFER_HOPS_MAX && front.length; hop++) {
    const last = hop === TRANSFER_HOPS_MAX;
    const found = await sui.batch<Wallet, { balance: { totalBalance: string } | null; asObject?: object | null; transactions?: { nodes: (Tx & Dated)[] }; earlier?: { nodes: (Tx & Dated)[] } }>(
      front,
      ({ address, after, before }) => `${at(address)}{balance(coinType:${JSON.stringify(coin)}){totalBalance}asObject{address}${last ? '' :
        `transactions(first:${SENT_PER_WALLET},relation:SENT${after === null ? '' : `,filter:{afterCheckpoint:${after}}`}){${txNodes('', CHECKPOINT)}}`}${before === undefined ? '' :
        `earlier:transactions(last:${SENT_PER_WALLET},relation:SENT,filter:{beforeCheckpoint:${before}}){${txNodes('', CHECKPOINT)}}`}}`,
      ADDRESS_BATCH,
    );
    const sent = front.map((_, i) => [...(found[i]?.earlier?.nodes ?? []), ...(found[i]?.transactions?.nodes ?? [])]);
    await readRest(front.flatMap(({ address }, i) => unclear(address, sent[i]!)));
    const next: Wallet[] = [];
    front.forEach(({ address }, i) => {
      balances.set(address, BigInt(found[i]?.balance?.totalBalance ?? 0));
      if (found[i]?.asObject) objects.add(address);
      truncated += unclear(address, sent[i]!).length;
      for (const tx of sent[i]!) {
        for (const t of transfersOf(address, tx, coin)) {
          transfers.set(`${t.from} ${t.to}`, t);
          if (seen.has(t.to)) continue;
          seen.add(t.to);
          next.push({ address: t.to, after: tx.effects.checkpoint.sequenceNumber - 1 });
        }
      }
    });
    // An airdrop to thousands must not exhaust the node limit.
    front = next.slice(0, EARLY_BUYERS_MAX);
    skipped += next.length - front.length;
  }
  return { balances, objects, transfers: [...transfers.values()], skipped, truncated };
}

/** For recipients over the per-hop limit: without their balances group shares would be too low. */
async function balancesOf(sui: Reader, addresses: string[], coin: string) {
  const found = await sui.batch<string, { balance: { totalBalance: string } | null; asObject?: object | null }>(
    addresses, (a) => `${at(a)}{balance(coinType:${JSON.stringify(coin)}){totalBalance}asObject{address}}`, ADDRESS_BATCH,
  );
  return {
    balances: addresses.map((a, i): [string, bigint] => [a, BigInt(found[i]?.balance?.totalBalance ?? 0)]),
    objects: addresses.filter((_, i) => found[i]?.asObject),
  };
}

interface SentPage<N> { transactions: { pageInfo: { hasPreviousPage: boolean; startCursor: string }; nodes: N[] } }

/** `each` returns whether the next page is needed. */
export async function pageBack<N>(
  sui: Reader, addresses: string[], args: string, fields: string, each: (address: string, nodes: N[]) => boolean,
): Promise<void> {
  let open: { address: string; before: string | null }[] = addresses.map((address) => ({ address, before: null }));
  for (let page = 0; page < HUB_TRANSACTIONS / GRAPHQL_PAGE && open.length; page++) {
    const pages = await sui.batch<(typeof open)[number], SentPage<N>>(
      open,
      ({ address, before }) => `${at(address)}{transactions(last:${GRAPHQL_PAGE},${args}${before ? `,before:${JSON.stringify(before)}` : ''}){pageInfo{hasPreviousPage startCursor} ${fields}}}`,
      ADDRESS_BATCH,
    );
    open = open.flatMap(({ address }, i) => {
      const txs = pages[i]?.transactions;
      return each(address, txs?.nodes ?? []) && txs?.pageInfo.hasPreviousPage ? [{ address, before: txs.pageInfo.startCursor }] : [];
    });
  }
}

/** No entry: a transaction was cut, so a hub can't be ruled out. */
export async function recipients(sui: Reader, addresses: string[]): Promise<Map<string, string[]>> {
  const found = new Map(addresses.map((a) => [a, new Set<string>()]));
  const cut = new Set<string>();
  await pageBack<Tx>(sui, addresses, 'relation:SENT', txNodes('', ''), (address, txs) => {
    const got = found.get(address)!;
    for (const tx of txs) {
      if (isCut(tx)) cut.add(address);
      for (const c of changes(tx)) if (c.owner !== address && c.amount > 0n) got.add(c.owner);
    }
    return got.size <= HUB_RECIPIENTS;
  });
  return new Map([...found].flatMap(([address, got]): [string, string[]][] =>
    cut.has(address) && got.size <= HUB_RECIPIENTS ? [] : [[address, [...got]]]));
}

/** hubs already sent to more than HUB_RECIPIENTS addresses, so they need no check. */
function hubSuspects(ours: Set<string>, funders: Map<string, string>, transfers: Transfer[]) {
  const funded = new Map<string, number>();
  for (const f of funders.values()) funded.set(f, (funded.get(f) ?? 0) + 1);
  const sent = new Map<string, Set<string>>();
  const got = new Map<string, Set<string>>();
  for (const { from, to } of transfers) {
    sent.set(from, (sent.get(from) ?? new Set()).add(to));
    got.set(to, (got.get(to) ?? new Set()).add(from));
  }
  const weight = new Map([...funded].filter(([f, n]) => n > 1 && !ours.has(f)));
  for (const [to, from] of got) {
    if (ours.has(to)) continue;
    if (from.size > 1 || sent.has(to)) weight.set(to, (weight.get(to) ?? 0) + from.size + (sent.get(to)?.size ?? 0));
  }
  const hubs = new Map([...sent].flatMap(([a, to]): [string, string[]][] =>
    to.size > HUB_RECIPIENTS && !ours.has(a) ? [[a, [...to]]] : []));
  const suspects = [...weight].filter(([a]) => !hubs.has(a)).sort((a, b) => b[1] - a[1]).map(([a]) => a);
  return { suspects, hubs };
}

export async function collectClusterData(sui: Reader, input: Omit<ClusterInput, 'supply'>): Promise<CollectedData> {
  const coin = normalizeStructTag(input.coinType);
  const readRest = restReader(sui);
  const [curve, turbosCurve] = await Promise.all([
    curveOf(sui, MOVE_PUMP_CONFIG, `${MOVE_PUMP}::move_pump::Pool`, coin),
    curveOf(sui, TURBOS_PUMP_CONFIG, `${TURBOS_PUMP}::turbospump::Pool`, coin),
  ]);
  const { buyers, launchpad, opened, truncated } = turbosCurve !== null
    ? { buyers: [], launchpad: true, opened: null, truncated: 0 }
    : await earlyBuyers(sui, readRest, curve ?? input.firstPool, coin, curve !== null);
  if (launchpad) {
    return {
      launchpad, buyers: [], funders: new Map(), funderRecipients: new Map(), transfers: [],
      balances: new Map(), dropped: { recipients: 0, unchecked: 0, truncated: 0 },
    };
  }
  const wallets: Wallet[] = buyers.map((b) => ({ address: b.address, after: b.checkpoint - 1 }));
  const { creator } = input;
  if (creator !== null) {
    const bought = wallets.findIndex((w) => w.address === creator);
    if (bought >= 0) wallets.splice(bought, 1);
    // The creator hands the coin out around the pool opening, so read both sides of it.
    wallets.push(opened === null ? { address: creator, after: null } : { address: creator, after: opened - 1, before: opened });
  }
  const [{ funders, truncated: unfunded }, { balances, objects, transfers: seen, ...lost }] = await Promise.all([
    firstFunders(sui, readRest, buyers.map((b) => b.address)),
    follow(sui, readRest, wallets, coin),
  ]);
  const ours = new Set(wallets.map((w) => w.address));
  const missing = [...new Set(seen.map((t) => t.to))].filter((a) => !balances.has(a));
  const late = await balancesOf(sui, missing, coin);
  for (const a of late.objects) objects.add(a);
  const transfers = seen.filter((t) => !objects.has(t.to));
  const { suspects, hubs } = hubSuspects(ours, funders, transfers);
  const all = new Map([...balances, ...late.balances]);
  const tokens = (a: string) => all.get(a) ?? 0n;
  // An exchange among the largest recipients would inflate a group's share.
  const holders = [...new Set(transfers.map((t) => t.to))]
    .filter((a) => !ours.has(a) && !hubs.has(a) && !suspects.includes(a) && tokens(a) > 0n)
    .sort((a, b) => (tokens(a) < tokens(b) ? 1 : tokens(a) > tokens(b) ? -1 : 0))
    .slice(0, HUB_CHECKS);
  const heads = [...suspects.slice(0, HUB_CHECKS), ...holders];
  const checked = await recipients(sui, heads);
  // An unchecked address may be an exchange, so transfers into it are dropped.
  const unchecked = new Set([...suspects, ...holders].filter((a) => !checked.has(a)));
  // Record hubs from all transfers: without those to unchecked addresses the
  // recipient count may fall below the limit.
  const funderRecipients = new Map([...checked, ...hubs]);
  // An empty entry allows a funding link.
  for (const f of funders.values()) if (ours.has(f)) funderRecipients.set(f, []);
  return {
    launchpad, buyers, funders, funderRecipients, balances: new Map([...all].filter(([a]) => !objects.has(a))),
    transfers: transfers.filter((t) => !unchecked.has(t.to)),
    dropped: { recipients: lost.skipped, unchecked: unchecked.size, truncated: truncated + unfunded + lost.truncated },
  };
}
