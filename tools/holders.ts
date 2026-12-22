// Полный обход держателей одной монеты (SPEC §5.4, ADR-0024): все объекты Coin<T> → топ-10 по totalBalance.
// Клиенты, пауза и сохранение прогресса — аргументами; файлы и env — в scan.ts.
import { toJson, type Store } from '../lib/cache.ts';
import { readRights } from '../lib/rights.ts';
import { ADDRESS_BATCH } from '../lib/thresholds.ts';
import type { HolderScan } from '../src/contracts/clusters.ts';
import type { Stamp } from '../src/contracts/common.ts';
import type { SuiReader } from '../src/contracts/sui.ts';

export const HOLDERS_TTL_SEC = 60 * 24 * 60 * 60;
const PAGE = 50;
const FAILURES_MAX = 20;    // отказов страницы подряд
const RETRY_PAUSE_MS = 5_000;
const SAVE_EVERY = 50;      // страниц: файл прогресса большой, не пишем его после каждой
const CANDIDATES = 20;
const TOP = 10;

const OWNER = '{address{address}}';
const COINS = `query($t:String!,$a:String){objects(filter:{type:$t},first:${PAGE},after:$a){pageInfo{hasNextPage endCursor} nodes{owner{... on AddressOwner${OWNER} ... on ConsensusAddressOwner${OWNER}} asMoveObject{contents{json}}}}}`;

interface CoinPage {
  objects: {
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
    nodes: { owner: { address?: { address: string } } | null; asMoveObject: { contents: { json: { balance: string } } } }[];
  };
}

export interface HolderState {
  coinType: string;
  cursor: string | null;
  objects: number;
  balances: Record<string, string>;   // сумма объектов Coin по адресам
  stamp?: Stamp;                      // есть — обход дошёл до конца
  result?: HolderScan;
}

export const newHolderState = (coinType: string): HolderState => ({ coinType, cursor: null, objects: 0, balances: {} });

interface Io {
  sleep: (ms: number) => Promise<unknown>;
  save: (state: HolderState) => void;
  gapMs: number;                      // не чаще одного запроса страницы за это время
  log?: (line: string) => void;
}

async function readPages(sui: SuiReader, state: HolderState, { sleep, save, gapMs, log }: Io): Promise<void> {
  const type = `0x2::coin::Coin<${state.coinType}>`;
  let failures = 0;
  for (let page = 1; ; ) {
    const started = Date.now();
    let objects: CoinPage['objects'];
    try {
      ({ objects } = await sui.query<CoinPage>(COINS, { t: type, a: state.cursor }));
    } catch (cause) {
      if (++failures >= FAILURES_MAX) {
        save(state);
        throw new Error(`${FAILURES_MAX} отказов подряд, прогресс сохранён (${state.objects} объектов). Запустите ещё раз; если отказывает сразу, курсор устарел — добавьте --fresh. ${String(cause)}`, { cause });
      }
      await sleep(RETRY_PAUSE_MS);
      continue;
    }
    failures = 0;
    for (const { owner, asMoveObject } of objects.nodes) {
      state.objects++;
      const address = owner?.address?.address;
      if (!address) continue;
      state.balances[address] = String(BigInt(state.balances[address] ?? 0) + BigInt(asMoveObject.contents.json.balance));
    }
    if (!objects.pageInfo.hasNextPage) return;
    state.cursor = objects.pageInfo.endCursor;
    if (page % SAVE_EVERY === 0) {
      save(state);
      log?.(`прочитано объектов: ${state.objects}`);
    }
    page++;
    const pause = gapMs - (Date.now() - started);
    if (pause > 0) await sleep(pause);
  }
}

const descending = (a: [string, bigint], b: [string, bigint]) => (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0);

/** Продолжает обход с места, где он оборвался, и ранжирует крупнейших по totalBalance. */
export async function scanHolders(sui: SuiReader, state: HolderState, io: Io): Promise<HolderScan> {
  if (!state.stamp) {
    await readPages(sui, state, io);
    const { checkpoint } = await sui.query<{ checkpoint: { sequenceNumber: number; timestamp: string } }>(
      '{ checkpoint { sequenceNumber timestamp } }',
    );
    state.stamp = { source: 'Sui GraphQL', at: checkpoint.timestamp, checkpoint: checkpoint.sequenceNumber };
    io.save(state);
  }

  const supply = BigInt((await readRights(sui, state.coinType))?.token.supply ?? 0);
  if (supply === 0n) throw new Error('не известен выпуск монеты: обход сохранён, запустите ещё раз позже');

  const candidates = Object.entries(state.balances)
    .map(([address, tokens]): [string, bigint] => [address, BigInt(tokens)])
    .sort(descending)
    .slice(0, CANDIDATES)
    .map(([address]) => address);
  const found = await sui.batch<string, { balance: { totalBalance: string } | null }>(
    candidates,
    (a) => `address(address:${JSON.stringify(a)}){balance(coinType:${JSON.stringify(state.coinType)}){totalBalance}}`,
    ADDRESS_BATCH,
  );
  const top = candidates
    .map((address, i): [string, bigint] => [address, BigInt(found[i]?.balance?.totalBalance ?? 0)])
    .filter(([, tokens]) => tokens > 0n)
    .sort(descending)
    .slice(0, TOP)
    .map(([address, tokens]) => ({
      address, tokens: String(tokens), supplyPct: Number((tokens * 1_000_000n) / supply) / 10_000,
    }));

  state.result = { top, objects: state.objects, stamp: state.stamp };
  io.save(state);
  return state.result;
}

/** Кладёт результат в `holders:<coinType>`; store = null — Redis не настроен. Возвращает строку для вывода. */
export async function publishHolders(store: Store | null, coinType: string, result: HolderScan): Promise<string> {
  if (!store) return 'REDIS_URL и REDIS_TOKEN не заданы: в Redis не записано, результат только в файле';
  await store.set(`holders:${coinType}`, toJson(result), HOLDERS_TTL_SEC);
  return `записано в Redis: holders:${coinType}`;
}
