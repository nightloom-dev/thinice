// Очередь на выход на реальных монетах кластера: покупка, их продажа, наша продажа (SPEC §1.2, §6.4).
import { isValidSuiAddress, normalizeStructTag, normalizeSuiAddress, parseStructTag } from "@mysten/sui/utils";
import type { Proof, ProofInput } from "../../src/contracts/simulate.ts";
import type { SuiReader } from "../../src/contracts/sui.ts";
import { ADDRESS_BATCH, GRAPHQL_PAGE } from "../thresholds.ts";
import { bluefin } from "./bluefin.ts";
import { cetus } from "./cetus.ts";
import { momentum } from "./momentum.ts";
import { SUI, type Dex, type Pool } from "./dex.ts";
import { turbos } from "./turbos.ts";

/** Сборщик по DEX пула; DEX узнаём по пакету в типе объекта. */
const DEXES: [Dex, ...Dex[]] = [cetus, turbos, bluefin, momentum];

interface PoolData {
  packageVersions: { nodes: { address: string }[] };
  object: { asMoveObject: { contents: { type: { repr: string } } } | null } | null;
}

const POOL = `query ($package: SuiAddress!, $pool: SuiAddress!) {
  packageVersions(address: $package, last: 1) { nodes { address } }
  object(address: $pool) { asMoveObject { contents { type { repr } } } }
}`;

/** Пул по id и его сборщик; null — это не пул известного DEX. */
async function getPool(sui: SuiReader, id: string): Promise<{ dex: Dex; pool: Pool } | null> {
  const read = (dex: Dex) => sui.query<PoolData>(POOL, { package: dex.package, pool: id });
  let data = await read(DEXES[0]);
  const repr = data.object?.asMoveObject?.contents.type.repr;
  const dex = DEXES.find((d) => repr?.startsWith(`${d.package}::pool::Pool<`));
  if (!dex) return null;
  // Версию пакета первого DEX спросили тем же запросом, что и тип; остальным — ещё один.
  if (dex !== DEXES[0]) data = await read(dex);
  const types = parseStructTag(repr!).typeParams.map((t) => normalizeStructTag(t));
  return { dex, pool: { package: data.packageVersions.nodes[0]!.address, id, a: types[0]!, b: types[1]!, types } };
}

interface Coins { objects: { nodes: { address: string; contents: { json: { balance: string } } }[] } }

/**
 * Монеты продавцов и сколько из них продаём: не больше sellTokens и не больше, чем есть.
 * ponytail: только первая страница монет каждого адреса и без address balances (чужой симуляцией их не снять);
 * кошельку из сотен мелких монет понадобятся следующие страницы.
 */
async function pickCoins(sui: SuiReader, coin: string, sellers: string[], sellTokens: bigint) {
  const type = JSON.stringify(`0x2::coin::Coin<${coin}>`);
  const found = await sui.batch<string, Coins>(
    [...new Set(sellers.map((s) => normalizeSuiAddress(s)))],
    (seller) => `address(address: "${seller}") { objects(first: ${GRAPHQL_PAGE}, filter: { type: ${type} }) { nodes { address contents { json } } } }`,
    ADDRESS_BATCH,
  );
  const coins = found
    .flatMap((f) => f?.objects.nodes ?? [])
    .map((n) => ({ id: n.address, balance: BigInt(n.contents.json.balance) }))
    .sort((x, y) => (y.balance > x.balance ? 1 : y.balance < x.balance ? -1 : 0));
  const ids: string[] = [];
  let have = 0n;
  // 500 — столько аргументов помещается в один MergeCoins; берём самые крупные.
  for (const c of coins.slice(0, 500)) {
    if (have >= sellTokens || c.balance === 0n) break;
    ids.push(c.id);
    have += c.balance;
  }
  return { ids, sold: have < sellTokens ? have : sellTokens };
}

const refuse = (reason: string): Proof => ({ ok: false, reason });

export async function proveQueue(sui: SuiReader, input: ProofInput): Promise<Proof> {
  const { pool: id, buyMist, sellers, sellTokens } = input;
  if (buyMist <= 0n || sellTokens <= 0n) return refuse("The entry and the amount sold ahead must be above zero");
  // Адреса попадают в текст GraphQL-запроса: пропускаем только настоящие.
  if (!sellers.length || ![id, ...sellers].every((a) => isValidSuiAddress(normalizeSuiAddress(a)))) {
    return refuse("A valid pool and at least one seller address are required");
  }
  try {
    const coin = normalizeStructTag(input.coinType);
    const found = await getPool(sui, id);
    const pair = found && [found.pool.a, found.pool.b];
    if (!found || coin === SUI || !pair!.includes(SUI) || !pair!.includes(coin)) {
      const names = DEXES.map((d) => d.name).join(", ");
      return refuse(`Only ${names} pools of this coin against SUI can be simulated`);
    }
    const { ids, sold } = await pickCoins(sui, coin, sellers, sellTokens);
    if (!ids.length) return refuse("The sellers hold no coins that can be sold in a simulation");
    const left = await found.dex.prove(sui, found.pool, { coin, buyMist, ids, sold });
    if (!left.ok) return refuse(`The network rejects the simulation: ${left.error}`);
    return {
      ok: true,
      pool: id,
      soldTokens: sold.toString(),
      leftSui: left.leftSui,
      curveSui: left.curveSui.toString(),
      checkpoint: left.checkpoint,
    };
  } catch {
    return refuse("Could not run the simulation: the data source failed");
  }
}
