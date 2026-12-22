import type { Candle, Pool } from '../../src/contracts/market.ts';
import type { EntryTimingFn } from '../../src/contracts/liquidity.ts';
import { USDC } from '../../src/contracts/network.ts';
import type { Diagnosis } from '../../src/contracts/wallet.ts';
import { CHEAP_POOL_LIQUIDITY_PCT, HOUR_MS, THIN_ICE_PCT, TILT_LOSS_PCT, TILT_LOSS_USD, TILT_WINDOW_MIN } from '../thresholds.ts';
import type { Trade } from './history.ts';

const found = (trade: Trade, kind: Diagnosis['kind'], costUsd: number): Diagnosis =>
  ({ kind, digest: trade.digest, at: trade.at, symbol: trade.token.symbol, costUsd, estimate: false });

export const movedThePrice = ({ side, price }: Trade): boolean =>
  side === 'buy' && price !== null && (price.after - price.before) * 100 >= THIN_ICE_PCT * price.before;

export function thinIce(trade: Trade, amountUsd: number): Diagnosis | null {
  if (!movedThePrice(trade)) return null;
  return found(trade, 'thin_ice', amountUsd * (1 - Math.sqrt(trade.price!.before / trade.price!.after)));
}

export interface Entry {
  amountUsd: number;
  priceUsd: number;          // average execution price
  priceBeforeUsd: number;    // before the trade; for other DEXes the execution price
  candles: Candle[];
}

export function fomo(trade: Trade, e: Entry, entryTiming: EntryTimingFn, now: number): Diagnosis | null {
  const at = Date.parse(trade.at);
  const end = at + 24 * HOUR_MS;
  if (trade.side !== 'buy' || end > now) return null;
  if (entryTiming(e.candles, trade.at, e.priceBeforeUsd).check.status !== 'warn') return null;
  const later = lastClosed(e.candles, end);
  // An hour that closed before the trade says nothing about what came after it.
  if (!later || Date.parse(later.at) + HOUR_MS <= at) return null;
  return found(trade, 'fomo', e.amountUsd * Math.max(0, 1 - later.close / e.priceUsd));
}

const pairKey = (pair: string) => pair.split(' / ').sort().join(' / ');

function rivals(pools: Pool[], used: string): { own: Pool | undefined; big: Pool[] } {
  const own = pools.find((p) => p.address === used);
  if (!own) return { own, big: [] };
  const pair = pools.filter((p) => pairKey(p.pair) === pairKey(own.pair));
  const total = pair.reduce((sum, p) => sum + p.tvlUsd, 0);
  return { own, big: pair.filter((p) => p.tvlUsd * 100 >= CHEAP_POOL_LIQUIDITY_PCT * total) };
}

/** In percentage points. 0: no overpayment, or nothing to compare with (see feeUnknown). */
export function feeGap(pools: Pool[], used: string): number {
  const { own, big } = rivals(pools, used);
  if (own?.feePct == null) return 0;
  return own.feePct - Math.min(own.feePct, ...big.flatMap((p) => (p.feePct === null ? [] : [p.feePct])));
}

/** A zero feeGap then doesn't mean "no overpayment". */
export function feeUnknown(pools: Pool[], used: string): boolean {
  const { own, big } = rivals(pools, used);
  return own?.feePct == null || big.some((p) => p.feePct === null);
}

export const overpaidPool = (trade: Trade, gapPct: number, amountUsd: number): Diagnosis =>
  ({ ...found(trade, 'overpaid_pool', (amountUsd * gapPct) / 100), estimate: true });

export function lastClosed(candles: Candle[], time: number): Candle | undefined {
  return candles
    .filter((c) => Date.parse(c.at) + HOUR_MS <= time)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .at(-1);
}

export const units = (leg: Trade['quote']): number => Number(leg.amount) / 10 ** leg.decimals;

const inTiltWindow = (close: string, buy: string) => Date.parse(buy) - Date.parse(close) <= TILT_WINDOW_MIN * (HOUR_MS / 60);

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
 * More was sold than this history shows bought, so whether the close was at a
 * loss is unknown. trades are oldest first.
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
 * The cost is the purchase's share of the losses of later sales, at the average entry price. trades are
 * oldest first; usd null: the trade can't be valued, and the coin's entry price is unknown from then on.
 */
export function tilt(trades: { trade: Trade; usd: number | null }[]): Diagnosis[] {
  // bigint in 1e-18 of a minimal unit: floats left a purchase "not fully sold", and coins with 0
  // decimals rounded a lot's share down to zero.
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
    // Anything sold beyond what this history shows bought has no known entry price.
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

/** A trade with several diagnoses counts once, at the most expensive. */
export function mistakesUsd(diagnoses: Diagnosis[]): number {
  const worst = new Map<string, number>();
  for (const { digest, costUsd } of diagnoses) worst.set(digest, Math.max(costUsd ?? 0, worst.get(digest) ?? 0));
  return [...worst.values()].reduce((sum, cost) => sum + cost, 0);
}
