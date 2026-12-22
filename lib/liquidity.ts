// Пулы и момент входа. SPEC §5.5, §5.6; contracts/liquidity.md.
import type { Check, Status } from '../src/contracts/common.ts';
import type { EntryTiming, LiquidityReport } from '../src/contracts/liquidity.ts';
import type { Candle, MarketData, Pool } from '../src/contracts/market.ts';
import type { SuiReader } from '../src/contracts/sui.ts';
import { ADDRESS_BATCH, HOUR_MS, PEAK_GROWTH_4H_PCT, PEAK_TOP_RANGE_PCT, POOL_FEE_WARN_PCT, WEEK_HOURS } from './thresholds.ts';

const SOURCE = 'GeckoTerminal';

const entryCheck = (status: Status, detail: string): Check =>
  ({ id: 'entry', status, title: 'Entry timing', detail, source: SOURCE });
const feeCheck = (status: Status, detail: string): Check =>
  ({ id: 'pool_fee', status, title: 'Pool fee', detail, source: SOURCE });
const unknownEntry = (detail: string): EntryTiming =>
  ({ check: entryCheck('unknown', detail), range24hPct: null, range7dPct: null, change4hPct: null });

/** Положение цены в диапазоне свечей: 100 — у максимума. null — цена не двигалась. */
function rangePct(candles: Candle[], price: number): number | null {
  const low = Math.min(price, ...candles.map((c) => c.low));
  const high = Math.max(price, ...candles.map((c) => c.high));
  return high > low ? ((price - low) / (high - low)) * 100 : null;
}

/**
 * Момент входа на `at` по часовым свечам (`Candle.at` — начало часа), порядок любой.
 * С `priceUsd` (цена прямо перед сделкой) читаем только часы, закрытые к `at`: остаток часа — будущее (ADR-0013).
 * Без него `at` — это «сейчас», и цена — close последней свечи.
 */
export function entryTiming(candles: Candle[], at: string, priceUsd?: number): EntryTiming {
  const now = Date.parse(at);
  const past = candles
    .map((c) => ({ ...c, time: Date.parse(c.at) }))
    .filter((c) => (priceUsd === undefined ? c.time <= now : c.time + HOUR_MS <= now))
    .sort((a, b) => a.time - b.time);
  // Часы без сделок GeckoTerminal пропускает, поэтому возраст считаем по первой свече, а не по их числу.
  const first = past[0];
  if (!first || first.time > now - 23 * HOUR_MS) return unknownEntry('Less than 24 hours of price history');
  const price = priceUsd ?? past[past.length - 1]!.close;
  const day = past.filter((c) => c.time > now - 24 * HOUR_MS);
  if (day.length === 0) return unknownEntry('No trades in the last 24 hours');

  // Пустые часы цену не меняют: берём последнюю свечу не позже чем за 4 часа до текущей.
  const before = past.findLast((c) => c.time <= now - (now % HOUR_MS) - 4 * HOUR_MS)!;
  const change4hPct = ((price - before.close) * 100) / before.close;
  const range24hPct = rangePct(day, price);
  const peak =
    range24hPct !== null && range24hPct >= 100 - PEAK_TOP_RANGE_PCT && change4hPct >= PEAK_GROWTH_4H_PCT;
  const position = range24hPct === null ? 'Price flat over 24h' : `Price at ${range24hPct.toFixed(0)}% of the 24h range`;

  return {
    check: entryCheck(peak ? 'warn' : 'ok', `${position}, ${change4hPct.toFixed(1)}% in 4h`),
    range24hPct,
    range7dPct: rangePct(past.filter((c) => c.time > now - WEEK_HOURS * HOUR_MS), price),
    change4hPct,
  };
}

/** Комиссию проверяем у главного пула: мелкий дорогой пул рядом на вход не влияет. */
function poolFee(main: Pool | undefined): Check {
  if (!main) return feeCheck('unknown', 'No pools found');
  if (main.feePct === null) return feeCheck('unknown', `Fee of the main pool (${main.dex}) is not reported`);
  return feeCheck(main.feePct >= POOL_FEE_WARN_PCT ? 'warn' : 'ok', `Main pool (${main.dex}) fee is ${main.feePct}%`);
}

/** Даты создания из сети: первая транзакция, затронувшая пул. Дат старых пулов GeckoTerminal не знает (ADR-0020). */
async function creationDates(sui: Pick<SuiReader, 'batch'>, pools: Pool[]): Promise<(string | null | undefined)[]> {
  const found = await sui.batch<Pool, { nodes: { effects: { timestamp: string | null } | null }[] }>(
    pools,
    (p) => `transactions(first:1,filter:{affectedObject:${JSON.stringify(p.address)}}){nodes{effects{timestamp}}}`,
    ADDRESS_BATCH,
  ).catch(() => []);
  return found.map((t) => t?.nodes[0]?.effects?.timestamp);
}

/** С `sui` даты пулов берутся из сети, без него — только из источника. */
export async function readLiquidity(
  market: MarketData, coinType: string, sui?: Pick<SuiReader, 'batch'>,
): Promise<LiquidityReport> {
  const at = new Date().toISOString();
  const stamp = { source: SOURCE, at };
  // Сбой источника — unknown, а не исключение наружу (contracts/common.md).
  const found = await market.pools(coinType).catch(() => null);
  if (!found) {
    const reason = `${SOURCE} is unavailable`;
    return {
      pools: [], mainPool: null, firstPool: null, tvlUsd: 0,
      feeCheck: feeCheck('unknown', reason), entry: unknownEntry(reason), stamp,
    };
  }

  const main = [...found].sort((a, b) => b.tvlUsd - a.tvlUsd)[0];
  const [entry, dates] = await Promise.all([
    !main
      ? unknownEntry('No pools found')
      : market.candles(main.address, { coinType, limit: WEEK_HOURS }).then(
          (candles) => entryTiming(candles, at),
          () => unknownEntry(`${SOURCE} candles are unavailable`),
        ),
    sui ? creationDates(sui, found) : [],
  ]);
  const pools = found.map((p, i) => ({ ...p, createdAt: dates[i] ?? p.createdAt }));
  // Пул без даты может быть самым старым: первую площадку не угадываем (ADR-0013).
  const first = pools.every((p) => p.createdAt)
    ? [...pools].sort((a, b) => Date.parse(a.createdAt!) - Date.parse(b.createdAt!))[0]
    : undefined;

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
