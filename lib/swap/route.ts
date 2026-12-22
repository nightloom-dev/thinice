// Своп по маршруту Cetus V3 внутри чужой транзакции (SPEC §7.2, ADR-0005, AC-17).
import { type AggregatorClient, processFlattenRoutes, type RouterDataV3 } from '@cetusprotocol/aggregator-sdk';
import { coinWithBalance, Transaction, type TransactionObjectArgument } from '@mysten/sui/transactions';
import { normalizeStructTag, SUI_TYPE_ARG } from '@mysten/sui/utils';
import { SLIPPAGE_PCT } from '../thresholds.ts';

export interface RouteInput {
  router: RouterDataV3;       // ответ findRouters, byAmountIn
  sender: string;
  slippagePct?: number;
}

/** Пулы маршрута с комиссиями — по одному guard::check_fee на каждый. */
export function routePools(router: RouterDataV3) {
  return router.paths.map((p) => ({ dex: p.provider, pool: p.id, feePct: Number(p.feeRate) * 100 }));
}

/** Дописывает в txb вход и routerSwap; выходную монету забирает вызывающий (guard::close, перевод). */
export async function appendSwap(
  txb: Transaction,
  aggregator: AggregatorClient,
  { router, slippagePct = SLIPPAGE_PCT }: Omit<RouteInput, 'sender'>,
): Promise<TransactionObjectArgument> {
  const coinType = processFlattenRoutes(router).fromCoinType;
  const amount = BigInt(router.amountIn.toString());
  // SUI отрезаем от газовой монеты; остальное (USDC, A-28) SDK соберёт из монет отправителя при build.
  const inputCoin = normalizeStructTag(coinType) === normalizeStructTag(SUI_TYPE_ARG)
    ? txb.splitCoins(txb.gas, [amount])[0]!
    : txb.add(coinWithBalance({ type: coinType, balance: amount }));
  return aggregator.routerSwap({ router, inputCoin, slippage: slippagePct / 100, txb });
}

/** Транзакция «своп и перевод себе» без guard. */
export async function buildRouteTx(aggregator: AggregatorClient, { sender, ...input }: RouteInput): Promise<Transaction> {
  const txb = new Transaction();
  txb.setSender(sender);
  txb.transferObjects([await appendSwap(txb, aggregator, input)], sender);
  return txb;
}
