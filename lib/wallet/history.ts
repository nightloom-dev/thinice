// История кошелька в сделки с ценой пула до и после (SPEC §11.2). Цена — только из CLMM-пулов Cetus.
import type { SuiReader } from "../../src/contracts/sui.ts";
import {
  GAS_NOISE_SUI, GRAPHQL_PAGE, HISTORY_DAYS, HISTORY_DETAILS_BATCH, HISTORY_MAX_TRANSACTIONS, METADATA_BATCH,
} from "../thresholds.ts";
import { USDC } from "./portfolio.ts";

export const SUI = `0x${"2".padStart(64, "0")}::sui::SUI`;
const CETUS_POOL = "0x1eabed72c53feb3805120a081dc15963c204dc8d091542592abaf7a35689b2fb::pool::Pool<";

interface Leg { coinType: string; symbol: string; decimals: number; amount: bigint }

export interface Trade {
  digest: string;
  at: string;
  /** Токен сделки: монета не SUI и не USDC; в паре SUI/USDC — USDC; без обеих — полученная. */
  token: Leg;
  quote: Leg;
  side: "buy" | "sell";
  /** Цена целого токена в монете quoteType (вторая монета пула, не обязательно quote); null — «not measured». */
  price: { pool: string; before: number; after: number; quoteType: string } | null;
}

interface Page<T> { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: T[] }

interface ListData {
  transactions: {
    pageInfo: { hasPreviousPage: boolean; startCursor: string | null };
    nodes: {
      digest: string;
      effects: {
        status: "SUCCESS" | "FAILURE";
        timestamp: string;
        balanceChanges: Page<{ owner: { address: string } | null; coinType: { repr: string }; amount: string }>;
      };
    }[];
  };
}

interface PoolState { asMoveObject: { contents: { type: { repr: string }; price: { json: string } | null } | null } | null }
type Changes = Page<{ address: string; inputState: PoolState | null; outputState: PoolState | null }>;
interface Details { effects: { objectChanges: Changes } }

const EFFECTS = `status timestamp balanceChanges(first: ${GRAPHQL_PAGE}) {
      pageInfo { hasNextPage endCursor } nodes { owner { address } coinType { repr } amount }
    }`;

/** `bounded` — только до чекпоинта $checkpoint (не включая его). */
const list = (bounded: boolean) => `query ($address: SuiAddress!, $last: Int!, $before: String${bounded ? ", $checkpoint: UInt53" : ""}) {
  transactions(last: $last, before: $before, filter: { sentAddress: $address${bounded ? ", beforeCheckpoint: $checkpoint" : ""} }) {
    pageInfo { hasPreviousPage startCursor }
    nodes { digest effects { ${EFFECTS} } }
  }
}`;

const ONE = `query ($digest: String!) {
  checkpoint { sequenceNumber timestamp }
  transaction(digest: $digest) { digest sender { address } effects { checkpoint { sequenceNumber } ${EFFECTS} } }
}`;

type Node = ListData["transactions"]["nodes"][number];
interface One {
  checkpoint: { sequenceNumber: number; timestamp: string };
  transaction: (Node & { sender: { address: string } | null; effects: { checkpoint: { sequenceNumber: number } } }) | null;
}

/** Конец истории: транзакция, после которой ничего не читаем. */
export interface Until { digest: string; checkpoint: number; at: string }

/** Одна транзакция по digest; isSwap — обмен в том же смысле, что и в истории. null — такой нет. */
export async function readTransaction(sui: SuiReader, digest: string) {
  const { checkpoint: read, transaction } = await sui.query<One>(ONE, { digest });
  if (!transaction) return null;
  const { sender, effects } = transaction;
  const address = sender?.address ?? "";
  const until: Until = { digest, checkpoint: effects.checkpoint.sequenceNumber, at: effects.timestamp };
  return { read, sender: address, at: effects.timestamp, isSwap: asSwap(address, transaction) !== null, until };
}

// Только цена: объекты целиком — 11 МБ на 105 сделок вместо 0,9 (замер 2026-12-22).
const STATE = '{ asMoveObject { contents { type { repr } price: extract(path: "current_sqrt_price") { json } } } }';
const details = (digest: string, after: string | null) => `transaction(digest: "${digest}") { effects {
  objectChanges(first: ${GRAPHQL_PAGE}${after ? `, after: "${after}"` : ""}) {
    pageInfo { hasNextPage endCursor } nodes { address inputState ${STATE} outputState ${STATE} }
  }
} }`;

interface Swap { digest: string; at: string; spent: [string, bigint]; received: [string, bigint] }

/** Своп — ровно одна монета ушла и одна пришла; изменение SUI меньше порога — газ. */
function asSwap(address: string, { digest, effects }: Node): Swap | null {
  const { status, timestamp, balanceChanges } = effects;
  // Больше страницы изменений — это рассылка, а не обмен.
  if (status !== "SUCCESS" || balanceChanges.pageInfo.hasNextPage) return null;
  const spent: [string, bigint][] = [];
  const received: [string, bigint][] = [];
  for (const { owner, coinType, amount } of balanceChanges.nodes) {
    const value = BigInt(amount);
    const size = value < 0n ? -value : value;
    if (owner?.address !== address || value === 0n) continue;
    if (coinType.repr === SUI && size < BigInt(GAS_NOISE_SUI * 1e9)) continue;
    (value < 0n ? spent : received).push([coinType.repr, size]);
  }
  if (spent.length !== 1 || received.length !== 1) return null;
  return { digest, at: timestamp, spent: spent[0]!, received: received[0]! };
}

/**
 * Успешные обмены за 90 дней среди последних 300 отправленных транзакций, старые впереди.
 * С `until` окно отсчитывается от этой транзакции и кончается ею.
 */
async function swaps(sui: SuiReader, address: string, until?: Until): Promise<Swap[]> {
  const since = (until ? Date.parse(until.at) : Date.now()) - HISTORY_DAYS * 86_400_000;
  // Чекпоинт самой транзакции включаем, а соседей по нему, шедших после неё, пропускаем.
  const bound = until && { checkpoint: until.checkpoint + 1 };
  let reached = !until;
  const found: Swap[] = [];
  let before: string | null = null;
  let left = HISTORY_MAX_TRANSACTIONS;
  while (left > 0) {
    const { transactions }: ListData = await sui.query<ListData>(list(!!until), { address, last: Math.min(left, GRAPHQL_PAGE), before, ...bound });
    for (const node of [...transactions.nodes].reverse()) {
      if (Date.parse(node.effects.timestamp) < since) return found.reverse();
      reached ||= node.digest === until?.digest;
      if (!reached) continue;
      const swap = asSwap(address, node);
      if (swap) found.push(swap);
      left--;
    }
    if (!transactions.pageInfo.hasPreviousPage) break;
    before = transactions.pageInfo.startCursor;
  }
  return found.reverse();
}

interface Pool { address: string; coins: [string, string]; before: bigint; after: bigint }

/** Пулы Cetus, цену которых транзакция сдвинула. */
async function movedPools(sui: SuiReader, digest: string, first: Details): Promise<Pool[]> {
  const pools: Pool[] = [];
  let page = first.effects.objectChanges;
  for (;;) {
    for (const { address, inputState, outputState } of page.nodes) {
      const input = inputState?.asMoveObject?.contents;
      if (!input?.type.repr.startsWith(CETUS_POOL)) continue;
      const before = input.price?.json;
      const after = outputState?.asMoveObject?.contents?.price?.json;
      const [a, b] = input.type.repr.slice(CETUS_POOL.length, -1).split(",");
      if (before && after && before !== after && a && b) pools.push({ address, coins: [a, b], before: BigInt(before), after: BigInt(after) });
    }
    if (!page.pageInfo.hasNextPage) return pools;
    const next = await sui.query<{ transaction: Details }>(`{ ${details(digest, page.pageInfo.endCursor)} }`);
    page = next.transaction.effects.objectChanges;
  }
}

export async function readTrades(sui: SuiReader, address: string, until?: Until): Promise<Trade[]> {
  const list = await swaps(sui, address.toLowerCase(), until);
  const changes = await sui.batch<Swap, Details>(list, (s) => details(s.digest, null), HISTORY_DETAILS_BATCH);

  const parsed = await Promise.all(list.map(async (swap, i) => {
    const { spent, received } = swap;
    const has = (coin: string) => spent[0] === coin || received[0] === coin;
    const quoteType = has(SUI) ? SUI : has(USDC.type) ? USDC.type : spent[0];
    // В паре SUI/USDC quote — SUI, значит токен — USDC.
    const side: Trade["side"] = received[0] === quoteType ? "sell" : "buy";
    const [token, quote] = side === "buy" ? [received, spent] : [spent, received];
    const details = changes[i];
    const pools = details ? (await movedPools(sui, swap.digest, details)).filter((p) => p.coins.includes(token[0])) : [];
    // ponytail: из нескольких пулов берём наименьший сдвиг, цена ошибки — нижняя граница.
    return { swap, side, token, quote, pool: pools.sort((a, b) => shift(a) - shift(b))[0] };
  }));

  const types = [...new Set(parsed.flatMap((p) => [p.token[0], p.quote[0], ...(p.pool?.coins ?? [])]))];
  const metadata = await sui.batch<string, { symbol: string | null; decimals: number | null }>(
    types, (type) => `coinMetadata(coinType: "${type}") { symbol decimals }`, METADATA_BATCH);
  const coins = new Map(types.map((type, i) => [type, metadata[i]]));

  return parsed.flatMap(({ swap, side, token, quote, pool }) => {
    const leg = ([coinType, amount]: [string, bigint]): Leg | null => {
      const meta = coins.get(coinType);
      return meta?.decimals == null ? null : { coinType, symbol: meta.symbol ?? "?", decimals: meta.decimals, amount };
    };
    const tokenLeg = leg(token);
    const quoteLeg = leg(quote);
    // Без decimals суммы не перевести в деньги — такую сделку не считаем.
    if (!tokenLeg || !quoteLeg) return [];
    return [{ digest: swap.digest, at: swap.at, token: tokenLeg, quote: quoteLeg, side, price: pool ? price(pool, token[0], coins) : null }];
  });
}

/** Модуль логарифма сдвига: не зависит от того, какой по счёту в пуле токен. */
const shift = (p: Pool) => Math.abs(Math.log(Number(p.after) / Number(p.before)));

/** Квадрат current_sqrt_price (Q64.64) — цена coin_a в coin_b; токен в пуле второй — переворачиваем. */
function price(pool: Pool, token: string, coins: Map<string, { decimals: number | null } | null | undefined>): Trade["price"] {
  const [a, b] = pool.coins;
  const decimalsA = coins.get(a)?.decimals;
  const decimalsB = coins.get(b)?.decimals;
  if (decimalsA == null || decimalsB == null) return null;
  const inB = (sqrt: bigint) => (Number(sqrt) / 2 ** 64) ** 2 * 10 ** (decimalsA - decimalsB);
  const of = (sqrt: bigint) => (token === a ? inB(sqrt) : 1 / inB(sqrt));
  return { pool: pool.address, before: of(pool.before), after: of(pool.after), quoteType: token === a ? b : a };
}
