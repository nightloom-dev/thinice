// Первые покупатели пула и их связи из сети (SPEC §5.3, шаги 2–4). Связи из этих данных строит links.ts.
import { normalizeStructTag } from '@mysten/sui/utils';
import type { ClusterInput } from '../../src/contracts/clusters.ts';
import type { SuiReader } from '../../src/contracts/sui.ts';
import {
  ADDRESS_BATCH, EARLY_BUYERS_MAX, EARLY_TRANSACTIONS, FIRST_TRANSACTIONS_PER_ADDRESS, GAS_NOISE_SUI,
  HUB_RECIPIENTS, TRANSFER_HOPS_MAX,
} from '../thresholds.ts';
import type { Buyer, CollectedData, Transfer } from './types.ts';

type Reader = Pick<SuiReader, 'query' | 'batch'>;
interface Tx {
  sender: { address: string } | null;
  effects: {
    checkpoint: { sequenceNumber: number };
    balanceChanges: { nodes: { owner: { address: string } | null; amount: string; coinType: { repr: string } }[] };
  };
}

const PAGE = 50;                 // потолок страницы GraphQL
const SENT_PER_WALLET = 20;      // столько первых отправленных транзакций смотрим в поиске пересылок
const HUB_PAGES = 4;             // 4 × PAGE = «последние 200 транзакций» из SPEC §5.3, шаг 6
const HUB_CHECKS = 40;           // столько адресов проверяем на хаб: на сто с лишним не хватит ни лимита ноды, ни 12 с
const TX = 'nodes{sender{address} effects{checkpoint{sequenceNumber} balanceChanges(first:50){nodes{owner{address} amount coinType{repr}}}}}';
const SUI = normalizeStructTag('0x2::sui::SUI');
const GAS_NOISE_MIST = BigInt(GAS_NOISE_SUI * 1e9);
// Модули пулов DEX из GeckoTerminal. Всё остальное на месте пула — кривая лаунчпада.
const DEX_POOL = /::(pool::Pool|spot_dex::Pool|swap::Pool|lb_pair::LBPair|pair::Pair(Metadata)?)\b/;

const changes = (tx: Tx) => tx.effects.balanceChanges.nodes.flatMap((c) =>
  c.owner ? [{ owner: c.owner.address, coin: c.coinType.repr, amount: BigInt(c.amount) }] : []);

const at = (address: string) => `address(address:${JSON.stringify(address)})`;

/** Первые транзакции пула: по одной записи на покупателя, не больше EARLY_BUYERS_MAX. */
async function earlyBuyers(sui: Reader, pool: string, coin: string) {
  const buyers = new Map<string, Buyer>();
  let launchpad = false;
  let after: string | null = null;
  for (let page = 0; page < EARLY_TRANSACTIONS / PAGE; page++) {
    const data: {
      object?: { asMoveObject: { contents: { type: { repr: string } } } | null } | null;
      transactions: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: Tx[] };
    } = await sui.query(
      `query($pool: SuiAddress!, $after: String) { ${page ? '' : 'object(address: $pool) { asMoveObject { contents { type { repr } } } }'}
        transactions(first: ${PAGE}, after: $after, filter: { affectedObject: $pool }) { pageInfo { hasNextPage endCursor } ${TX} } }`,
      { pool, after },
    );
    const type = data.object?.asMoveObject?.contents.type.repr;
    if (type !== undefined && !DEX_POOL.test(type)) launchpad = true;
    if (launchpad) break;
    for (const tx of data.transactions.nodes) {
      const address = tx.sender?.address;
      const checkpoint = tx.effects.checkpoint.sequenceNumber;
      if (!address || buyers.has(address) || buyers.size >= EARLY_BUYERS_MAX) continue;
      const amount = changes(tx).reduce((sum, c) => (c.owner === address && c.coin === coin ? sum + c.amount : sum), 0n);
      if (amount > 0n) buyers.set(address, { address, checkpoint, amount });
    }
    const { hasNextPage, endCursor } = data.transactions.pageInfo;
    if (!hasNextPage || buyers.size >= EARLY_BUYERS_MAX) break;
    after = endCursor;
  }
  return { buyers: [...buyers.values()], launchpad };
}

/** Покупатель → отправитель его первого входящего SUI. */
async function firstFunders(sui: Reader, addresses: string[]): Promise<Map<string, string>> {
  const found = await sui.batch<string, { transactions: { nodes: Tx[] } }>(
    addresses,
    (a) => `${at(a)}{transactions(first:${FIRST_TRANSACTIONS_PER_ADDRESS},relation:AFFECTED){${TX}}}`,
    ADDRESS_BATCH,
  );
  return new Map(addresses.flatMap((address, i): [string, string][] => {
    const tx = found[i]?.transactions.nodes.find((t) => t.sender && t.sender.address !== address &&
      changes(t).some((c) => c.owner === address && c.coin === SUI && c.amount > 0n));
    return tx ? [[address, tx.sender!.address]] : [];
  }));
}

/**
 * Пересылка: другой адрес получил монеты больше, чем осталось отправителю, и отправитель ничего, кроме
 * возврата за газ, не получил — иначе это продажа. Сюда входит «купил и сразу отдал» одной транзакцией,
 * а комиссия агрегатора монетой при покупке — нет: она меньше купленного.
 */
function transfersOf(from: string, tx: Tx, coin: string): Transfer[] {
  const all = changes(tx);
  const own = all.filter((c) => c.owner === from);
  if (own.some((c) => c.coin !== coin && c.amount > (c.coin === SUI ? GAS_NOISE_MIST : 0n))) return [];
  const net = own.reduce((sum, c) => (c.coin === coin ? sum + c.amount : sum), 0n);
  const kept = net > 0n ? net : 0n;
  return all.filter((c) => c.coin === coin && c.owner !== from && c.amount > kept).map((c) => ({ from, to: c.owner }));
}

interface Wallet { address: string; after: number | null }   // after — с какого чекпоинта искать пересылки

/** Балансы и пересылки покупателей и создателя, затем получателей — до TRANSFER_HOPS_MAX переходов. */
async function follow(sui: Reader, start: Wallet[], coin: string) {
  const balances = new Map<string, bigint>();
  const transfers = new Map<string, Transfer>();
  const seen = new Set(start.map((w) => w.address));
  let front = start;
  for (let hop = 0; hop <= TRANSFER_HOPS_MAX && front.length; hop++) {
    const last = hop === TRANSFER_HOPS_MAX;   // дальше не идём: нужен только баланс
    const found = await sui.batch<Wallet, { balance: { totalBalance: string } | null; transactions?: { nodes: Tx[] } }>(
      front,
      ({ address, after }) => `${at(address)}{balance(coinType:${JSON.stringify(coin)}){totalBalance}${last ? '' :
        ` transactions(first:${SENT_PER_WALLET},relation:SENT${after === null ? '' : `,filter:{afterCheckpoint:${after}}`}){${TX}}`}}`,
      ADDRESS_BATCH,
    );
    const next: Wallet[] = [];
    front.forEach(({ address }, i) => {
      balances.set(address, BigInt(found[i]?.balance?.totalBalance ?? 0));
      for (const tx of found[i]?.transactions?.nodes ?? []) {
        for (const t of transfersOf(address, tx, coin)) {
          transfers.set(`${t.from} ${t.to}`, t);
          if (seen.has(t.to)) continue;
          seen.add(t.to);
          next.push({ address: t.to, after: tx.effects.checkpoint.sequenceNumber - 1 });
        }
      }
    });
    // ponytail: не больше EARLY_BUYERS_MAX новых кошельков на переход — раздача на тысячи не съест лимит ноды.
    front = next.slice(0, EARLY_BUYERS_MAX);
  }
  return { balances, transfers: [...transfers.values()] };
}

/** Получатели из последних 200 транзакций адреса; хватает первых HUB_RECIPIENTS + 1 разных. */
async function recipients(sui: Reader, addresses: string[]): Promise<Map<string, string[]>> {
  const found = new Map(addresses.map((a) => [a, new Set<string>()]));
  let open: { address: string; before: string | null }[] = addresses.map((address) => ({ address, before: null }));
  for (let page = 0; page < HUB_PAGES && open.length; page++) {
    const pages = await sui.batch<(typeof open)[number], { transactions: { pageInfo: { hasPreviousPage: boolean; startCursor: string }; nodes: Tx[] } }>(
      open,
      ({ address, before }) => `${at(address)}{transactions(last:${PAGE},relation:SENT${before ? `,before:${JSON.stringify(before)}` : ''}){pageInfo{hasPreviousPage startCursor} ${TX}}}`,
      ADDRESS_BATCH,
    );
    open = open.flatMap(({ address }, i) => {
      const got = found.get(address)!;
      const txs = pages[i]?.transactions;
      for (const tx of txs?.nodes ?? []) {
        for (const c of changes(tx)) if (c.owner !== address && c.amount > 0n) got.add(c.owner);
      }
      return txs?.pageInfo.hasPreviousPage && got.size <= HUB_RECIPIENTS ? [{ address, before: txs.pageInfo.startCursor }] : [];
    });
  }
  return new Map([...found].map(([address, got]) => [address, [...got]]));
}

/**
 * Кого проверять на хаб (см. types.ts): общих и покупающих источников денег, узлы пересылок. Первыми — те,
 * кто связывает больше кошельков.
 */
function hubSuspects(buyers: Buyer[], funders: Map<string, string>, transfers: Transfer[]): string[] {
  const funded = new Map<string, number>();
  for (const f of funders.values()) funded.set(f, (funded.get(f) ?? 0) + 1);
  const bought = new Set(buyers.map((b) => b.address));
  const sent = new Map<string, Set<string>>();
  const got = new Map<string, Set<string>>();
  for (const { from, to } of transfers) {
    sent.set(from, (sent.get(from) ?? new Set()).add(to));
    got.set(to, (got.get(to) ?? new Set()).add(from));
  }
  const weight = new Map([...funded].filter(([f, n]) => n > 1 || bought.has(f)));
  for (const [to, from] of got) {
    if (from.size > 1 || sent.has(to)) weight.set(to, (weight.get(to) ?? 0) + from.size + (sent.get(to)?.size ?? 0));
  }
  // Кто в наших пересылках уже отправил больше HUB_RECIPIENTS адресам, хаб и без проверки.
  return [...weight].filter(([a]) => (sent.get(a)?.size ?? 0) <= HUB_RECIPIENTS)
    .sort((a, b) => b[1] - a[1]).map(([a]) => a);
}

export async function collectClusterData(sui: Reader, input: Omit<ClusterInput, 'supply'>): Promise<CollectedData> {
  const coin = normalizeStructTag(input.coinType);
  const { buyers, launchpad } = await earlyBuyers(sui, input.firstPool, coin);
  if (launchpad) {
    return { launchpad, buyers: [], funders: new Map(), funderRecipients: new Map(), transfers: [], balances: new Map() };
  }
  const wallets: Wallet[] = buyers.map((b) => ({ address: b.address, after: b.checkpoint - 1 }));
  const { creator } = input;
  if (creator !== null) {
    const bought = wallets.findIndex((w) => w.address === creator);
    if (bought >= 0) wallets.splice(bought, 1);
    // Создатель раздаёт монету и до открытия пула — смотрим с первой его транзакции.
    wallets.push({ address: creator, after: null });
  }
  const [funders, { balances, transfers }] = await Promise.all([
    firstFunders(sui, buyers.map((b) => b.address)),
    follow(sui, wallets, coin),
  ]);
  const suspects = hubSuspects(buyers, funders, transfers);
  const funderRecipients = await recipients(sui, suspects.slice(0, HUB_CHECKS));
  // Непроверенный адрес может быть биржей: links.ts не свяжет по деньгам без записи, пересылки в него убираем сами.
  const unchecked = new Set(suspects.slice(HUB_CHECKS));
  return { launchpad, buyers, funders, funderRecipients, transfers: transfers.filter((t) => !unchecked.has(t.to)), balances };
}
