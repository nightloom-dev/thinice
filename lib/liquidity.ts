import type { Check, Status } from '../src/contracts/common.ts';
import type { EntryTiming, LiquidityReport } from '../src/contracts/liquidity.ts';
import type { Candle, MarketData, Pool, Trade } from '../src/contracts/market.ts';
import { CETUS_CLMM } from '../src/contracts/network.ts';
import type { SuiReader } from '../src/contracts/sui.ts';
import {
  ADDRESS_BATCH, GRAPHQL_PAGE, HOUR_MS, LP_OWNER_WARN_PCT, LP_POSITIONS_MAX, PEAK_GROWTH_4H_PCT, PEAK_TOP_RANGE_PCT,
  POOL_FEE_WARN_PCT, VOLUME_MIRROR_TOLERANCE_PCT, VOLUME_MIRROR_WARN_PCT, VOLUME_TOP_SELLERS, WEEK_HOURS,
} from './thresholds.ts';

const SOURCE = 'GeckoTerminal';

const entryCheck = (status: Status, detail: string): Check =>
  ({ id: 'entry', status, title: 'Entry timing', detail, source: SOURCE });
const feeCheck = (status: Status, detail: string): Check =>
  ({ id: 'pool_fee', status, title: 'Pool fee', detail, source: SOURCE });
const unknownEntry = (detail: string): EntryTiming =>
  ({ check: entryCheck('unknown', detail), range24hPct: null, range7dPct: null, change4hPct: null });

/** 100 is the high. null: the price did not move. */
function rangePct(candles: Candle[], price: number): number | null {
  const low = Math.min(price, ...candles.map((c) => c.low));
  const high = Math.max(price, ...candles.map((c) => c.high));
  return high > low ? ((price - low) / (high - low)) * 100 : null;
}

/**
 * Candle.at is the start of the hour. With priceUsd (the price right before the trade) only hours closed by
 * `at` are read: the rest of that hour is the future.
 */
export function entryTiming(candles: Candle[], at: string, priceUsd?: number): EntryTiming {
  const now = Date.parse(at);
  const past = candles
    .map((c) => ({ ...c, time: Date.parse(c.at) }))
    .filter((c) => (priceUsd === undefined ? c.time <= now : c.time + HOUR_MS <= now))
    .sort((a, b) => a.time - b.time);
  // GeckoTerminal skips hours without trades, so age comes from the first candle, not from the count.
  const first = past[0];
  if (!first || first.time > now - 23 * HOUR_MS) return unknownEntry('Less than 24 hours of price history');
  const price = priceUsd ?? past[past.length - 1]!.close;
  const day = past.filter((c) => c.time > now - 24 * HOUR_MS);
  if (day.length === 0) return unknownEntry('No trades in the last 24 hours');

  // Empty hours have no candle: take the last one at least 4 hours before the current hour.
  const before = past.findLast((c) => c.time <= now - (now % HOUR_MS) - 4 * HOUR_MS)!;
  const change4hPct = ((price - before.close) * 100) / before.close;
  const range24hPct = rangePct(day, price);
  const peak =
    range24hPct !== null && range24hPct >= 100 - PEAK_TOP_RANGE_PCT && change4hPct >= PEAK_GROWTH_4H_PCT;
  const place = range24hPct?.toFixed(0);
  const position = place === undefined ? 'Price has not moved in 24 hours'
    : place === '100' ? 'Price is at the top of its 24-hour range'
      : `Price is at ${place}% of its 24-hour range (0% is the low, 100% is the high)`;
  const change = Math.abs(change4hPct).toFixed(1);
  const move = change === '0.0' ? 'flat' : `${change4hPct < 0 ? 'down' : 'up'} ${change}%`;

  return {
    check: entryCheck(peak ? 'warn' : 'ok', `${position}, ${move} in 4 hours`),
    range24hPct,
    range7dPct: rangePct(past.filter((c) => c.time > now - WEEK_HOURS * HOUR_MS), price),
    change4hPct,
  };
}

function poolFee(main: Pool | undefined): Check {
  if (!main) return feeCheck('unknown', 'No pools found');
  if (main.feePct === null) return feeCheck('unknown', `Fee of the main pool (${main.dex}) is not reported`);
  return feeCheck(main.feePct >= POOL_FEE_WARN_PCT ? 'warn' : 'ok', `Main pool (${main.dex}) fee is ${main.feePct}%`);
}

const volumeCheck = (status: Status, detail: string): Check =>
  ({ id: 'volume', status, title: 'Volume quality', detail, source: SOURCE });

export function volumeQuality(trades: Trade[]): Check {
  const wallets = new Map<string, { buy: number; sell: number }>();
  for (const { address, side, usd } of trades) {
    const wallet = wallets.get(address) ?? { buy: 0, sell: 0 };
    wallet[side] += usd;
    wallets.set(address, wallet);
  }
  const all = [...wallets.values()];
  const total = all.reduce((sum, w) => sum + w.buy + w.sell, 0);
  if (total === 0) return volumeCheck('unknown', 'No trade data for the last 24 hours');

  const mirrored = all
    .filter((w) => Math.abs(w.buy - w.sell) * 100 <= Math.max(w.buy, w.sell) * VOLUME_MIRROR_TOLERANCE_PCT)
    .reduce((sum, w) => sum + w.buy + w.sell, 0);
  const share = (mirrored * 100) / total;
  const sellers = all.filter((w) => w.sell > 0).sort((a, b) => b.sell - a.sell).slice(0, VOLUME_TOP_SELLERS);
  const net = Math.round(sellers.reduce((sum, w) => sum + w.buy - w.sell, 0));

  return volumeCheck(
    share >= VOLUME_MIRROR_WARN_PCT ? 'warn' : 'ok',
    // Rounded down so that 49.6% doesn't read as the 50% threshold.
    `${Math.floor(share)}% of volume in the last ${trades.length} trades is from wallets with matching buys and sells. ` +
      `The top ${sellers.length} sellers sold $${Math.abs(net).toLocaleString('en-US')} ${net > 0 ? 'less' : 'more'} than they bought`,
  );
}

/** From the chain: GeckoTerminal has no dates for old pools. */
async function creationDates(sui: Pick<SuiReader, 'batch'>, pools: Pool[]): Promise<(string | null | undefined)[]> {
  const found = await sui.batch<Pool, { nodes: { effects: { timestamp: string | null } | null }[] }>(
    pools,
    (p) => `transactions(first:1,filter:{affectedObject:${JSON.stringify(p.address)}}){nodes{effects{timestamp}}}`,
    ADDRESS_BATCH,
  ).catch(() => []);
  return found.map((t) => t?.nodes[0]?.effects?.timestamp);
}

export async function readLiquidity(
  market: MarketData, coinType: string, sui?: Pick<SuiReader, 'batch'>,
): Promise<LiquidityReport> {
  const at = new Date().toISOString();
  const stamp = { source: SOURCE, at };
  const found = await market.pools(coinType).catch(() => null);
  if (!found) {
    const reason = `${SOURCE} is unavailable`;
    return {
      pools: [], mainPool: null, firstPool: null, tvlUsd: 0,
      feeCheck: feeCheck('unknown', reason), entry: unknownEntry(reason), stamp,
    };
  }

  // A large pool without trades has no candles, so rank by the smaller of TVL and volume, as lib/wallet.ts
  // does. `|| 0`: NaN would break the sort.
  const traded = (p: Pool) => Math.min(p.tvlUsd, p.volume24hUsd) || 0;
  const main = [...found].sort((a, b) => traded(b) - traded(a) || b.tvlUsd - a.tvlUsd)[0];
  const [candles, dates] = await Promise.all([
    main && market.candles(main.address, { coinType, limit: WEEK_HOURS }).catch(() => null),
    sui ? creationDates(sui, found) : [],
  ]);
  const pools = found.map((p, i) => ({ ...p, createdAt: dates[i] ?? p.createdAt }));
  // A pool without a date may be the oldest: don't guess the first venue.
  const first = pools.every((p) => p.createdAt)
    ? [...pools].sort((a, b) => Date.parse(a.createdAt!) - Date.parse(b.createdAt!))[0]
    : undefined;
  const entry = candles
    ? entryTiming(candles, at)
    : unknownEntry(main ? `${SOURCE} candles are unavailable` : 'No pools found');
  const weekAgo = Date.parse(at) - WEEK_HOURS * HOUR_MS;

  return {
    pools,
    mainPool: main?.address ?? null,
    firstPool: first?.address ?? null,
    tvlUsd: pools.reduce((sum, p) => sum + p.tvlUsd, 0),
    feeCheck: poolFee(main),
    entry,
    ...(candles && {
      candles: candles.filter((c) => Date.parse(c.at) > weekAgo).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)),
    }),
    stamp,
  };
}

const CETUS_POOL = `${CETUS_CLMM}::pool::Pool<`;

const lpCheck = (status: Status, detail: string): Check =>
  ({ id: 'lp', status, title: 'Liquidity concentration', detail, source: 'Sui GraphQL' });

interface I32 { bits: number }
interface LpPool {
  liquidity: string;
  current_tick_index: I32;
  position_manager: { positions: { id: string; size: string } };
}
interface Position { position_id: string; liquidity: string; tick_lower_index: I32; tick_upper_index: I32 }
interface PositionPage {
  address: { dynamicFields: {
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
    nodes: { value: { json: { value: Position } } }[];
  } };
}
interface Owned { owner: { address?: { address: string } } | null }

const LP_POOL = `query ($pool: SuiAddress!) {
  object(address: $pool) { asMoveObject { contents { type { repr } json } } }
}`;
const LP_POSITIONS = `query ($table: SuiAddress!, $first: Int!, $after: String) {
  address(address: $table) { dynamicFields(first: $first, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes { value { ... on MoveValue { json } } }
  } }
}`;

const tick = (i: I32) => i.bits | 0;

async function concentration(sui: SuiReader, pool: Pool): Promise<Check> {
  const { object } = await sui.query<{
    object: { asMoveObject: { contents: { type: { repr: string }; json: LpPool } } | null } | null;
  }>(LP_POOL, { pool: pool.address });
  const contents = object?.asMoveObject?.contents;
  if (!contents?.type.repr.startsWith(CETUS_POOL)) return lpCheck('unknown', 'Checked only for Cetus pools');
  const { liquidity, current_tick_index, position_manager } = contents.json;
  const total = BigInt(liquidity);
  if (total === 0n) return lpCheck('unknown', 'The pool has no active liquidity');
  const { id: table, size } = position_manager.positions;
  if (Number(size) > LP_POSITIONS_MAX) return lpCheck('unknown', `Too many positions to read (${size})`);

  const current = tick(current_tick_index);
  const active: Position[] = [];
  let after: string | null = null;
  do {
    const page: PositionPage = await sui.query<PositionPage>(LP_POSITIONS, { table, first: GRAPHQL_PAGE, after });
    const { nodes, pageInfo } = page.address.dynamicFields;
    for (const { value: { json: { value: p } } } of nodes) {
      if (tick(p.tick_lower_index) <= current && current < tick(p.tick_upper_index) && p.liquidity !== '0') active.push(p);
    }
    after = pageInfo.hasNextPage ? pageInfo.endCursor : null;
  } while (after);
  // The pool and its positions come from different queries: if the sums disagree, shares have no base.
  if (active.reduce((sum, p) => sum + BigInt(p.liquidity), 0n) !== total) {
    return lpCheck('unknown', 'Positions do not add up to the pool liquidity');
  }

  const found = await sui.batch<Position, Owned>(
    active,
    (p) => `object(address:${JSON.stringify(p.position_id)}){owner{... on AddressOwner{address{address}} ... on ConsensusAddressOwner{address{address}}}}`,
    ADDRESS_BATCH,
  );
  const owners = new Map<string, bigint>();
  let wrapped = 0n;
  active.forEach((p, i) => {
    const owner = found[i]?.owner?.address?.address;
    if (owner) owners.set(owner, (owners.get(owner) ?? 0n) + BigInt(p.liquidity));
    else wrapped += BigInt(p.liquidity);
  });
  const top = [...owners.values()].reduce((max, v) => (v > max ? v : max), 0n);

  const limit = total * BigInt(LP_OWNER_WARN_PCT);
  const status = top * 100n >= limit ? 'warn' : (top + wrapped) * 100n < limit ? 'ok' : 'unknown';
  const pct = (v: bigint) => `${(Number((v * 1000n) / total) / 10).toFixed(1)}%`;
  return lpCheck(status, `Largest known owner holds ${pct(top)} of active liquidity, ${pct(wrapped)} is in wrapped positions`);
}

export async function lpConcentration(sui: SuiReader, pool: Pool): Promise<Check> {
  return concentration(sui, pool).catch(() => lpCheck('unknown', 'Sui GraphQL is unavailable'));
}
