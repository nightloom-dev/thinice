// Продаваемость: купить и сразу продать одной симуляцией (SPEC §5.2).
import { Transaction } from "@mysten/sui/transactions";
import { normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";
import type { Check, Status } from "../../src/contracts/common.ts";
import type { Quoter } from "../../src/contracts/market.ts";
import type { SuiReader } from "../../src/contracts/sui.ts";
import { findSuiPool, SUI, swapBalance, type CetusPool } from "./cetus.ts";

// Размер пробы, а не порог из ТЗ: 1 SUI не двигает цену и не упирается в пыль.
const PROBE_MIST = 1_000_000_000n;
/** Отправитель без баланса: SUI на покупку берётся из GasCoin (SPEC §1.2). */
const SENDER = normalizeSuiAddress("0x7417");

function roundTrip(pool: CetusPool): Transaction {
  const tx = new Transaction();
  const [coin] = tx.splitCoins(tx.gas, [PROBE_MIST]);
  const paid = tx.moveCall({ target: "0x2::coin::into_balance", typeArguments: [SUI], arguments: [coin!] });
  const token = pool.a === SUI ? pool.b : pool.a;
  const back = swapBalance(tx, pool, token, swapBalance(tx, pool, SUI, paid));
  tx.mergeCoins(tx.gas, [tx.moveCall({ target: "0x2::coin::from_balance", typeArguments: [SUI], arguments: [back] })]);
  return tx;
}

const check = (status: Status, detail: string, source: string): Check =>
  ({ id: "sellable", status, title: "Sellability", detail, source });

export async function checkSellable(sui: SuiReader, q: Quoter, coinType: string): Promise<Check> {
  let source = "Cetus Aggregator";
  try {
    const coin = normalizeStructTag(coinType);
    const buy = await q.quote(SUI, coin, PROBE_MIST);
    const sell = buy && (await q.quote(coin, SUI, buy.amountOut));
    if (!sell) return check("danger", "No market to sell this coin", source);

    source = "Sui GraphQL";
    const pool = await findSuiPool(sui, coin);
    // A-29: не собрали симуляцию по нашей вине — это не «продать нельзя».
    if (!pool) return check("unknown", "Could not simulate a sale: the coin has no Cetus pool against SUI", source);
    const result = await sui.simulate(roundTrip(pool), { sender: SENDER, checksEnabled: false });
    return result.ok
      ? check("ok", `A buy and an immediate sale pass in simulation at checkpoint ${result.checkpoint}`, source)
      : check("danger", `The network rejects a buy and an immediate sale: ${result.error}`, source);
  } catch {
    return check("unknown", "Could not check sellability: the data source failed", source);
  }
}
