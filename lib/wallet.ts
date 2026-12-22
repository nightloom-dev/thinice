// Отчёт по кошельку: портфель и разбор сделок. SPEC §11.1, §11.2; contracts/wallet.md.
import type { EntryTimingFn } from '../src/contracts/liquidity.ts';
import type { Candle, MarketData, Pool, Quoter } from '../src/contracts/market.ts';
import type { SuiReader } from '../src/contracts/sui.ts';
import type { Diagnosis, WalletReport } from '../src/contracts/wallet.ts';
import { HOUR_MS, WEEK_HOURS } from './thresholds.ts';
import { feeGap, fomo, lastClosed, mistakesUsd, movedThePrice, overpaidPool, thinIce, tilt, tiltTokens, units } from './wallet/diagnose.ts';
import { readTrades, type Trade } from './wallet/history.ts';
import { readPortfolio, USDC } from './wallet/portfolio.ts';

/**
 * Свечи и пулы для разбора. Окно свечей переиспользуется для соседних сделок той же монеты.
 * ponytail: запросы идут по одному; на активном кошельке упрёмся в лимит GeckoTerminal и 15 с — нужен кэш свечей.
 */
function prices(market: MarketData, now: number) {
  const windows = new Map<string, { from: number; to: number; candles: Candle[] }>();
  const poolLists = new Map<string, Pool[]>();
  const failures: unknown[] = [];
  let answered = 0;

  /** null — источник не ответил. */
  async function ask<T>(call: () => Promise<T>): Promise<T | null> {
    try {
      const result = await call();
      answered++;
      return result;
    } catch (error) {
      failures.push(error);
      return null;
    }
  }

  /** Свечи от суток до `at` (для диапазона) до суток после (для P(+24ч)). */
  async function candles(pool: string, coinType: string, at: number): Promise<Candle[]> {
    const key = `${pool} ${coinType}`;
    const to = Math.min(at + 24 * HOUR_MS, now);
    const hit = windows.get(key);
    if (hit && hit.to >= to && hit.from <= at - 24 * HOUR_MS) return hit.candles;
    const list = await ask(() => market.candles(pool, { coinType, before: new Date(to).toISOString(), limit: WEEK_HOURS }));
    if (!list) return [];
    // Отдали меньше, чем просили, — раньше свечей нет.
    const from = list.length < WEEK_HOURS ? -Infinity : Math.min(...list.map((c) => Date.parse(c.at)));
    windows.set(key, { from, to, candles: list });
    return list;
  }

  /** null — источник не ответил. */
  async function pools(coinType: string): Promise<Pool[] | null> {
    const hit = poolLists.get(coinType);
    if (hit) return hit;
    const list = await ask(() => market.pools(coinType));
    if (list) poolLists.set(coinType, list);
    return list;
  }

  async function mainPool(coinType: string): Promise<string | null> {
    return [...((await pools(coinType)) ?? [])].sort((a, b) => b.tvlUsd - a.tvlUsd)[0]?.address ?? null;
  }

  /** Цена монеты в USD перед `at`: close последнего закрытого часа. USDC — 1. null — свечей нет. */
  async function rate(coinType: string, at: number, pool: string | null): Promise<number | null> {
    if (coinType === USDC.type) return 1;
    const from = pool ?? (await mainPool(coinType));
    return from ? (lastClosed(await candles(from, coinType, at), at)?.close ?? null) : null;
  }

  /** Не ответил ни один запрос — это отказ источника, а не «ошибок нет» (SPEC §13). */
  function assertAnswered() {
    if (failures.length > 0 && answered === 0) throw failures[0];
  }

  return { candles, pools, mainPool, rate, assertAnswered };
}

async function diagnoseTrades(market: MarketData, entryTiming: EntryTimingFn, trades: Trade[]): Promise<Diagnosis[]> {
  const now = Date.now();
  const source = prices(market, now);
  const diagnoses: Diagnosis[] = [];

  /** Потраченное или полученное в сделке в долларах (A); null — свечей нет. */
  async function value({ price, token, quote, at }: Trade) {
    // Cetus: цены в монете пула, в доллары — по свечам того же пула. Иначе — только суммы сделки.
    const average = price && Math.sqrt(price.before * price.after);
    const direct = !price || quote.coinType === USDC.type || quote.coinType === price.quoteType;
    const rateCoin = direct ? quote.coinType : price.quoteType;
    const rate = await source.rate(rateCoin, Date.parse(at), price && rateCoin === price.quoteType ? price.pool : null);
    if (rate === null) return null;
    // Маршрут через третью монету: потраченное оцениваем по полученному и цене пула.
    return { average, rateCoin, rate, amountUsd: (direct ? units(quote) : units(token) * average!) * rate };
  }

  // Новые впереди: окно свечей, взятое для поздней сделки, накрывает и более ранние.
  // Сначала тонкий лёд: таких сделок мало, и лимит источника не должен кончиться раньше них.
  const order = [...trades].reverse().sort((a, b) => Number(movedThePrice(b)) - Number(movedThePrice(a)));
  for (const trade of order) {
    const { side, price, token } = trade;
    const at = Date.parse(trade.at);
    // Обе диагностики — про покупки; моложе суток FOMO ещё не оценить.
    if (side !== 'buy' || (!movedThePrice(trade) && at + 24 * HOUR_MS > now)) continue;

    const valued = await value(trade);
    if (!valued) continue;
    const { average, rateCoin, rate, amountUsd } = valued;

    const ice = thinIce(trade, amountUsd);
    if (ice) diagnoses.push(ice);

    if (at + 24 * HOUR_MS > now) continue;
    const pool = price?.pool ?? (await source.mainPool(token.coinType));
    if (!pool) continue;
    // Курс второй монеты пула: та же, что у quote, или взятый выше.
    const poolRate = !price ? null : price.quoteType === rateCoin ? rate : await source.rate(price.quoteType, at, price.pool);
    if (price && poolRate === null) continue;
    const priceUsd = price ? average! * poolRate! : amountUsd / units(token);
    const peak = fomo(trade, {
      amountUsd,
      priceUsd,
      priceBeforeUsd: price ? price.before * poolRate! : priceUsd,
      candles: await source.candles(pool, token.coinType, at),
    }, entryTiming, now);
    if (peak) diagnoses.push(peak);
  }
  // Тильт — последним: ему цены нужны на большем числе сделок (SPEC §14).
  const coins = tiltTokens(trades);
  const priced: Parameters<typeof tilt>[0] = [];
  for (const trade of trades.filter((t) => coins.has(t.token.coinType)).reverse()) {
    priced.unshift({ trade, usd: (await value(trade))?.amountUsd ?? null });
  }
  diagnoses.push(...tilt(priced));
  source.assertAnswered();
  // Переплата за пул — вторым проходом: при лимите источника она жертвуется первой (SPEC §14).
  // Пул сделки известен только у Cetus.
  // ponytail: маршрут по нескольким пулам меряем по одному из них (тому, что в price).
  for (const trade of order) {
    if (!trade.price) continue;
    const gap = feeGap((await source.pools(trade.token.coinType)) ?? [], trade.price.pool);
    if (gap === 0) continue;
    const valued = await value(trade);
    if (valued) diagnoses.push(overpaidPool(trade, gap, valued.amountUsd));
  }
  source.assertAnswered();
  // Старые впереди; у одной сделки порядок диагнозов сохраняется.
  return diagnoses.sort((a, b) => a.at.localeCompare(b.at));
}

export async function readWallet(
  d: { sui: SuiReader; quoter: Quoter; market: MarketData; entryTiming: EntryTimingFn },
  address: string,
): Promise<WalletReport> {
  const [portfolio, trades] = await Promise.all([readPortfolio(d, address), readTrades(d.sui, address)]);
  const diagnoses = await diagnoseTrades(d.market, d.entryTiming, trades);
  return {
    ...portfolio,
    diagnoses,
    mistakesUsd: mistakesUsd(diagnoses),
    thinIceNotMeasured: trades.filter((t) => !t.price).length,
  };
}
