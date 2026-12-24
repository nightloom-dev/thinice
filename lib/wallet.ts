// Отчёт по кошельку: портфель и разбор сделок. SPEC §11.1, §11.2; contracts/wallet.md.
import type { EntryTimingFn } from '../src/contracts/liquidity.ts';
import type { Candle, MarketData, Pool, Quoter } from '../src/contracts/market.ts';
import { USDC } from '../src/contracts/network.ts';
import type { SuiReader } from '../src/contracts/sui.ts';
import type { Diagnosis, TradeReport, WalletReport } from '../src/contracts/wallet.ts';
import { CANDLES_MAX, HOUR_MS, MAX_CONCURRENT_QUOTES, WALLET_PRICES_BUDGET_MS } from './thresholds.ts';
import { closedBlind, feeGap, feeUnknown, fomo, lastClosed, mistakesUsd, movedThePrice, overpaidPool, thinIce, tilt, tiltTokens, units } from './wallet/diagnose.ts';
import { readTrades, readTransaction, SUI, type Trade } from './wallet/history.ts';
import { readPortfolio } from './wallet/portfolio.ts';

/**
 * Свечи и пулы для разбора. Окно свечей переиспользуется для соседних сделок той же монеты.
 * ponytail: запросы идут, только пока не вышел бюджет времени; не успели — pricesMissing (ADR-0019).
 */
function prices(market: MarketData, now: number) {
  // Окно попадает сюда, пока ответ ещё в пути: параллельные сделки ждут его, а не спрашивают то же самое.
  const windows = new Map<string, { from: number; to: number; list?: Candle[]; candles: Promise<Candle[]> }[]>();
  const failed = new Set<string>();
  // null — источник отказал: второго запроса по этой монете не будет.
  const poolLists = new Map<string, Promise<Pool[] | null>>();
  const deadline = Date.now() + WALLET_PRICES_BUDGET_MS;
  const failures: unknown[] = [];
  let answered = 0;
  // Лимит источника — на минуту: каждый следующий запрос только ждал бы своих повторов.
  let limited = false;

  /** null — источник не ответил или на него больше нет времени. */
  async function ask<T>(call: () => Promise<T>): Promise<T | null> {
    if (limited || Date.now() >= deadline) return null;
    try {
      const result = await call();
      answered++;
      return result;
    } catch (error) {
      failures.push(error);
      // ||=: запросы идут параллельно, и более поздняя другая ошибка лимит не отменяет.
      limited ||= error instanceof Error && error.message.startsWith('429');
      return null;
    }
  }

  /** Свечи от суток до `at` (для диапазона) до суток после (для P(+24ч)). */
  async function candles(pool: string, coinType: string, at: number): Promise<Candle[]> {
    const key = `${pool} ${coinType}`;
    const to = Math.min(at + 24 * HOUR_MS, now);
    const known = windows.get(key) ?? [];
    const hit = known.find((w) => w.to >= to && w.from <= at - 24 * HOUR_MS);
    if (hit) return hit.candles;
    // Источник уже отказал после повторов: на следующей сделке не спрашиваем снова.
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
        // Часы без сделок источник пропускает, поэтому ответ накрывает не меньше CANDLES_MAX часов — даже неполный.
        asked.from = Math.min(asked.from, ...list.map((c) => Date.parse(c.at)));
        return (asked.list = list);
      }),
    };
    windows.set(key, [...known, asked]);
    return asked.candles;
  }

  /** null — источник не ответил. */
  function pools(coinType: string): Promise<Pool[] | null> {
    const list = poolLists.get(coinType) ?? ask(() => market.pools(coinType));
    poolLists.set(coinType, list);
    return list;
  }

  async function mainPool(coinType: string): Promise<string | null> {
    // Большой пул без сделок свечей не даёт: у NAVX и WAL самый крупный — такой (2026-12-24). Мерим меньшим из TVL и оборота.
    const traded = (p: Pool) => Math.min(p.tvlUsd, p.volume24hUsd) || 0;
    return [...((await pools(coinType)) ?? [])]
      .sort((a, b) => traded(b) - traded(a) || b.tvlUsd - a.tvlUsd)[0]?.address ?? null;
  }

  /** Цена монеты в USD перед `at`: close последнего закрытого часа. USDC — 1. null — свечей нет. */
  async function rate(coinType: string, at: number, pool: string | null): Promise<number | null> {
    if (coinType === USDC.type) return 1;
    // Курс SUI нужен почти каждой сделке: один пул на весь отчёт вместо запроса на каждый пул монеты.
    const from = pool && coinType !== SUI ? pool : ((await mainPool(coinType)) ?? pool);
    return from ? (lastClosed(await candles(from, coinType, at), at)?.close ?? null) : null;
  }

  /** Курс из уже прочитанных свечей, без запросов (ADR-0032). USDC — 1. null — нужного окна нет. */
  function knownRate(coinType: string, at: number): number | null {
    if (coinType === USDC.type) return 1;
    for (const [key, known] of windows) {
      const hit = key.endsWith(` ${coinType}`) && known.find((w) => w.list && w.from <= at - 24 * HOUR_MS && w.to >= at);
      if (hit) return lastClosed(hit.list!, at)?.close ?? null;
    }
    return null;
  }

  /**
   * Не ответил ни один запрос — это отказ источника, а не «ошибок нет» (SPEC §13).
   * `silent` — показать вместо отказа нечего: хватает любого.
   */
  function assertAnswered(silent = false) {
    if (failures.length > 0 && (silent || answered === 0)) throw failures[0];
  }

  return { candles, pools, mainPool, rate, knownRate, assertAnswered };
}

/** В какой монете оцениваем сделку и сколько это долларов при её курсе. */
function terms({ price, token, quote }: Trade) {
  // Cetus: цены в монете пула, в доллары — по свечам (курс SUI — из главного пула SUI). Иначе — только суммы сделки.
  const average = price && Math.sqrt(price.before * price.after);
  const direct = !price || quote.coinType === USDC.type || quote.coinType === price.quoteType;
  // Маршрут через третью монету: потраченное оцениваем по полученному и цене пула.
  const amountUsd = (rate: number) => (direct ? units(quote) : units(token) * average!) * rate;
  return { average, rateCoin: direct ? quote.coinType : price.quoteType, amountUsd };
}

/**
 * `only` — разбираем одну сделку (digest), остальные нужны лишь тильту; usd и detail — её.
 * usdOf — сумма любой сделки из уже прочитанного, без запросов.
 */
async function diagnoseTrades(
  market: MarketData, entryTiming: EntryTimingFn, trades: Trade[], only?: string,
): Promise<Pick<WalletReport, 'diagnoses' | 'pricesMissing'> & {
  usd: number | null; unchecked: Map<string, Set<Diagnosis['kind']>>; detail: TradeReport['detail']; usdOf: (trade: Trade) => number | null;
}> {
  const now = Date.now();
  const source = prices(market, now);
  const diagnoses: Diagnosis[] = [];
  // Сделки, где хотя бы одна нужная проверка не выполнена: источник не дал свечей или пулов.
  // При отказе pools у сделки Cetus остальные диагнозы могли посчитаться, не проверена переплата за пул.
  // Поэтому mistakesUsd — нижняя граница.
  const unpriced = new Set<string>();
  // Диагнозы, которые проверить не удалось, по digest: разбор сделки отдаёт список (ADR-0028), кошелёк — checked (ADR-0034).
  const unchecked = new Map<string, Set<Diagnosis['kind']>>();
  const skip = ({ digest }: Trade, kind: Diagnosis['kind']) =>
    unchecked.set(digest, (unchecked.get(digest) ?? new Set()).add(kind));

  const values = new Map<Trade, Awaited<ReturnType<typeof evaluate>>>();

  /** Потраченное или полученное в сделке в долларах (A); null — свечей нет. Считаем один раз на сделку. */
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

  /** Курс второй монеты пула: та же, что у оценки, или взятый отдельно. null — пул не Cetus или свечей нет. */
  async function poolRate({ price, at }: Trade, { rateCoin, rate }: Valued) {
    if (!price) return null;
    return price.quoteType === rateCoin ? rate : source.rate(price.quoteType, Date.parse(at), price.pool);
  }

  /** Средняя цена исполнения целого токена в USD. */
  const execUsd = ({ price, token }: Trade, { average, amountUsd }: Valued, rate: number | null) =>
    price ? average! * rate! : amountUsd / units(token);

  /** Цена, сдвиг и свечи разбираемой сделки (ADR-0032); undefined — цена неизвестна. */
  async function detail(trade: Trade): Promise<TradeReport['detail']> {
    const valued = await value(trade);
    if (!valued) return undefined;
    const { price, token } = trade;
    // Курс второй монеты пула ради detail не спрашиваем (ADR-0032): не та, что у оценки, — цена по сумме сделки.
    const priceUsd = price?.quoteType === valued.rateCoin ? execUsd(trade, valued, valued.rate) : valued.amountUsd / units(token);
    const at = Date.parse(trade.at);
    const fee = price ? (await source.pools(token.coinType))?.find((p) => p.address === price.pool)?.feePct : null;
    const pool = price?.pool ?? (await source.mainPool(token.coinType));
    // Покупка старше суток уже читала эти свечи для FOMO — тогда они из кэша, без запроса.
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

  /** Свечи монеты сделки и курс второй монеты пула — всё, что нужно FOMO после оценки покупки. */
  async function fomoData(trade: Trade, valued: Valued) {
    const { price, token, at } = trade;
    const pool = price?.pool ?? (await source.mainPool(token.coinType));
    const quoteRate = await poolRate(trade, valued);
    const candles = pool && (!price || quoteRate !== null) ? await source.candles(pool, token.coinType, Date.parse(at)) : [];
    return { quoteRate, candles };
  }

  /** Не больше MAX_CONCURRENT_QUOTES чтений сразу; каждое чтение держит в пути один запрос. */
  async function atOnce(reads: (() => Promise<unknown>)[]) {
    const queue = reads.values();
    await Promise.all(Array.from({ length: MAX_CONCURRENT_QUOTES }, async () => {
      for (const read of queue) await read();
    }));
  }

  /**
   * Всё, что понадобится разбору, заранее и по несколько сразу: по одному 18 запросов идут 9 с (замер 2026-12-24).
   * Первая сделка — раньше остальных: лимит не должен кончиться до тонкого льда. Дальше очереди в порядке самого
   * разбора (покупки, тильт, пулы), следующая — после предыдущей: при лимите жертвуется то же, что и раньше.
   * ponytail: сразу — столько же, сколько котировок; свой порог, если лимиты разойдутся.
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

  /**
   * Тильт у сделки не проверен — по истории, которая кончается ею, как в разборе одной сделки (ADR-0010).
   * Зовём после оценки монет тильта: берём только уже посчитанное, без запросов.
   */
  function tiltUnchecked(trade: Trade): boolean {
    const history = trades.slice(0, trades.indexOf(trade) + 1);
    const coins = tiltTokens(history.filter((t) => t.side === 'sell' || t === trade));
    const seen = history.filter((t) => coins.has(t.token.coinType))
      .map((t) => ({ trade: t, usd: values.get(t)?.amountUsd ?? null }));
    if (!seen.some((p) => p.usd === null) && !closedBlind(trades, trade)) return false;
    return !tilt(seen).some((d) => d.digest === trade.digest);
  }

  // Новые впереди: окно свечей, взятое для поздней сделки, накрывает и более ранние.
  // Сначала тонкий лёд: таких сделок мало, и лимит источника не должен кончиться раньше них.
  const order = [...trades].reverse().sort((a, b) => Number(movedThePrice(b)) - Number(movedThePrice(a)));
  const targets = only ? order.filter((t) => t.digest === only) : order;
  const coins = tiltTokens(only ? trades.filter((t) => t.side === 'sell' || t.digest === only) : trades);
  await readAhead(targets, coins);
  for (const trade of targets) {
    const { side, price } = trade;
    const at = Date.parse(trade.at);
    // Обе диагностики — про покупки; моложе суток FOMO ещё не оценить.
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
    // Не на пике — проверено. Пик без свечи после сделки или мало истории — нет.
    else if (entryTiming(candles, trade.at, priceBeforeUsd).check.status !== 'ok') skip(trade, 'fomo');
  }
  // Тильт — последним: ему цены нужны на большем числе сделок (SPEC §14).
  const priced: Parameters<typeof tilt>[0] = [];
  for (const trade of trades.filter((t) => coins.has(t.token.coinType)).reverse()) {
    priced.unshift({ trade, usd: (await value(trade))?.amountUsd ?? null });
  }
  for (const trade of targets) if (tiltUnchecked(trade)) skip(trade, 'tilt');
  diagnoses.push(...tilt(priced).filter((d) => !only || d.digest === only));
  // Переплата за пул — вторым проходом: при лимите источника она жертвуется первой (SPEC §14).
  // Пул сделки известен только у Cetus.
  // ponytail: маршрут по нескольким пулам меряем по одному из них (тому, что в price).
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
  // После проверки отказа: свечи для графика разбор не роняют.
  const shown = only && targets[0] ? await detail(targets[0]) : undefined;
  const usdOf = (trade: Trade) => {
    const known = values.get(trade);
    if (known) return known.amountUsd;
    const { rateCoin, amountUsd } = terms(trade);
    const rate = source.knownRate(rateCoin, Date.parse(trade.at));
    return rate === null ? null : amountUsd(rate);
  };
  // Старые впереди; у одной сделки порядок диагнозов сохраняется.
  return { diagnoses: diagnoses.sort((a, b) => a.at.localeCompare(b.at)), pricesMissing, usd, unchecked, detail: shown, usdOf };
}

export async function readWallet(
  d: { sui: SuiReader; quoter: Quoter; market: MarketData; entryTiming: EntryTimingFn },
  address: string,
): Promise<WalletReport> {
  const [portfolio, { trades, diagnoses, pricesMissing, unchecked, usdOf }] = await Promise.all([
    readPortfolio(d, address),
    readTrades(d.sui, address).then(async (trades) => ({ trades, ...(await diagnoseTrades(d.market, d.entryTiming, trades)) })),
  ]);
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

/**
 * Разбор одной сделки: история отправителя до неё идёт через тот же разбор, что и кошелёк (ADR-0010).
 * null — такой транзакции нет; swap: null — это не обмен.
 */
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
    // История кончается самой сделкой: продаж после неё нет, реализованный убыток тильта неизвестен (ADR-0028).
    diagnoses: diagnoses.map((found) => (found.kind === 'tilt' ? { ...found, costUsd: null } : found)),
    unchecked: [...(unchecked.get(digest) ?? [])],
    ...(detail && { detail }),
    stamp: { source: 'Sui GraphQL, GeckoTerminal', at: tx.read.timestamp, checkpoint: tx.read.sequenceNumber },
  };
}
