import type { EntryTimingFn } from '../src/contracts/liquidity.ts';
import type { Candle, MarketData, Pool, Quoter } from '../src/contracts/market.ts';
import { USDC } from '../src/contracts/network.ts';
import type { SuiReader } from '../src/contracts/sui.ts';
import type { Diagnosis, TradeReport, WalletPart, WalletReport } from '../src/contracts/wallet.ts';
import { CANDLES_MAX, HOUR_MS, MAX_CONCURRENT_QUOTES, WALLET_PRICES_BUDGET_MS } from './thresholds.ts';
import { closedBlind, feeGap, feeUnknown, fomo, lastClosed, mistakesUsd, movedThePrice, overpaidPool, thinIce, tilt, tiltTokens, units } from './wallet/diagnose.ts';
import { readTrades, readTransaction, SUI, type Trade } from './wallet/history.ts';
import { readPortfolio } from './wallet/portfolio.ts';

/** Requests stop once the time budget is spent; what is missing goes into pricesMissing. */
function prices(market: MarketData, now: number) {
  // Stored while the request is in flight, so parallel trades don't repeat it.
  const windows = new Map<string, { from: number; to: number; list?: Candle[]; candles: Promise<Candle[]> }[]>();
  const failed = new Set<string>();
  const poolLists = new Map<string, Promise<Pool[] | null>>();
  const deadline = Date.now() + WALLET_PRICES_BUDGET_MS;
  const failures: unknown[] = [];
  let answered = 0;
  // The source's limit is per minute: every further request would only wait for its own retries.
  let limited = false;

  async function ask<T>(call: () => Promise<T>): Promise<T | null> {
    if (limited || Date.now() >= deadline) return null;
    try {
      const result = await call();
      answered++;
      return result;
    } catch (error) {
      failures.push(error);
      // ||=: a later unrelated error of a parallel request must not lift the limit.
      limited ||= error instanceof Error && error.message.startsWith('429');
      return null;
    }
  }

  /** A day before `at` for the range, a day after for the price 24 h later. */
  async function candles(pool: string, coinType: string, at: number): Promise<Candle[]> {
    const key = `${pool} ${coinType}`;
    const to = Math.min(at + 24 * HOUR_MS, now);
    const known = windows.get(key) ?? [];
    const hit = known.find((w) => w.to >= to && w.from <= at - 24 * HOUR_MS);
    if (hit) return hit.candles;
    if (failed.has(key)) return [];
    const answer = ask(() => market.candles(pool, { coinType, before: new Date(to).toISOString(), limit: CANDLES_MAX }));
    const asked: (typeof known)[number] = {
      from: to - CANDLES_MAX * HOUR_MS,
      to,
      candles: answer.then((list) => {
        if (!list) {
          failed.add(key);
          return [];
        }
        // The source skips hours without trades, so even a short response covers at least CANDLES_MAX hours.
        asked.from = Math.min(asked.from, ...list.map((c) => Date.parse(c.at)));
        return (asked.list = list);
      }),
    };
    windows.set(key, [...known, asked]);
    return asked.candles;
  }

  function pools(coinType: string): Promise<Pool[] | null> {
    const list = poolLists.get(coinType) ?? ask(() => market.pools(coinType));
    poolLists.set(coinType, list);
    return list;
  }

  async function mainPool(coinType: string): Promise<string | null> {
    // A large pool without trades has no candles, so rank by the smaller of TVL and volume.
    const traded = (p: Pool) => Math.min(p.tvlUsd, p.volume24hUsd) || 0;
    return [...((await pools(coinType)) ?? [])]
      .sort((a, b) => traded(b) - traded(a) || b.tvlUsd - a.tvlUsd)[0]?.address ?? null;
  }

  async function rate(coinType: string, at: number, pool: string | null): Promise<number | null> {
    if (coinType === USDC.type) return 1;
    // Almost every trade needs the SUI rate: use one pool for the whole report.
    const from = pool && coinType !== SUI ? pool : ((await mainPool(coinType)) ?? pool);
    return from ? (lastClosed(await candles(from, coinType, at), at)?.close ?? null) : null;
  }

  /** No requests. null: that window was not loaded. */
  function knownRate(coinType: string, at: number): number | null {
    if (coinType === USDC.type) return 1;
    for (const [key, known] of windows) {
      const hit = key.endsWith(` ${coinType}`) && known.find((w) => w.list && w.from <= at - 24 * HOUR_MS && w.to >= at);
      if (hit) return lastClosed(hit.list!, at)?.close ?? null;
    }
    return null;
  }

  /**
   * No answer at all means the source is down, not "no mistakes". silent: there is nothing
   * to show instead, so any failure counts.
   */
  function assertAnswered(silent = false) {
    if (failures.length > 0 && (silent || answered === 0)) throw failures[0];
  }

  return { candles, pools, mainPool, rate, knownRate, assertAnswered };
}

function terms({ price, token, quote }: Trade) {
  const average = price && Math.sqrt(price.before * price.after);
  const direct = !price || quote.coinType === USDC.type || quote.coinType === price.quoteType;
  // A route through a third coin: value it by what was received and the pool price.
  const amountUsd = (rate: number) => (direct ? units(quote) : units(token) * average!) * rate;
  return { average, rateCoin: direct ? quote.coinType : price.quoteType, amountUsd };
}

async function diagnoseTrades(
  market: MarketData, entryTiming: EntryTimingFn, trades: Trade[], only?: string,
): Promise<Pick<WalletReport, 'diagnoses' | 'pricesMissing'> & {
  usd: number | null; unchecked: Map<string, Set<Diagnosis['kind']>>; detail: TradeReport['detail']; usdOf: (trade: Trade) => number | null;
}> {
  const now = Date.now();
  const source = prices(market, now);
  const diagnoses: Diagnosis[] = [];
  // A needed check was not done because the source gave no candles or pools, so mistakesUsd is a lower bound.
  const unpriced = new Set<string>();
  const unchecked = new Map<string, Set<Diagnosis['kind']>>();
  const skip = ({ digest }: Trade, kind: Diagnosis['kind']) =>
    unchecked.set(digest, (unchecked.get(digest) ?? new Set()).add(kind));

  const values = new Map<Trade, Awaited<ReturnType<typeof evaluate>>>();

  async function value(trade: Trade) {
    let known = values.get(trade);
    if (known === undefined) values.set(trade, (known = await evaluate(trade)));
    return known;
  }

  async function evaluate(trade: Trade) {
    const { digest, price, at } = trade;
    const { average, rateCoin, amountUsd } = terms(trade);
    const rate = await source.rate(rateCoin, Date.parse(at), price && rateCoin === price.quoteType ? price.pool : null);
    if (rate === null) {
      unpriced.add(digest);
      return null;
    }
    return { average, rateCoin, rate, amountUsd: amountUsd(rate) };
  }

  type Valued = NonNullable<Awaited<ReturnType<typeof evaluate>>>;

  async function poolRate({ price, at }: Trade, { rateCoin, rate }: Valued) {
    if (!price) return null;
    return price.quoteType === rateCoin ? rate : source.rate(price.quoteType, Date.parse(at), price.pool);
  }

  const execUsd = ({ price, token }: Trade, { average, amountUsd }: Valued, rate: number | null) =>
    price ? average! * rate! : amountUsd / units(token);

  async function detail(trade: Trade): Promise<TradeReport['detail']> {
    const valued = await value(trade);
    if (!valued) return undefined;
    const { price, token } = trade;
    // No extra request for the second coin's rate here: fall back to the trade amount.
    const priceUsd = price?.quoteType === valued.rateCoin ? execUsd(trade, valued, valued.rate) : valued.amountUsd / units(token);
    const at = Date.parse(trade.at);
    const fee = price ? (await source.pools(token.coinType))?.find((p) => p.address === price.pool)?.feePct : null;
    const pool = price?.pool ?? (await source.mainPool(token.coinType));
    const candles = pool ? await source.candles(pool, token.coinType, at) : [];
    return {
      tokens: units(token),
      priceUsd,
      movedPct: price ? ((price.after - price.before) / price.before) * 100 : null,
      poolFeePct: fee ?? null,
      candles: candles
        .filter((c) => Math.abs(Date.parse(c.at) - at) <= 24 * HOUR_MS)
        .sort((a, b) => Date.parse(a.at) - Date.parse(b.at)),
    };
  }

  async function fomoData(trade: Trade, valued: Valued) {
    const { price, token, at } = trade;
    const pool = price?.pool ?? (await source.mainPool(token.coinType));
    const quoteRate = await poolRate(trade, valued);
    const candles = pool && (!price || quoteRate !== null) ? await source.candles(pool, token.coinType, Date.parse(at)) : [];
    return { quoteRate, candles };
  }

  async function atOnce(reads: (() => Promise<unknown>)[]) {
    const queue = reads.values();
    await Promise.all(Array.from({ length: MAX_CONCURRENT_QUOTES }, async () => {
      for (const read of queue) await read();
    }));
  }

  /**
   * The order matters: under a rate limit the least important reads are lost. The first trade goes
   * alone, so that thin ice gets its price.
   */
  async function readAhead(targets: Trade[], tilted: Set<string>) {
    const settled = (t: Trade) => Date.parse(t.at) + 24 * HOUR_MS <= now;
    const buys = targets.filter((t) => t.side === 'buy' && (settled(t) || movedThePrice(t)));
    if (buys[0]) await value(buys[0]);
    await atOnce(buys.map((t) => async () => {
      const valued = await value(t);
      if (valued && settled(t)) await fomoData(t, valued);
    }));
    await atOnce(trades.filter((t) => tilted.has(t.token.coinType)).reverse().map((t) => () => value(t)));
    await atOnce(targets.filter((t) => t.price).map((t) => () => source.pools(t.token.coinType)));
  }

  /** Makes no requests: call after the tilt coins are valued. */
  function tiltUnchecked(trade: Trade): boolean {
    const history = trades.slice(0, trades.indexOf(trade) + 1);
    const coins = tiltTokens(history.filter((t) => t.side === 'sell' || t === trade));
    const seen = history.filter((t) => coins.has(t.token.coinType))
      .map((t) => ({ trade: t, usd: values.get(t)?.amountUsd ?? null }));
    if (!seen.some((p) => p.usd === null) && !closedBlind(trades, trade)) return false;
    return !tilt(seen).some((d) => d.digest === trade.digest);
  }

  // A window loaded for a later trade covers earlier ones. Thin ice goes first, before the source's limit runs out.
  const order = [...trades].reverse().sort((a, b) => Number(movedThePrice(b)) - Number(movedThePrice(a)));
  const targets = only ? order.filter((t) => t.digest === only) : order;
  const coins = tiltTokens(only ? trades.filter((t) => t.side === 'sell' || t.digest === only) : trades);
  await readAhead(targets, coins);
  for (const trade of targets) {
    const { side, price } = trade;
    const at = Date.parse(trade.at);
    if (side !== 'buy') continue;
    const tooFresh = at + 24 * HOUR_MS > now;
    if (!price) skip(trade, 'thin_ice');
    if (tooFresh) skip(trade, 'fomo');
    if (tooFresh && !movedThePrice(trade)) continue;

    const valued = await value(trade);
    if (!valued) {
      skip(trade, 'fomo');
      if (movedThePrice(trade)) skip(trade, 'thin_ice');
      continue;
    }
    const { amountUsd } = valued;

    const ice = thinIce(trade, amountUsd);
    if (ice) diagnoses.push(ice);

    if (tooFresh) continue;
    const { quoteRate, candles } = await fomoData(trade, valued);
    if (candles.length === 0) {
      skip(trade, 'fomo');
      unpriced.add(trade.digest);
      continue;
    }
    const priceUsd = execUsd(trade, valued, quoteRate);
    const priceBeforeUsd = price ? price.before * quoteRate! : priceUsd;
    const peak = fomo(trade, { amountUsd, priceUsd, priceBeforeUsd, candles }, entryTiming, now);
    if (peak) diagnoses.push(peak);
    // Not at a peak counts as checked. A peak with no candle after the trade, or too little history, doesn't.
    else if (entryTiming(candles, trade.at, priceBeforeUsd).check.status !== 'ok') skip(trade, 'fomo');
  }
  // Needs prices for the most trades, so under a rate limit it must not go earlier.
  const priced: Parameters<typeof tilt>[0] = [];
  for (const trade of trades.filter((t) => coins.has(t.token.coinType)).reverse()) {
    priced.unshift({ trade, usd: (await value(trade))?.amountUsd ?? null });
  }
  for (const trade of targets) if (tiltUnchecked(trade)) skip(trade, 'tilt');
  diagnoses.push(...tilt(priced).filter((d) => !only || d.digest === only));
  // A route through several pools is not measured.
  for (const trade of targets) {
    if (!trade.price) {
      skip(trade, 'overpaid_pool');
      continue;
    }
    const pools = await source.pools(trade.token.coinType);
    if (!pools) {
      skip(trade, 'overpaid_pool');
      unpriced.add(trade.digest);
      continue;
    }
    const gap = feeGap(pools, trade.price.pool);
    if (gap === 0) {
      if (feeUnknown(pools, trade.price.pool)) skip(trade, 'overpaid_pool');
      continue;
    }
    const valued = await value(trade);
    if (valued) diagnoses.push(overpaidPool(trade, gap, valued.amountUsd));
    else skip(trade, 'overpaid_pool');
  }
  const usd = only && targets[0] ? ((await value(targets[0]))?.amountUsd ?? null) : null;
  source.assertAnswered(!!only && diagnoses.length === 0 && unpriced.size > 0);
  const pricesMissing = unpriced.size;
  // After the failure check: missing chart candles must not fail the whole report.
  const shown = only && targets[0] ? await detail(targets[0]) : undefined;
  const usdOf = (trade: Trade) => {
    const known = values.get(trade);
    if (known) return known.amountUsd;
    const { rateCoin, amountUsd } = terms(trade);
    const rate = source.knownRate(rateCoin, Date.parse(trade.at));
    return rate === null ? null : amountUsd(rate);
  };
  return { diagnoses: diagnoses.sort((a, b) => a.at.localeCompare(b.at)), pricesMissing, usd, unchecked, detail: shown, usdOf };
}

/** say: the parts as soon as they are known. What comes back for the coins doesn't have to wait for the trades. */
export async function readWallet(
  d: { sui: SuiReader; quoter: Quoter; market: MarketData; entryTiming: EntryTimingFn },
  address: string,
  say: (part: WalletPart) => void = () => {},
): Promise<WalletReport> {
  const traded = readTrades(d.sui, address)
    .then(async (trades) => ({ trades, ...(await diagnoseTrades(d.market, d.entryTiming, trades)) }));
  traded.catch(() => {});   // a failure is thrown below, after the coins are told
  const portfolio = await readPortfolio(d, address, say);
  say({ hand: portfolio });
  const { trades, diagnoses, pricesMissing, unchecked, usdOf } = await traded;
  return {
    ...portfolio,
    diagnoses,
    mistakesUsd: mistakesUsd(diagnoses),
    thinIceNotMeasured: trades.filter((t) => !t.price).length,
    pricesMissing,
    trades: [...trades].reverse().map((t) =>
      ({ digest: t.digest, at: t.at, symbol: t.token.symbol, side: t.side, usd: usdOf(t), checked: !unchecked.has(t.digest) })),
  };
}

/** null: no such transaction; swap null: not a swap. */
export async function readTrade(d: Parameters<typeof readWallet>[0], digest: string): Promise<TradeReport | null> {
  const tx = await readTransaction(d.sui, digest);
  if (!tx) return null;
  const trades = tx.isSwap ? await readTrades(d.sui, tx.sender, tx.until) : [];
  const trade = trades.find((t) => t.digest === digest);
  const { diagnoses, usd, unchecked, detail } = trade
    ? await diagnoseTrades(d.market, d.entryTiming, trades, digest)
    : { diagnoses: [], usd: null, unchecked: new Map<string, Set<Diagnosis['kind']>>(), detail: undefined };
  return {
    digest,
    sender: tx.sender,
    at: tx.at,
    swap: trade ? { symbol: trade.token.symbol, side: trade.side, usd } : null,
    // There are no later sales in this history, so the realized loss of tilt is unknown.
    diagnoses: diagnoses.map((found) => (found.kind === 'tilt' ? { ...found, costUsd: null } : found)),
    unchecked: [...(unchecked.get(digest) ?? [])],
    ...(detail && { detail }),
    stamp: { source: 'Sui GraphQL, GeckoTerminal', at: tx.read.timestamp, checkpoint: tx.read.sequenceNumber },
  };
}
