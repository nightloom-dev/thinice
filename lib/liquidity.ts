// Пулы и момент входа. SPEC §5.5, §5.6; contracts/liquidity.md.
import type { Check, Status } from '../src/contracts/common.ts';
import type { EntryTiming, LiquidityReport } from '../src/contracts/liquidity.ts';
import type { Candle, MarketData, Pool } from '../src/contracts/market.ts';
import { PEAK_GROWTH_4H_PCT, PEAK_TOP_RANGE_PCT, POOL_FEE_WARN_PCT } from './thresholds.ts';

const SOURCE = 'GeckoTerminal';
// Единицы и окна из названий полей контракта (24h, 7d, 4h), не пороги INV-12.
const hourMs = 3_600_000;
const weekHours = 7 * 24;

const entryCheck = (status: Status, detail: string): Check =>
  ({ id: 'entry', status, title: 'Entry timing', detail, source: SOURCE });
const feeCheck = (status: Status, detail: string): Check =>
  ({ id: 'pool_fee', status, title: 'Pool fee', detail, source: SOURCE });
const unknownEntry = (detail: string): EntryTiming =>
  ({ check: entryCheck('unknown', detail), range24hPct: null, range7dPct: null, change4hPct: null });

/** Положение цены в диапазоне свечей: 100 — у максимума. null — цена не двигалась. */
function rangePct(candles: Candle[], price: number): number | null {
  const low = Math.min(...candles.map((c) => c.low));
  const high = Math.max(...candles.map((c) => c.high));
  return high > low ? ((price - low) / (high - low)) * 100 : null;
}

/**
 * Момент входа на `at` по часовым свечам (`Candle.at` — начало часа), порядок любой.
 * ponytail: цена на `at` — close свечи этого часа, для прошлого `at` это до часа вперёд; точнее — минутные свечи.
 */
export function entryTiming(candles: Candle[], at: string): EntryTiming {
  const now = Date.parse(at);
  const past = candles
    .map((c) => ({ ...c, time: Date.parse(c.at) }))
    .filter((c) => c.time <= now)
    .sort((a, b) => a.time - b.time);
  // Часы без сделок GeckoTerminal пропускает, поэтому возраст считаем по первой свече, а не по их числу.
  const first = past[0];
  if (!first || first.time > now - 23 * hourMs) return unknownEntry('Less than 24 hours of price history');
  const last = past[past.length - 1]!;
  const day = past.filter((c) => c.time > now - 24 * hourMs);
  if (day.length === 0) return unknownEntry('No trades in the last 24 hours');

  // Пустые часы цену не меняют: берём последнюю свечу не позже чем за 4 часа до текущей.
  const before = past.findLast((c) => c.time <= now - (now % hourMs) - 4 * hourMs)!;
  const change4hPct = ((last.close - before.close) * 100) / before.close;
  const range24hPct = rangePct(day, last.close);
  const peak =
    range24hPct !== null && range24hPct >= 100 - PEAK_TOP_RANGE_PCT && change4hPct >= PEAK_GROWTH_4H_PCT;
  const position = range24hPct === null ? 'Price flat over 24h' : `Price at ${range24hPct.toFixed(0)}% of the 24h range`;

  return {
    check: entryCheck(peak ? 'warn' : 'ok', `${position}, ${change4hPct.toFixed(1)}% in 4h`),
    range24hPct,
    range7dPct: rangePct(past.filter((c) => c.time > now - weekHours * hourMs), last.close),
    change4hPct,
  };
}

/** Комиссию проверяем у главного пула: мелкий дорогой пул рядом на вход не влияет. */
function poolFee(main: Pool | undefined): Check {
  if (!main) return feeCheck('unknown', 'No pools found');
  if (main.feePct === null) return feeCheck('unknown', `Fee of the main pool (${main.dex}) is not reported`);
  return feeCheck(main.feePct >= POOL_FEE_WARN_PCT ? 'warn' : 'ok', `Main pool (${main.dex}) fee is ${main.feePct}%`);
}

export async function readLiquidity(market: MarketData, coinType: string): Promise<LiquidityReport> {
  const at = new Date().toISOString();
  const stamp = { source: SOURCE, at };
  // Сбой источника — unknown, а не исключение наружу (contracts/common.md).
  const pools = await market.pools(coinType).catch(() => null);
  if (!pools) {
    const reason = `${SOURCE} is unavailable`;
    return {
      pools: [], mainPool: null, firstPool: null, tvlUsd: 0,
      feeCheck: feeCheck('unknown', reason), entry: unknownEntry(reason), stamp,
    };
  }

  const main = [...pools].sort((a, b) => b.tvlUsd - a.tvlUsd)[0];
  const first = [...pools].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))[0];
  const entry = !main
    ? unknownEntry('No pools found')
    : await market.candles(main.address, { limit: weekHours }).then(
        (candles) => entryTiming(candles, at),
        () => unknownEntry(`${SOURCE} candles are unavailable`),
      );

  return {
    pools,
    mainPool: main?.address ?? null,
    firstPool: first?.address ?? null,
    tvlUsd: pools.reduce((sum, p) => sum + p.tvlUsd, 0),
    feeCheck: poolFee(main),
    entry,
    stamp,
  };
}
