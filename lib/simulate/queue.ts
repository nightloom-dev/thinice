// Очередь на выход на реальных монетах кластера: покупка, их продажа, наша продажа (SPEC §1.2, §6.4).
import { bcs } from "@mysten/sui/bcs";
import { Transaction } from "@mysten/sui/transactions";
import { isValidSuiAddress, normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";
import type { Proof, ProofInput } from "../../src/contracts/simulate.ts";
import type { SuiReader } from "../../src/contracts/sui.ts";
import { ADDRESS_BATCH, GRAPHQL_PAGE } from "../thresholds.ts";
import { curveQuotes, getPool, queueOnCurve, SUI, swapBalance, type CetusPool } from "./cetus.ts";

/** Отправитель без баланса: SUI на покупку берётся из GasCoin (SPEC §1.2). */
const SENDER = normalizeSuiAddress("0x7417");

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

/** Транзакция из трёх свопов; result — номер команды с SUI от нашей продажи, curve — команды котировок до них. */
function queue(pool: CetusPool, coin: string, buyMist: bigint, ids: string[], sold: bigint) {
  const tx = new Transaction();
  const curve = curveQuotes(tx, pool, coin, buyMist, sold);
  const [paid] = tx.splitCoins(tx.gas, [buyMist]);
  const spend = tx.moveCall({ target: "0x2::coin::into_balance", typeArguments: [SUI], arguments: [paid!] });
  const bought = swapBalance(tx, pool, SUI, spend);

  const [first, ...rest] = ids.map((id) => tx.object(id));
  if (rest.length) tx.mergeCoins(first!, rest);
  const [part] = tx.splitCoins(first!, [sold]);
  const dumped = tx.moveCall({ target: "0x2::coin::into_balance", typeArguments: [coin], arguments: [part!] });
  const theirs = swapBalance(tx, pool, coin, dumped);

  const ours = swapBalance(tx, pool, coin, bought);
  const result = tx.getData().commands.length;
  tx.moveCall({ target: "0x2::balance::value", typeArguments: [SUI], arguments: [ours] });
  const back = [theirs, ours].map((balance) =>
    tx.moveCall({ target: "0x2::coin::from_balance", typeArguments: [SUI], arguments: [balance] }),
  );
  tx.mergeCoins(tx.gas, back);
  return { tx, result, curve };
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
    const pool = await getPool(sui, id);
    const pair = pool && [pool.a, pool.b];
    if (!pool || coin === SUI || !pair!.includes(SUI) || !pair!.includes(coin)) {
      return refuse("Only Cetus pools of this coin against SUI can be simulated");
    }
    const { ids, sold } = await pickCoins(sui, coin, sellers, sellTokens);
    if (!ids.length) return refuse("The sellers hold no coins that can be sold in a simulation");
    const { tx, result, curve } = queue(pool, coin, buyMist, ids, sold);
    const simulation = await sui.simulate(tx, { sender: SENDER, checksEnabled: false });
    if (!simulation.ok) return refuse(`The network rejects the simulation: ${simulation.error}`);
    const u64 = (command: number) => bcs.u64().parse(simulation.returnValues[command]![0]!);
    return {
      ok: true,
      pool: id,
      soldTokens: sold.toString(),
      leftSui: u64(result),
      curveSui: queueOnCurve(sold, curve.map((command) => BigInt(u64(command)))).toString(),
      checkpoint: simulation.checkpoint,
    };
  } catch {
    return refuse("Could not run the simulation: the data source failed");
  }
}
