import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { entryTiming } from '../../lib/liquidity.ts';
import { UpstreamError } from '../../lib/market/retry.ts';
import { createSuiReader } from '../../lib/sui.ts';
import { readTrade, readWallet } from '../../lib/wallet.ts';
import { USDC } from '../../src/contracts/network.ts';
import { CANDLES_MAX, MAX_CONCURRENT_QUOTES } from '../../lib/thresholds.ts';
import type { Candle, MarketData, Pool, Quoter } from '../../src/contracts/market.ts';
import type { SuiReader } from '../../src/contracts/sui.ts';
import balances from '../fixtures/sui/balances.json' with { type: 'json' };
import recorded from '../fixtures/sui/wallet/history.json' with { type: 'json' };

const HOUR = 3_600_000;
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse(recorded.recordedAt) });
  vi.stubGlobal('fetch', async (_url: unknown, init: { body: string }) => {
    const { query, variables } = JSON.parse(init.body);
    const hit = recorded.responses.find((r) => r.query === query && JSON.stringify(r.variables) === JSON.stringify(variables));
    if (!hit) throw new Error(`not recorded: ${query.slice(0, 80)}`);
    return Response.json({ data: hit.data });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** История — из записи; балансы — из другой записи, у них свой запрос и пустые метаданные. */
function reader(): SuiReader {
  const real = createSuiReader({ url: 'http://sui.test' });
  return {
    ...real,
    query: async <T>(document: string, variables?: Record<string, unknown>) =>
      document.includes('balances(') ? (balances.response.data as T) : real.query<T>(document, variables),
    batch: async <I, T>(items: I[], fragment: (item: I) => string, size: number) =>
      typeof items[0] === 'object' && 'amount' in (items[0] as object)
        ? items.map(() => null as T | null)
        : real.batch<I, T>(items, fragment, size),
  };
}
const quoter: Quoter = { quote: () => Promise.reject(new Error('unused')) };

// Покупка LOFI за 712 SUI, сдвинувшая пул на 5.08%.
const DIGEST = 'Ebj7KS2cqgf5xjUp3dQci7qKVmoFxnvHCmX32ft1ekMk';
const T = Date.parse('2026-10-21T21:14:08.466Z');
const SUI_USD = 2;

/** SUI всегда $2; цену остальных монет задаёт `price` от начала часа. Ответ — как у GeckoTerminal: только часы до before. */
function market(price: (hour: number) => number): MarketData {
  return {
    candles: async (_pool: string, o: { coinType: string; before?: string; limit: number }) => {
      const end = Math.floor((Date.parse(o.before!) - 1) / HOUR) * HOUR;
      return Array.from({ length: o.limit }, (_, i): Candle => {
        const time = end - (o.limit - 1 - i) * HOUR;
        const p = o.coinType.endsWith('::sui::SUI') ? SUI_USD : price(time);
        return { at: new Date(time).toISOString(), open: p, high: p, low: p, close: p };
      });
    },
    pools: async () => [],
    priceUsd: async () => ({}),
  } as unknown as MarketData;
}

test('отчёт на записанной истории: тонкий лёд и FOMO на одной сделке посчитаны один раз', async () => {
  // Пул до сделки: 0.0089…0.0095 SUI за LOFI — берём из самой истории, чтобы свечи совпали с ценой пула.
  const { readTrades } = await import('../../lib/wallet/history.ts');
  const trade = (await readTrades(reader(), recorded.address)).find((t) => t.digest === DIGEST)!;
  const { before, after } = trade.price!;
  const exec = Math.sqrt(before * after) * SUI_USD;
  const hourOfTrade = T - (T % HOUR);
  const lofi = (hour: number) => {
    if (hour >= hourOfTrade - 30 * HOUR && hour < hourOfTrade) return (before * SUI_USD) / 1.3;
    if (hour >= hourOfTrade && hour < hourOfTrade + 30 * HOUR) return exec / 2;
    return 1e9; // вдали от сделки любая покупка — у самого низа диапазона
  };

  const report = await readWallet({ sui: reader(), quoter, market: market(lofi), entryTiming }, recorded.address);

  const amountUsd = (712_007_602_100 / 1e9) * SUI_USD;
  const own = report.diagnoses.filter((d) => d.digest === DIGEST);
  expect(own.map((d) => d.kind)).toEqual(['thin_ice', 'fomo']);
  expect(own[0]!.costUsd).toBeCloseTo(amountUsd * (1 - Math.sqrt(before / after)), 6);
  expect(own[1]!.costUsd).toBeCloseTo(amountUsd / 2, 6);
  expect(report.diagnoses.filter((d) => d.kind === 'thin_ice')).toHaveLength(1);
  const others = report.diagnoses.filter((d) => d.digest !== DIGEST);
  expect(report.mistakesUsd).toBeCloseTo(amountUsd / 2 + others.reduce((s, d) => s + d.costUsd!, 0), 6);
  expect(report).toMatchObject({ address: recorded.address, thinIceNotMeasured: 6, pricesMissing: 5, positions: [], paperUsd: 0 });
  expect(report.unpriced).toHaveLength(balances.response.data.address.balances.nodes.length);
});

test('свечей нет — диагнозов нет, а не нули; источник лёг целиком — отчёта нет', async () => {
  const empty = { ...market(() => 1), candles: async () => [] };
  const quiet = await readWallet({ sui: reader(), quoter, market: empty, entryTiming }, recorded.address);
  expect(quiet).toMatchObject({ diagnoses: [], mistakesUsd: 0, pricesMissing: 44 });

  const fail = () => Promise.reject(new UpstreamError('GeckoTerminal не ответил'));
  const down = { ...market(() => 1), candles: fail, pools: fail };
  await expect(readWallet({ sui: reader(), quoter, market: down, entryTiming }, recorded.address))
    .rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' });
});

test('лимит источника кончился после первого ответа — тонкий лёд всё равно посчитан', async () => {
  const full = market(() => 1);
  const asked: string[] = [];
  const limited: MarketData = {
    ...full,
    candles: (pool, o) => {
      asked.push(`${pool} ${o.coinType}`);
      return asked.length === 1 ? full.candles(pool, o) : Promise.reject(new UpstreamError('429'));
    },
  };
  const report = await readWallet({ sui: reader(), quoter, market: limited, entryTiming }, recorded.address);
  expect(report.diagnoses.map((d) => [d.kind, d.digest])).toEqual([['thin_ice', DIGEST]]);
  expect(report.pricesMissing).toBeGreaterThan(0);
  // Лимит — на минуту: после отказа новых запросов нет, есть только те, что уже ушли вместе с отказавшим.
  expect(asked.length).toBeLessThanOrEqual(1 + MAX_CONCURRENT_QUOTES);
  expect(new Set(asked).size).toBe(asked.length);
});

test('не больше MAX_CONCURRENT_QUOTES запросов сразу; сделка с тонким льдом — первой и одна', async () => {
  const full = market(() => 1);
  let flying = 0;
  let peakFlying = 0;
  const before: string[] = [];
  const flyingAtStart: number[] = [];
  let firstDone = false;
  async function slow<T>(answer: () => Promise<T>): Promise<T> {
    peakFlying = Math.max(peakFlying, ++flying);
    if (!firstDone) flyingAtStart.push(flying);
    for (let i = 0; i < 100; i++) await null; // ответ в пути: остальные успевают уйти
    flying--;
    return answer();
  }
  await readWallet({
    sui: reader(), quoter, entryTiming,
    market: {
      ...full,
      pools: (coinType) => slow(() => full.pools(coinType)),
      candles: (pool, o) => {
        before.push(o.before!);
        return slow(() => full.candles(pool, o)).finally(() => { firstDone = true; });
      },
    },
  }, recorded.address);
  expect(peakFlying).toBeLessThanOrEqual(MAX_CONCURRENT_QUOTES);
  // Пулы SUI, затем свечи SUI для этой сделки: пока они в пути, других запросов нет.
  expect(flyingAtStart).toEqual([1, 1]);
  expect(before[0]).toBe(new Date(T + 24 * HOUR).toISOString());
});

test('источник отвечает медленно — свечи запрашиваем, пока не вышел бюджет, остальное считаем непроверенным', async () => {
  const full = market(() => 1);
  let calls = 0;
  const slow: MarketData = {
    ...full,
    candles: async (...a) => {
      calls++;
      vi.setSystemTime(Date.now() + 3_000);
      return full.candles(...a);
    },
  };
  const report = await readWallet({ sui: reader(), quoter, market: slow, entryTiming }, recorded.address);
  expect(calls).toBe(3);
  expect(report.pricesMissing).toBeGreaterThan(0);
});

// Синтетические сделки: ветки денег, которых нет в записанной истории. Одна покупка TOK трое суток назад.
const ME = '0xabc';
const SUI = `0x${'2'.padStart(64, '0')}::sui::SUI`;
const TOK = '0x7::tok::TOK';
const MID = '0x8::mid::MID';
const CETUS = '0x1eabed72c53feb3805120a081dc15963c204dc8d091542592abaf7a35689b2fb::pool::Pool';
const DECIMALS: Record<string, number> = { [SUI]: 9, [USDC.type]: 6, [TOK]: 6, [MID]: 6 };
const TRADE_HOUR = Date.parse(recorded.recordedAt) - (Date.parse(recorded.recordedAt) % HOUR) - 72 * HOUR;

/** sqrt Q64.64 для пула TOK/SUI по цене целого TOK в SUI. */
const sqrtOf = (price: number) => BigInt(Math.round(Math.sqrt(price * 10 ** (9 - 6)) * 2 ** 64)).toString();

/** Кошелёк без монет с одним обменом; pool — цены пула TOK/SUI в SUI до и после, без него пул не Cetus. `trades` — столько одинаковых обменов, каждый в своём пуле. */
function bought(spent: [string, number], received: number, pool?: [number, number], trades = 1): SuiReader {
  const change = (coin: string, units: number) =>
    ({ owner: { address: ME }, coinType: { repr: coin }, amount: String(units * 10 ** DECIMALS[coin]!) });
  const state = (price: number) => ({ asMoveObject: { contents: {
    type: { repr: `${CETUS}<${TOK},${SUI}>` }, price: { json: sqrtOf(price) },
  } } });
  const transactions = Array.from({ length: trades }, (_, i) => ({
    digest: `synthetic${i}`,
    effects: {
      status: 'SUCCESS',
      timestamp: new Date(TRADE_HOUR + HOUR / 2).toISOString(),
      balanceChanges: { pageInfo: { hasNextPage: false }, nodes: [change(spent[0], -spent[1]), change(TOK, received)] },
    },
  }));
  const details = (digest: string) => ({ effects: { objectChanges: {
    pageInfo: { hasNextPage: false },
    nodes: pool ? [{ address: `cetus-${digest}`, inputState: state(pool[0]), outputState: state(pool[1]) }] : [],
  } } });
  return {
    query: async (document: string) => document.includes('balances(')
      ? { checkpoint: { sequenceNumber: 1, timestamp: recorded.recordedAt }, address: null }
      : { transactions: { pageInfo: { hasPreviousPage: false }, nodes: transactions } },
    batch: async (items: unknown[]) =>
      items.map((item) => (typeof item === 'string' ? { symbol: 'X', decimals: DECIMALS[item] } : details((item as { digest: string }).digest))),
  } as unknown as SuiReader;
}

/** Добавляет ответ на запрос `transaction(digest)`: первый обмен из списка, отправитель — ME. */
function withTransaction(sui: SuiReader): SuiReader {
  return {
    ...sui,
    query: async <T>(document: string, variables?: Record<string, unknown>) => {
      if (!document.includes('transaction(digest')) return sui.query<T>(document, variables);
      const list = await sui.query<{ transactions: { nodes: { effects: object }[] } }>('list');
      const nodes = list.transactions.nodes as { digest?: string; effects: object }[];
      const node = nodes.find((n) => n.digest === variables?.digest) ?? nodes[0]!;
      return {
        checkpoint: { sequenceNumber: 1, timestamp: recorded.recordedAt },
        transaction: { ...node, sender: { address: ME }, effects: { ...node.effects, checkpoint: { sequenceNumber: 1 } } },
      } as T;
    },
  };
}

/** Покупка на пике: до сделки на 30% дешевле цены входа `before`, после — вдвое дешевле исполнения `exec`. */
const peak = (before: number, exec: number) => market((hour) => (hour < TRADE_HOUR ? before / 1.3 : exec / 2));

const costs = async (sui: SuiReader, source: MarketData) => {
  const report = await readWallet({ sui, quoter, market: source, entryTiming }, ME);
  return { ...report, byKind: Object.fromEntries(report.diagnoses.map((d) => [d.kind, d.costUsd])) };
};

test('не Cetus: FOMO по суммам сделки и свечам главного пула', async () => {
  // 10 SUI ($20) за 40 TOK — цена исполнения $0.5.
  const source = peak(0.5, 0.5);
  const asked: string[] = [];
  const report = await costs(bought([SUI, 10], 40), {
    ...source,
    pools: async () => [{ address: 'small', tvlUsd: 1 }, { address: 'main', tvlUsd: 100 }] as Pool[],
    candles: (pool, o) => {
      if (o.coinType === TOK) asked.push(pool);
      return source.candles(pool, o);
    },
  });
  expect(Object.keys(report.byKind)).toEqual(['fomo']);
  expect(report.byKind.fomo).toBeCloseTo(20 / 2, 6);
  expect(report.thinIceNotMeasured).toBe(1);
  expect(asked).toEqual(['main']);
});

test('свечи разных пулов запрашиваются по MAX_CONCURRENT_QUOTES сразу', async () => {
  const source = market(() => SUI_USD);
  let flying = 0;
  let peakFlying = 0;
  await costs(bought([SUI, 10], 40, [0.25, 0.2525], 2 * MAX_CONCURRENT_QUOTES), {
    ...source,
    candles: async (pool, o) => {
      peakFlying = Math.max(peakFlying, ++flying);
      for (let i = 0; i < 100; i++) await null;
      flying--;
      return source.candles(pool, o);
    },
  });
  expect(peakFlying).toBe(MAX_CONCURRENT_QUOTES);
});

test('после 429 новых запросов нет, даже если запрос в пути потом упал с другой ошибкой', async () => {
  const source = market(() => SUI_USD);
  let candles = 0;
  const pools: string[] = [];
  await costs(bought([SUI, 10], 40, [0.25, 0.2525], 2 * MAX_CONCURRENT_QUOTES), {
    ...source,
    pools: (coinType) => {
      pools.push(coinType);
      return source.pools(coinType);
    },
    candles: async (pool, o) => {
      const call = ++candles;
      if (call === 1) return source.candles(pool, o); // курс SUI для первой сделки
      for (let i = 0; i < (call === 2 ? 10 : 100); i++) await null;
      throw new UpstreamError(call === 2 ? '429' : 'HTTP 500');
    },
  });
  expect(candles).toBe(1 + MAX_CONCURRENT_QUOTES);
  expect(pools).toEqual([SUI]);
});

test('лимит: свечи FOMO не-Cetus покупки запрошены раньше тильта', async () => {
  // Свежим продаже и откупу нужен новый курс SUI, и нужен он только тильту.
  const source = peak(0.5, 0.5);
  const asked: string[] = [];
  const report = await costs(series(bought([SUI, 10], 40), ['sale', 70, 'sell'], ['rebuy', 70.2, 'buy']), {
    ...source,
    pools: async () => [{ address: 'main', tvlUsd: 1 }] as Pool[],
    candles: (pool, o) => {
      asked.push(o.coinType);
      return asked.length <= 2 ? source.candles(pool, o) : Promise.reject(new UpstreamError('429'));
    },
  });
  expect(asked).toEqual([SUI, TOK, SUI]);
  expect(report.byKind.fomo).toBeCloseTo(20 / 2, 6);
});

test('покупка за USDC через пул с SUI: сумма в USDC, цена пула — по курсу SUI', async () => {
  // Пул сдвинулся с 1 до 1.21 SUI: исполнение 1.1 SUI = $2.2.
  const report = await costs(bought([USDC.type, 220], 100, [1, 1.21]), peak(SUI_USD, 1.1 * SUI_USD));
  expect(report.byKind.thin_ice).toBeCloseTo(220 * (1 - 1 / 1.1), 6);
  expect(report.byKind.fomo).toBeCloseTo(220 / 2, 6);
});

test('маршрут через третью монету: сумма — по полученному и цене пула, а не по потраченному', async () => {
  const report = await costs(bought([MID, 999_999], 100, [1, 1.21]), peak(SUI_USD, 1.1 * SUI_USD));
  const amountUsd = 100 * 1.1 * SUI_USD;
  expect(report.byKind.thin_ice).toBeCloseTo(amountUsd * (1 - 1 / 1.1), 6);
  expect(report.byKind.fomo).toBeCloseTo(amountUsd / 2, 6);
});

test('переплата за пул: комиссия пула сделки против дешёвого пула пары', async () => {
  const pools = ([['cetus-synthetic0', 1], ['cheap', 0.25]] as const).map(([address, feePct]) =>
    ({ address, feePct, pair: 'TOK / SUI', tvlUsd: 50 }) as Pool);
  const report = await costs(bought([USDC.type, 220], 100, [1, 1.01]), { ...market(() => SUI_USD), pools: async () => pools });
  expect(report.byKind).toEqual({ overpaid_pool: (220 * 0.75) / 100 });
});

test('две сделки в разных пулах TOK/SUI — свечи SUI запрошены один раз и у главного пула', async () => {
  const source = market(() => SUI_USD);
  const asked: string[] = [];
  await costs(bought([USDC.type, 220], 100, [1, 1.01], 2), {
    ...source,
    pools: async () => [
      { address: 'small', tvlUsd: 1, volume24hUsd: 5 }, { address: 'main', tvlUsd: 100, volume24hUsd: 5 },
      { address: 'dead', tvlUsd: 1_000, volume24hUsd: 0 }, // крупнее всех, но без сделок: свечей у него нет
    ] as Pool[],
    candles: (pool, o) => {
      if (o.coinType === SUI) asked.push(pool);
      return source.candles(pool, o);
    },
  });
  expect(asked).toEqual(['main']);
});

test('пул с нечисловым оборотом не мешает выбрать главный', async () => {
  const source = market(() => SUI_USD);
  const asked: string[] = [];
  await costs(bought([USDC.type, 220], 100, [1, 1.01]), {
    ...source,
    pools: async () => [
      { address: 'dash', tvlUsd: 1_000, volume24hUsd: NaN }, // прочерк вместо числа в ответе источника
      { address: 'main', tvlUsd: 100, volume24hUsd: 5 },
    ] as Pool[],
    candles: (pool, o) => {
      if (o.coinType === SUI) asked.push(pool);
      return source.candles(pool, o);
    },
  });
  expect(asked).toEqual(['main']);
});

test('второй проход не оценивает сделку заново — старое окно свечей не заставляет запрашивать новое повторно', async () => {
  // Две покупки за SUI, между ними больше окна свечей: окно старой вытесняет окно новой.
  const reader = bought([SUI, 10], 40, [0.25, 0.2525], 2);
  const apart: SuiReader = {
    ...reader,
    query: async <T>(document: string, variables?: Record<string, unknown>) => {
      const data = await reader.query<{ transactions?: { nodes: { effects: { timestamp: string } }[] } }>(document, variables);
      const older = data.transactions?.nodes[0];
      if (older) older.effects.timestamp = new Date(TRADE_HOUR - (CANDLES_MAX + 48) * HOUR).toISOString();
      return data as T;
    },
  };
  const source = market(() => SUI_USD);
  let asked = 0;
  const report = await costs(apart, {
    ...source,
    pools: async () => [
      ...['cetus-synthetic0', 'cetus-synthetic1'].map((address) => ({ address, feePct: 1, pair: 'TOK / SUI', tvlUsd: 100 })),
      { address: 'cheap', feePct: 0.25, pair: 'TOK / SUI', tvlUsd: 50 },
    ] as Pool[],
    candles: (pool, o) => {
      if (o.coinType === SUI) asked++;
      return source.candles(pool, o);
    },
  });
  expect(report.diagnoses.filter((d) => d.kind === 'overpaid_pool')).toHaveLength(2);
  expect(asked).toBe(2);
});

test('отказ pools — переплата не проверена: сделки в pricesMissing, второго запроса нет', async () => {
  const asked: string[] = [];
  const report = await costs(bought([USDC.type, 220], 100, [1, 1.01], 2), {
    ...market(() => SUI_USD),
    pools: (coinType) => {
      asked.push(coinType);
      return Promise.reject(new UpstreamError('GeckoTerminal: HTTP 500'));
    },
  });
  expect(report.pricesMissing).toBe(2);
  expect(report.byKind).toEqual({});
  // Курс SUI и переплата по TOK — по одному запросу на монету.
  expect(asked.sort()).toEqual([SUI, TOK]);
});

test('не Cetus: detail разбора — movedPct null, свечи главного пула, комиссия неизвестна', async () => {
  const report = await readTrade({
    sui: withTransaction(bought([SUI, 10], 40)),
    quoter,
    market: { ...market(() => SUI_USD), pools: async () => [{ address: 'main', tvlUsd: 1 }] as Pool[] },
    entryTiming,
  }, 'synthetic0');
  expect(report!.detail).toMatchObject({ tokens: 40, priceUsd: 0.5, movedPct: null, poolFeePct: null });
  expect(report!.detail!.candles.length).toBeGreaterThan(0);
});

test('trades: все обмены, новые впереди; сумма — из прочитанного, новых запросов нет', async () => {
  const full = market(() => 1);
  const report = await readWallet({ sui: reader(), quoter, market: full, entryTiming }, recorded.address);
  const { readTrades } = await import('../../lib/wallet/history.ts');
  const history = await readTrades(reader(), recorded.address);
  expect(report.trades!.map((t) => t.digest)).toEqual(history.map((t) => t.digest).reverse());
  expect(report.trades!.some((t) => t.usd !== null)).toBe(true);

  // Свечей никто не дал: сумма есть только там, где оценка идёт в USDC (вторая монета сделки или пула).
  const none = await readWallet({ sui: reader(), quoter, market: { ...full, candles: async () => [] }, entryTiming }, recorded.address);
  expect(none.trades).toHaveLength(history.length);
  for (const t of none.trades!) {
    const trade = history.find((h) => h.digest === t.digest)!;
    if (trade.quote.coinType !== USDC.type && trade.price?.quoteType !== USDC.type) expect(t.usd).toBeNull();
  }
  const usdc = await costs(bought([USDC.type, 220], 100), { ...full, candles: async () => [] });
  expect(usdc.trades).toEqual([expect.objectContaining({ side: 'buy', symbol: 'X', usd: 220 })]);
});

test('сделке диагнозы цену не спрашивали — usd в trades null, запроса ради неё нет', async () => {
  // Свежая покупка не в Cetus: диагнозам цена не нужна.
  vi.setSystemTime(TRADE_HOUR + HOUR);
  const asked: string[] = [];
  const full = market(() => SUI_USD);
  const report = await costs(bought([SUI, 10], 40), { ...full, candles: (pool, o) => (asked.push(o.coinType), full.candles(pool, o)) });
  expect(asked).toEqual([]);
  expect(report.trades).toEqual([expect.objectContaining({ usd: null })]);
});

test('detail свежей покупки за USDC через пул с SUI: свечи только монеты сделки, отказ свечей SUI не мешает', async () => {
  vi.setSystemTime(TRADE_HOUR + HOUR);
  const source = market(() => SUI_USD);
  const asked: string[] = [];
  const report = await readTrade({
    sui: withTransaction(bought([USDC.type, 220], 100, [1, 1.21])),
    quoter,
    market: {
      ...source,
      pools: async () => [{ address: 'main', tvlUsd: 1 }] as Pool[],
      candles: (pool, o) => {
        asked.push(o.coinType);
        return o.coinType === SUI ? Promise.reject(new UpstreamError('429')) : source.candles(pool, o);
      },
    },
    entryTiming,
  }, 'synthetic0');
  expect(asked).toEqual([TOK]);
  expect(report!.detail!.priceUsd).toBeCloseTo(2.2, 6);
  expect(report!.detail!.movedPct).toBeCloseTo(21, 6);
  expect(report!.detail!.candles.length).toBeGreaterThan(0);
});

test('trades: сделка без оценки получает usd из окна, прочитанного для другой сделки, без запроса', async () => {
  // Покупка за SUI читает курс SUI; продажу часом позже диагнозы не оценивают.
  const buy = bought([SUI, 10], 40);
  type List = { transactions: { nodes: { digest: string; effects: { timestamp: string; balanceChanges: { nodes: { amount: string }[] } } }[] } };
  const withSale: SuiReader = {
    ...buy,
    query: async <T>(document: string, variables?: Record<string, unknown>) => {
      const data = await buy.query<List>(document, variables);
      const first = data.transactions?.nodes[0];
      if (first) {
        const sale = structuredClone(first);
        sale.digest = 'sale';
        sale.effects.timestamp = new Date(TRADE_HOUR + 1.5 * HOUR).toISOString();
        for (const change of sale.effects.balanceChanges.nodes) change.amount = String(-Number(change.amount));
        data.transactions.nodes.push(sale);
      }
      return data as T;
    },
  };
  const source = market(() => SUI_USD);
  const asked: string[] = [];
  const counted: MarketData = {
    ...source,
    pools: async () => [{ address: 'main', tvlUsd: 1 }] as Pool[],
    candles: (pool, o) => (asked.push(o.coinType), source.candles(pool, o)),
  };
  await costs(buy, counted);
  const withoutSale = asked.splice(0);
  const report = await costs(withSale, counted);
  expect(report.trades![0]).toMatchObject({ digest: 'sale', side: 'sell', usd: 20 });
  expect(asked).toEqual(withoutSale);
});

/** История из synthetic0 и его копий: digest, смещение в часах, продажа (знаки балансов наоборот) или покупка. */
function series(base: SuiReader, ...extra: [digest: string, hours: number, side: 'buy' | 'sell'][]): SuiReader {
  type Node = { digest: string; effects: { timestamp: string; balanceChanges: { nodes: { amount: string }[] } } };
  return {
    ...base,
    query: async <T>(document: string, variables?: Record<string, unknown>) => {
      const data = await base.query<{ transactions?: { nodes: Node[] } }>(document, variables);
      if (!data.transactions) return data as T;
      const first = data.transactions.nodes[0]!;
      // bought() отдаёт один и тот же массив на каждый запрос: собираем новый, а не дописываем в него.
      const copies = extra.map(([digest, hours, side]) => {
        const node = structuredClone(first);
        node.digest = digest;
        node.effects.timestamp = new Date(TRADE_HOUR + (hours + 0.5) * HOUR).toISOString();
        if (side === 'sell') for (const change of node.effects.balanceChanges.nodes) change.amount = String(-Number(change.amount));
        return node;
      });
      const nodes = [first, ...copies].sort((x, y) => x.effects.timestamp.localeCompare(y.effects.timestamp));
      return { transactions: { ...data.transactions, nodes } } as T;
    },
  };
}

const fees = (rival: number | null) => async () =>
  ([['cetus-synthetic0', 1], ['cetus-sale', 1], ['rival', rival]] as const).map(([address, feePct]) =>
    ({ address, feePct, pair: 'TOK / SUI', tvlUsd: 50 }) as Pool);
const flat = (): MarketData => ({ ...market(() => SUI_USD), pools: fees(1) });
const cetus = () => bought([USDC.type, 220], 100, [1, 1.01]);

test.each<[string, () => SuiReader, () => MarketData, boolean[], number?]>([
  ['полностью проверенная покупка', cetus, flat, [true]],
  ['покупка не из пула Cetus', () => bought([SUI, 10], 40), flat, [false]],
  ['покупка моложе суток', cetus, flat, [false], TRADE_HOUR + HOUR],
  ['покупка без свечей', cetus, () => ({ ...flat(), candles: async () => [] }), [false]],
  ['пул с неизвестной комиссией', cetus, () => ({ ...flat(), pools: fees(null) }), [false]],
  ['продажа', () => series(cetus(), ['sale', 1, 'sell']), flat, [true, true]],
  // Тильт не проверен только у покупки после закрытия без цены входа, не у самой продажи.
  ['покупка после продажи большего, чем куплено', () => series(cetus(), ['sale', -0.2, 'sell']), flat, [false, true]],
])('trades[].checked — то же, что пустой unchecked в разборе: %s', async (_name, sui, source, expected, now) => {
  if (now) vi.setSystemTime(now);
  const deps = { sui: withTransaction(sui()), quoter, market: source(), entryTiming };
  const { trades } = await readWallet(deps, ME);
  expect(trades!.map((t) => t.checked)).toEqual(expected);
  for (const t of trades!) expect((await readTrade(deps, t.digest))!.unchecked.length === 0).toBe(t.checked);
});
