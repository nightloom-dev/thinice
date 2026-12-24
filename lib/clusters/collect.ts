// Первые покупатели пула и их связи из сети (SPEC §5.3, шаги 2–4). Связи из этих данных строит links.ts.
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
// Отправителя и чекпоинт просит только тот, кто их читает: каждый байт удлиняет пачку, и у монеты с длинным именем она
// раньше делится пополам (GRAPHQL_BODY_MAX_BYTES). Поэтому и в запросах балансов нет пробелов между полями.
const SENDER = 'sender{address} ';
const CHECKPOINT = 'checkpoint{sequenceNumber} ';
const txNodes = (sender: string, checkpoint: string) => `nodes{digest ${sender}effects{${checkpoint}${balanceChanges()}}}`;
const SUI = normalizeStructTag('0x2::sui::SUI');
const GAS_NOISE_MIST = BigInt(GAS_NOISE_SUI * 1e9);
// Модули пулов DEX из GeckoTerminal. Всё остальное на месте пула — кривая лаунчпада.
const DEX_POOL = /::(pool::Pool|spot_dex::Pool|swap::Pool|lb_pair::LBPair|pair::Pair(Metadata)?)\b/;
// Модули обычного создания пула DEX. Список разрешённых: незнакомый лаунчпад даёт unknown, а не ложный зелёный.
const POOL_OPENER = /^(pool_creator|pool_script|pool_factory|factory|gateway|create_pool|pool|utils|config|liquidity_lock)/;
// Системные пакеты 0x1–0x3 о происхождении пула не говорят.
const SYSTEM_PACKAGE = /^0x0{63}[123]$/;

// MovePump — самый массовый лаунчпад Sui (проба 22.12.2026), один поддержанный. Тип его объектов и общий Configuration.
const MOVE_PUMP = '0x92fecee99603c0628ced2fbd37f85c05f6c0049c183eb6b1b58db24764c6c7bc';
const MOVE_PUMP_CONFIG = '0xd746495d04a6119987c2b9334c5fefd7d8cff52a8a02a3ea4e3995b9a041ace4';
// TurbosPump не поддержан, но узнать его по пулу DEX нельзя: пул открывает его кошелёк обычным deploy_pool (проба 22.12.2026).
const TURBOS_PUMP = '0x96e1396c8a771c8ae404b86328dc27e7b66af39847a31926980c96dbc1096a15';
const TURBOS_PUMP_CONFIG = '0xd86685fc3c3d989385b9311ef55bfc01653105670209ac4276ebb6c83d7df928';

const changes = (tx: Tx) => tx.effects.balanceChanges.nodes.flatMap((c) =>
  c.owner ? [{ owner: c.owner.address, coin: c.coinType.repr, amount: BigInt(c.amount) }] : []);

// ponytail: дочитываем (restReader) не всё: сделка длиннее четырёх страниц или сверх ADDRESS_BATCH на сбор остаётся
// обрезанной и считается в dropped.truncated. Мало — поднять пределы там, цена — запросы к ноде.
const isCut = (tx: Tx) => tx.effects.balanceChanges.pageInfo.hasNextPage;

type ReadRest = (txs: Tx[]) => Promise<void>;

/**
 * Дочитывает изменения баланса обрезанных сделок прямо в них; один на весь сбор: пределы и прочитанное общие. Отказ
 * узла сбор не роняет: сделка остаётся обрезанной.
 */
function restReader(sui: Reader): ReadRest {
  const read = new Map<string, Promise<BalanceChanges>>();

  async function rest(cut: Tx[]): Promise<BalanceChanges[]> {
    const full = cut.map((tx) => tx.effects.balanceChanges);
    for (let page = 0; page < 3; page++) {   // с первой страницей — до 200 изменений баланса на сделку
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

/** Пул открыт вызовом чужого модуля — миграция с лаунчпада. Команды не видны целиком — тоже считаем миграцией. */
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
 * Кривая монеты на лаунчпаде или null. Это динамический объект Configuration, ключ — адрес пакета монеты без 0x.
 * На MovePump через неё идут все покупки до миграции, а пул DEX открывает потом кошелёк лаунчпада обычным вызовом.
 */
async function curveOf(sui: Reader, config: string, type: string, coin: string): Promise<string | null> {
  const data = await sui.query<{ address?: { dynamicObjectField: { value: { address: string; contents: { type: { repr: string } } } } | null } | null }>(
    `query($config: SuiAddress!, $key: Base64!) { address(address: $config) { dynamicObjectField(name: { type: "0x1::ascii::String", bcs: $key }) {
      value { ... on MoveObject { address contents { type { repr } } } } } } }`,
    { config, key: bcs.string().serialize(coin.slice(2, coin.indexOf('::'))).toBase64() },
  );
  const curve = data.address?.dynamicObjectField?.value;
  // Ключ не различает монеты одного пакета — сверяем тип.
  return curve?.contents.type.repr === `${type}<${coin}>` ? curve.address : null;
}

/**
 * Первые транзакции пула (или кривой MovePump — isCurve): по одной записи на покупателя, не больше EARLY_BUYERS_MAX. Неудачные покупки ботов до
 * открытия торгов монету не двигают и в EARLY_TRANSACTIONS не входят (ADR-0020).
 */
async function earlyBuyers(sui: Reader, readRest: ReadRest, pool: string, coin: string, isCurve: boolean) {
  const buyers = new Map<string, Buyer>();
  const opening = isCurve ? Promise.resolve(false) : openedByLaunchpad(sui, pool);
  let launchpad = false;
  let truncated = 0;   // обрезанные транзакции, где покупка отправителя не видна
  let opened: number | null = null;   // чекпоинт первой транзакции пула
  let moved = 0;   // транзакции, где монета сменила владельца
  let after: string | null = null;
  const moves = (tx: Tx) => isCut(tx) || changes(tx).some((c) => c.coin === coin);
  /** Сколько монеты получил отправитель; null — его изменение осталось за обрезом. */
  const bought = (tx: PoolTx) => {
    const own = changes(tx).filter((c) => c.owner === tx.sender?.address && c.coin === coin);
    return isCut(tx) && !own.length ? null : own.reduce((sum, c) => sum + c.amount, 0n);
  };
  /**
   * Обрезанные сделки страницы, от которых ещё зависит список покупателей. Сначала по одной на отправителя: если она
   * окажется покупкой, остальные его сделки читать незачем. Затем все оставшиеся разом, чтобы не ждать узел по одной.
   */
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

/**
 * Покупатель → отправитель его первого входящего SUI. До него встретилась чужая обрезанная транзакция, где SUI
 * покупателя не видно, — первым мог быть её отправитель: источник неизвестен (truncated).
 */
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
  // Дочитываем только то, что раньше видимого источника: дальше ответ уже не изменится.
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

/** Продажа: отправитель получил что-то, кроме возврата за газ. Если это уже видно, непрочитанные страницы ничего не изменят. */
const isSale = (from: string, tx: Tx, coin: string) =>
  changes(tx).some((c) => c.owner === from && c.coin !== coin && c.amount > (c.coin === SUI ? GAS_NOISE_MIST : 0n));

/**
 * Пересылка: другой адрес получил монеты больше, чем осталось отправителю, и это не продажа. Сюда входит
 * «купил и сразу отдал» одной транзакцией, а комиссия агрегатора монетой при покупке — нет: она меньше купленного.
 */
function transfersOf(from: string, tx: Tx, coin: string): Transfer[] {
  if (isSale(from, tx, coin)) return [];
  const all = changes(tx);
  const net = all.reduce((sum, c) => (c.owner === from && c.coin === coin ? sum + c.amount : sum), 0n);
  const kept = net > 0n ? net : 0n;
  return all.filter((c) => c.coin === coin && c.owner !== from && c.amount > kept).map((c) => ({ from, to: c.owner }));
}

/** after — пересылки ищем в отправленном после этого чекпоинта; before — ещё и в последнем перед этим. */
interface Wallet { address: string; after: number | null; before?: number }

/** Балансы и пересылки покупателей и создателя, затем получателей — до TRANSFER_HOPS_MAX переходов. */
async function follow(sui: Reader, readRest: ReadRest, start: Wallet[], coin: string) {
  const balances = new Map<string, bigint>();
  const objects = new Set<string>();
  const transfers = new Map<string, Transfer>();
  const seen = new Set(start.map((w) => w.address));
  let front = start;
  let skipped = 0;
  let truncated = 0;
  /** Обрезанные сделки, где ещё могут найтись пересылки. */
  const unclear = (address: string, txs: Tx[]) => txs.filter((tx) => isCut(tx) && !isSale(address, tx, coin));
  for (let hop = 0; hop <= TRANSFER_HOPS_MAX && front.length; hop++) {
    const last = hop === TRANSFER_HOPS_MAX;   // дальше не идём: нужен только баланс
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
    // ponytail: не больше EARLY_BUYERS_MAX новых кошельков на переход — раздача на тысячи не съест лимит ноды.
    front = next.slice(0, EARLY_BUYERS_MAX);
    skipped += next.length - front.length;
  }
  return { balances, objects, transfers: [...transfers.values()], skipped, truncated };
}

/** Только балансы: получателям сверх лимита на переход, иначе доли групп занижены. */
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

/**
 * Транзакции адресов страницами от новых к старым, не больше HUB_TRANSACTIONS на адрес. `args` — связь и фильтр,
 * `each` получает страницу и говорит, нужна ли следующая.
 */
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

/**
 * Получатели из последних 200 транзакций адреса; хватает первых HUB_RECIPIENTS + 1 разных. Если их меньше, но
 * какая-то транзакция обрезана, хаб не исключён — записи нет.
 */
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

/**
 * Кого проверять на хаб (см. types.ts): посторонних — общих источников денег и узлы пересылок. Первыми — те, кто
 * связывает больше кошельков. Покупателей и создателя (ours) links.ts по числу получателей не отсеивает.
 * hubs — посторонние, кто уже в наших пересылках отправил больше HUB_RECIPIENTS адресам: проверять нечего.
 */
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
    // Создатель раздаёт монету вокруг открытия пула: последнее до него и первое после. Пустой пул — с начала.
    wallets.push(opened === null ? { address: creator, after: null } : { address: creator, after: opened - 1, before: opened });
  }
  const [{ funders, truncated: unfunded }, { balances, objects, transfers: seen, ...lost }] = await Promise.all([
    firstFunders(sui, readRest, buyers.map((b) => b.address)),
    follow(sui, readRest, wallets, coin),
  ]);
  const ours = new Set(wallets.map((w) => w.address));
  const missing = [...new Set(seen.map((t) => t.to))].filter((a) => !balances.has(a));
  const late = await balancesOf(sui, missing, coin);
  // Объект (пул, контракт) — не кошелёк: ни в связи, ни в балансы.
  for (const a of late.objects) objects.add(a);
  const transfers = seen.filter((t) => !objects.has(t.to));
  const { suspects, hubs } = hubSuspects(ours, funders, transfers);
  const all = new Map([...balances, ...late.balances]);
  const tokens = (a: string) => all.get(a) ?? 0n;
  // Крупнейшие балансы получателей, которые монету дальше не слали: биржа среди них раздула бы долю группы.
  // ponytail: не больше HUB_CHECKS; биржа с балансом меньше них останется в группе.
  const holders = [...new Set(transfers.map((t) => t.to))]
    .filter((a) => !ours.has(a) && !hubs.has(a) && !suspects.includes(a) && tokens(a) > 0n)
    .sort((a, b) => (tokens(a) < tokens(b) ? 1 : tokens(a) > tokens(b) ? -1 : 0))
    .slice(0, HUB_CHECKS);
  // Одной пачкой: страницы транзакций всех проверяемых читаются одновременно.
  const heads = [...suspects.slice(0, HUB_CHECKS), ...holders];
  const checked = await recipients(sui, heads);
  // Непроверенный адрес может быть биржей: links.ts не свяжет по деньгам без записи, пересылки в него убираем сами.
  const unchecked = new Set([...suspects, ...holders].filter((a) => !checked.has(a)));
  // Хабы записываем по всем пересылкам: без переводов в непроверенных их получателей может остаться меньше предела.
  const funderRecipients = new Map([...checked, ...hubs]);
  // Своих на хаб не проверяем: пустая запись разрешает связь по деньгам.
  for (const f of funders.values()) if (ours.has(f)) funderRecipients.set(f, []);
  return {
    launchpad, buyers, funders, funderRecipients, balances: new Map([...all].filter(([a]) => !objects.has(a))),
    transfers: transfers.filter((t) => !unchecked.has(t.to)),
    dropped: { recipients: lost.skipped, unchecked: unchecked.size, truncated: truncated + unfunded + lost.truncated },
  };
}
