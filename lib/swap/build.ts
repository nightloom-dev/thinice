// Защищённый своп: guard вокруг маршрута Cetus и симуляция до подписи (SPEC §7.2, ADR-0008, INV-19).
import type { AggregatorClient, RouterDataV3 } from '@cetusprotocol/aggregator-sdk';
import { Transaction } from '@mysten/sui/transactions';
import { normalizeStructTag } from '@mysten/sui/utils';
import type { Quoter } from '../../src/contracts/market.ts';
import type { SuiReader } from '../../src/contracts/sui.ts';
import type { SwapInput, SwapResult } from '../../src/contracts/swap.ts';
import { MAX_POOL_FEE_PCT, QUOTE_STALE_MS, SLIPPAGE_PCT, SWAP_DEADLINE_MS } from '../thresholds.ts';
import { appendSwap, routePools } from './route.ts';

// Монета оплаты (A-28).
const USDC = '0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC';
// originalId пакета Cetus CLMM (из типа пула); `pool::fee_rate` отдаёт миллионные доли. Вызывать надо ту версию,
// с которой слинкован адаптер агрегатора, иначе сеть отвергает транзакцию: «unable to determine linkage».
const CETUS_CLMM = '0x1eabed72c53feb3805120a081dc15963c204dc8d091542592abaf7a35689b2fb';
const LINKAGE = 'query ($address: SuiAddress!) { package(address: $address) { linkage { originalId upgradedId } } }';
const CLOCK = '0x6';
// Коды отказа guard, которые должен увидеть пользователь (contracts/guard.md).
const GUARD_ABORTS: Record<string, string> = {
  1: 'Комиссия пула выше потолка',
  3: 'Получено меньше минимума: цена ушла дальше проскальзывания',
  4: 'Срок сделки истёк',
};

interface Linkage {
  package: { linkage: { originalId: string; upgradedId: string }[] } | null;
}

export interface SwapDeps {
  sui: SuiReader;
  quoter: Quoter;
  aggregator: AggregatorClient; // нужен routerSwap
  guardPackageId: string;
}

const refuse = (reason: string): SwapResult => ({ ok: false, reason });
const isStale = (at: string) => Date.now() - Date.parse(at) > QUOTE_STALE_MS;

export async function buildSwap(
  { sui, quoter, aggregator, guardPackageId }: SwapDeps,
  { sender, coinType, amountUsd, slippagePct = SLIPPAGE_PCT, maxPoolFeePct = MAX_POOL_FEE_PCT }: SwapInput,
): Promise<SwapResult> {
  const amountIn = BigInt(Math.round(amountUsd * 1e6)); // у USDC 6 знаков
  if (amountIn <= 0n) return refuse('Сумма должна быть больше нуля');
  if (normalizeStructTag(coinType) === normalizeStructTag(USDC)) return refuse('USDC нельзя купить за USDC');

  const quoteRoute = () => quoter.quote(USDC, coinType, amountIn);
  let quote = await quoteRoute();
  if (quote && isStale(quote.at)) quote = await quoteRoute();
  if (!quote) return refuse('Маршрута нет');
  if (isStale(quote.at)) return refuse('Котировка устарела, повторите');

  const router = quote.router as RouterDataV3;
  const route = routePools(router);
  // Функция и единицы комиссии сверены только у Cetus (A-4): без check_fee пул в защищённый маршрут не берём.
  const unchecked = [...new Set(route.map((p) => p.dex).filter((dex) => dex !== 'CETUS'))];
  if (unchecked.length) return refuse(`Защита пока не умеет проверять комиссию DEX: ${unchecked.join(', ')}`);

  const minOut = (quote.amountOut * BigInt(Math.round((100 - slippagePct) * 10_000))) / 1_000_000n;
  if (minOut <= 0n) return refuse('Минимум на выходе равен нулю');

  // Все пути Cetus идут через один адаптер: publishedAt у них общий.
  const { package: adapter } = await sui.query<Linkage>(LINKAGE, { address: router.paths[0]!.publishedAt });
  const clmm = adapter?.linkage.find((l) => l.originalId === CETUS_CLMM)?.upgradedId;
  if (!clmm) return refuse('Не нашли версию пакета Cetus для проверки комиссии');

  const tx = new Transaction();
  tx.setSender(sender);
  const guard = (fn: string) => `${guardPackageId}::guard::${fn}`;
  const ticket = tx.moveCall({
    target: guard('open'),
    typeArguments: [coinType],
    arguments: [
      tx.pure.u64(minOut),
      tx.pure.u64(Math.round(maxPoolFeePct * 10_000)),
      tx.pure.u64(route.length),
      tx.pure.u64(Date.now() + SWAP_DEADLINE_MS),
    ],
  });
  for (const path of router.paths) {
    const feePpm = tx.moveCall({
      target: `${clmm}::pool::fee_rate`,
      // Pool<A, B>: direction — своп из A в B.
      typeArguments: path.direction ? [path.from, path.target] : [path.target, path.from],
      arguments: [tx.object(path.id)],
    });
    tx.moveCall({ target: guard('check_fee'), typeArguments: [coinType], arguments: [ticket, feePpm] });
  }
  const out = await appendSwap(tx, aggregator, { router, slippagePct });
  const guarded = tx.moveCall({
    target: guard('close'),
    typeArguments: [coinType],
    arguments: [ticket, out, tx.object(CLOCK)],
  });
  tx.transferObjects([guarded], sender);

  const simulation = await sui.simulate(tx, { sender, checksEnabled: true });
  if (!simulation.ok) {
    const error = simulation.error ?? 'Симуляция не прошла';
    // routerSwap с тем же проскальзыванием падает раньше guard::close: для пользователя это тот же отказ, код 3.
    const code = error.includes('err_amount_out_slippage_check_failed')
      ? '3'
      : /::guard::(?:check_fee|close)'.*abort code: (\d+)/.exec(error)?.[1];
    return refuse((code && GUARD_ABORTS[code]) || error);
  }

  return {
    ok: true,
    // coinWithBalance оставляем кошельку: монеты USDC он соберёт в момент подписи.
    tx: await tx.toJSON({ supportedIntents: ['CoinWithBalance'] }),
    minOut: minOut.toString(),
    expectedOut: quote.amountOut.toString(),
    route,
    quotedAt: quote.at,
  };
}
