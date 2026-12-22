import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { entryTiming } from '../../lib/liquidity.ts';
import { UpstreamError } from '../../lib/market/retry.ts';
import { createSuiReader } from '../../lib/sui.ts';
import { readWallet } from '../../lib/wallet.ts';
import type { Candle, MarketData, Quoter } from '../../src/contracts/market.ts';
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
  expect(report.mistakesUsd).toBeCloseTo(amountUsd / 2 + others.reduce((s, d) => s + d.costUsd, 0), 6);
  expect(report).toMatchObject({ address: recorded.address, thinIceNotMeasured: 6, positions: [], paperUsd: 0 });
  expect(report.unpriced).toHaveLength(balances.response.data.address.balances.nodes.length);
});

test('свечей нет — диагнозов нет, а не нули; источник лёг целиком — отчёта нет', async () => {
  const empty = { ...market(() => 1), candles: async () => [] };
  const quiet = await readWallet({ sui: reader(), quoter, market: empty, entryTiming }, recorded.address);
  expect(quiet).toMatchObject({ diagnoses: [], mistakesUsd: 0 });

  const fail = () => Promise.reject(new UpstreamError('GeckoTerminal не ответил'));
  const down = { ...market(() => 1), candles: fail, pools: fail };
  await expect(readWallet({ sui: reader(), quoter, market: down, entryTiming }, recorded.address))
    .rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' });
});

test('лимит источника кончился после первого ответа — тонкий лёд всё равно посчитан', async () => {
  const full = market(() => 1);
  let left = 1;
  const limited: MarketData = {
    ...full,
    candles: (...a) => (left-- > 0 ? full.candles(...a) : Promise.reject(new UpstreamError('429'))),
  };
  const report = await readWallet({ sui: reader(), quoter, market: limited, entryTiming }, recorded.address);
  expect(report.diagnoses.map((d) => [d.kind, d.digest])).toEqual([['thin_ice', DIGEST]]);
});
