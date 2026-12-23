// Чистые диагнозы прошлых сделок. SPEC §11.2; contracts/wallet.md.
import type { Candle, Pool } from '../../src/contracts/market.ts';
import type { EntryTimingFn } from '../../src/contracts/liquidity.ts';
import { USDC } from '../../src/contracts/network.ts';
import type { Diagnosis } from '../../src/contracts/wallet.ts';
import { CHEAP_POOL_LIQUIDITY_PCT, HOUR_MS, THIN_ICE_PCT, TILT_LOSS_PCT, TILT_LOSS_USD, TILT_WINDOW_MIN } from '../thresholds.ts';
import type { Trade } from './history.ts';

const found = (trade: Trade, kind: Diagnosis['kind'], costUsd: number): Diagnosis =>
  ({ kind, digest: trade.digest, at: trade.at, symbol: trade.token.symbol, costUsd, estimate: false });

/** Покупка сдвинула цену пула на порог и больше. Сдвиг — отношение, доллары для него не нужны. */
export const movedThePrice = ({ side, price }: Trade): boolean =>
  side === 'buy' && price !== null && (price.after - price.before) * 100 >= THIN_ICE_PCT * price.before;

/** amountUsd — сколько потрачено на покупку (A). */
export function thinIce(trade: Trade, amountUsd: number): Diagnosis | null {
  if (!movedThePrice(trade)) return null;
  return found(trade, 'thin_ice', amountUsd * (1 - Math.sqrt(trade.price!.before / trade.price!.after)));
}

export interface Entry {
  amountUsd: number;
  priceUsd: number;          // P(вход): средняя цена исполнения
  priceBeforeUsd: number;    // цена до сделки (ADR-0013); не Cetus — цена исполнения
  candles: Candle[];         // часовые, монеты сделки, в USD
}

/** Покупка на пике, цена ошибки — падение за следующие 24 часа. Нет свечей — нет диагноза. */
export function fomo(trade: Trade, e: Entry, entryTiming: EntryTimingFn, now: number): Diagnosis | null {
  const at = Date.parse(trade.at);
  const end = at + 24 * HOUR_MS;
  if (trade.side !== 'buy' || end > now) return null;
  if (entryTiming(e.candles, trade.at, e.priceBeforeUsd).check.status !== 'warn') return null;
  const later = lastClosed(e.candles, end);
  // Час, закрывшийся ещё до сделки, ничего не говорит о том, что было после неё.
  if (!later || Date.parse(later.at) + HOUR_MS <= at) return null;
  return found(trade, 'fomo', e.amountUsd * Math.max(0, 1 - later.close / e.priceUsd));
}

/** Пара без учёта порядка: у другого пула наша монета может стоять второй. */
const pairKey = (pair: string) => pair.split(' / ').sort().join(' / ');

/** Пул `used` и пулы его пары с заметной долей ликвидности; own — undefined, если источник пула не знает. */
function rivals(pools: Pool[], used: string): { own: Pool | undefined; big: Pool[] } {
  const own = pools.find((p) => p.address === used);
  if (!own) return { own, big: [] };
  const pair = pools.filter((p) => pairKey(p.pair) === pairKey(own.pair));
  const total = pair.reduce((sum, p) => sum + p.tvlUsd, 0);
  return { own, big: pair.filter((p) => p.tvlUsd * 100 >= CHEAP_POOL_LIQUIDITY_PCT * total) };
}

/**
 * На сколько процентных пунктов комиссия пула `used` выше самого дешёвого пула пары с заметной долей ликвидности.
 * 0 — не выше или сравнить не с чем (см. feeUnknown).
 * ponytail: пара — по символам из имени пула (типов монет в Pool нет); тёзка с такой долей сойдёт за ту же пару.
 */
export function feeGap(pools: Pool[], used: string): number {
  const { own, big } = rivals(pools, used);
  if (own?.feePct == null) return 0;
  return own.feePct - Math.min(own.feePct, ...big.flatMap((p) => (p.feePct === null ? [] : [p.feePct])));
}

/** Комиссия своего или заметного пула пары неизвестна: нулевой feeGap тогда не значит «не переплатили». */
export function feeUnknown(pools: Pool[], used: string): boolean {
  const { own, big } = rivals(pools, used);
  return own?.feePct == null || big.some((p) => p.feePct === null);
}

/** Оценка: комиссии и ликвидность пулов — сегодняшние, а не на момент сделки. */
export const overpaidPool = (trade: Trade, gapPct: number, amountUsd: number): Diagnosis =>
  ({ ...found(trade, 'overpaid_pool', (amountUsd * gapPct) / 100), estimate: true });

/** Последний час, закрывшийся к моменту `time`. */
export function lastClosed(candles: Candle[], time: number): Candle | undefined {
  return candles
    .filter((c) => Date.parse(c.at) + HOUR_MS <= time)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .at(-1);
}

export const units = (leg: Trade['quote']): number => Number(leg.amount) / 10 ** leg.decimals;

const inTiltWindow = (close: string, buy: string) => Date.parse(buy) - Date.parse(close) <= TILT_WINDOW_MIN * (HOUR_MS / 60);

/**
 * Монеты, чья история нужна для тильта: куплены или проданы рядом с парой «продажа, затем покупка в окне».
 * Остальным сделкам цена в долларах не нужна. trades — старые впереди. USDC — не позиция: уход в стейбл не сделка.
 */
export function tiltTokens(trades: Trade[]): Set<string> {
  const coins = new Set<string>();
  const sells: Trade[] = [];
  for (const trade of trades) {
    if (trade.token.coinType === USDC.type) continue;
    if (trade.side === 'sell') sells.push(trade);
    else for (const sell of sells.filter((s) => inTiltWindow(s.at, trade.at))) {
      coins.add(sell.token.coinType).add(trade.token.coinType);
    }
  }
  return coins;
}

/**
 * Перед покупкой `buy` в окне тильта продали больше, чем куплено за эту историю: цены входа (или её части) нет,
 * и было ли закрытие убыточным, неизвестно. trades — старые впереди.
 */
export function closedBlind(trades: Trade[], buy: Trade): boolean {
  if (buy.side !== 'buy' || buy.token.coinType === USDC.type) return false;
  const held = new Map<string, bigint>();
  for (const { side, token, at } of trades.slice(0, trades.indexOf(buy))) {
    if (token.coinType === USDC.type) continue;
    const have = held.get(token.coinType) ?? 0n;
    if (side === 'sell' && token.amount > have && inTiltWindow(at, buy.at)) return true;
    const left = side === 'buy' ? have + token.amount : have - token.amount;
    held.set(token.coinType, left > 0n ? left : 0n);
  }
  return false;
}

/**
 * Покупка вскоре после убыточного закрытия, не меньше закрытой позиции (по цене входа).
 * Цена ошибки — реализованный убыток этой покупки: её доля в убытках следующих продаж по средней цене входа.
 * trades — старые впереди, usd — сколько потрачено или получено; null — оценить нечем: цена входа монеты неизвестна
 * до конца истории, а у ещё не распроданных покупок неизвестен и убыток — диагноза по ним нет.
 * ponytail: монета, отданная в обмен на другую монету (без SUI и USDC), продажей не считается.
 */
export function tilt(trades: { trade: Trade; usd: number | null }[]): Diagnosis[] {
  // Количества — bigint в долях минимальной единицы (1e-18): float оставлял покупку «нераспроданной», а целые
  // единицы при 0 decimals округляли долю лота до нуля.
  interface Lot { trade: Trade; qty: bigint; pnl: number }
  const positions = new Map<string, { qty: bigint; cost: number; lots: Lot[] }>();
  const lots = new Set<Lot>();
  const unknown = new Set<string>();
  let loss: { at: string; size: number } | null = null;
  for (const { trade, usd } of trades) {
    const coin = trade.token.coinType;
    if (coin === USDC.type) continue;
    if (usd === null) {
      unknown.add(coin);
      for (const lot of positions.get(coin)?.lots ?? []) if (lot.qty > 0n) lots.delete(lot);
    }
    if (usd === null || unknown.has(coin)) continue;
    const position = positions.get(coin) ?? { qty: 0n, cost: 0, lots: [] };
    positions.set(coin, position);
    const qty = trade.token.amount * 10n ** 18n;
    if (trade.side === 'buy') {
      if (loss && inTiltWindow(loss.at, trade.at) && usd >= loss.size) {
        const lot = { trade, qty, pnl: 0 };
        lots.add(lot);
        position.lots.push(lot);
      }
      position.qty += qty;
      position.cost += usd;
      continue;
    }
    // Проданное сверх купленного за эту историю в счёт не идёт: цена входа неизвестна.
    const sold = qty < position.qty ? qty : position.qty;
    if (sold === 0n) continue;
    const share = Number(sold) / Number(position.qty);
    const cost = position.cost * share;
    const pnl = usd * (Number(sold) / Number(qty)) - cost;
    for (const lot of position.lots) {
      const part = (lot.qty * sold) / position.qty;
      lot.pnl += pnl * (Number(part) / Number(sold));
      lot.qty -= part;
    }
    position.qty -= sold;
    position.cost -= cost;
    if (-pnl >= TILT_LOSS_USD && -pnl * 100 >= TILT_LOSS_PCT * cost) loss = { at: trade.at, size: cost };
  }
  return [...lots].map(({ trade, pnl }) => found(trade, 'tilt', Math.max(0, -pnl)));
}

/** Итог ошибок: у сделки с несколькими диагнозами — самый дорогой, а не сумма. */
export function mistakesUsd(diagnoses: Diagnosis[]): number {
  const worst = new Map<string, number>();
  for (const { digest, costUsd } of diagnoses) worst.set(digest, Math.max(costUsd ?? 0, worst.get(digest) ?? 0));
  return [...worst.values()].reduce((sum, cost) => sum + cost, 0);
}
