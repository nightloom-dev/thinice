import type { AggregatorClient, RouterDataV3 } from "@cetusprotocol/aggregator-sdk";
import { Transaction } from "@mysten/sui/transactions";
import { MIST_PER_SUI, normalizeStructTag, SUI_TYPE_ARG } from "@mysten/sui/utils";
import type { Check, Status } from "../../src/contracts/common.ts";
import type { Quote, Quoter } from "../../src/contracts/market.ts";
import type { SuiReader } from "../../src/contracts/sui.ts";
import { SENDER } from "./dex.ts";

async function roundTrip(aggregator: AggregatorClient, buy: Quote, sell: Quote): Promise<Transaction> {
  const txb = new Transaction();
  // This checks whether a sale is allowed, not the price (the SDK rejects slippage 1).
  const swap = (quote: Quote, inputCoin: Parameters<AggregatorClient["routerSwap"]>[0]["inputCoin"]) =>
    aggregator.routerSwap({ router: quote.router as RouterDataV3, inputCoin, slippage: 0.99, txb });
  const [paid] = txb.splitCoins(txb.gas, [buy.amountIn]);
  txb.mergeCoins(txb.gas, [await swap(sell, await swap(buy, paid!))]);
  return txb;
}

const check = (status: Status, detail: string, source: string): Check =>
  ({ id: "sellable", status, title: "Sellability", detail, source });

export async function checkSellable(sui: SuiReader, q: Quoter, coinType: string, aggregator: AggregatorClient): Promise<Check> {
  let source = "Cetus Aggregator";
  const probe = async (coin: string): Promise<Check> => {
    source = "Cetus Aggregator";
    // 1 SUI: too small to move the price, too large to be dust.
    const buy = await q.quote(SUI_TYPE_ARG, coin, MIST_PER_SUI);
    const sell = buy && (await q.quote(coin, SUI_TYPE_ARG, buy.amountOut));
    if (!sell) return check("danger", "No market to sell this coin", source);

    const tx = await roundTrip(aggregator, buy, sell);
    source = "Sui GraphQL";
    const result = await sui.simulate(tx, { sender: SENDER, checksEnabled: false });
    return result.ok
      ? check("ok", `A buy and an immediate sale pass in simulation at checkpoint ${result.checkpoint}`, source)
      : check("danger", `The network rejects a buy and an immediate sale: ${result.error}`, source);
  };
  try {
    const coin = normalizeStructTag(coinType);
    if (coin === normalizeStructTag(SUI_TYPE_ARG)) return check("ok", "SUI is the quote currency: there is no sale to check", "Sellability check");
    const first = await probe(coin);
    if (first.status === "ok") return first;
    // A one-off failure (a stale pool price, an empty aggregator response) is no verdict: danger takes two in a row.
    console.error(`checkSellable ${coin}: first probe failed, probing again: ${first.detail}`);
    return await probe(coin);
  } catch {
    // A failed probe doesn't mean "can't be sold".
    return check("unknown", "Could not check sellability: the probe was not built or a data source did not answer", source);
  }
}
