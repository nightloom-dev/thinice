import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { schema, walletHandler } from "../../app/api/wallet/handler.ts";
import { memoryStore } from "../../lib/cache.ts";
import { route } from "../../lib/http.ts";
import { createSuiReader } from "../../lib/sui.ts";
import type { MarketData, Quoter } from "../../src/contracts/market.ts";
import type { SuiReader } from "../../src/contracts/sui.ts";
import type { WalletReport } from "../../src/contracts/wallet.ts";
import recorded from "../fixtures/sui/wallet/history.json" with { type: "json" };

const checkpoint = { sequenceNumber: 7, timestamp: recorded.recordedAt };
const noBalances = { checkpoint, address: { balances: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } } };

/** История — из записи mainnet (незаписанный запрос — отказ), балансы пустые. */
function recordedSui(): SuiReader {
  const real = createSuiReader({ url: "http://sui.test" });
  return {
    ...real,
    query: async <T>(document: string, variables?: Record<string, unknown>) =>
      document.includes("balances(") ? (noBalances as T) : real.query<T>(document, variables),
  };
}
const emptySui = {
  query: async (document: string) => document.includes("balances(")
    ? noBalances
    : { transactions: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [] } },
  batch: async () => [],
} as unknown as SuiReader;
const downSui = { query: async () => { throw new Error("down"); } } as unknown as SuiReader;

const quoter: Quoter = { quote: async () => null };
// Свечей нет: тонкий лёд считается по пулу и своим ценам сделки, FOMO — нет.
const market = {
  pools: async () => [],
  priceUsd: async () => ({}),
  candles: async (_pool: string, o: { before: string }) => {
    const at = new Date(Date.parse(o.before) - 25 * 3_600_000).toISOString();
    return [{ at, open: 2, high: 2, low: 2, close: 2 }];
  },
} as unknown as MarketData;

const handle = (sui: SuiReader) => {
  const get = route(schema, walletHandler({ sui, quoter, market }), { store: memoryStore() });
  return async (address: string = recorded.address) => {
    const response = await get(new Request(`http://t/api/wallet?address=${address}`));
    return { status: response.status, body: (await response.json()) as WalletReport };
  };
};

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse(recorded.recordedAt) });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", async (_url: unknown, init: { body: string }) => {
    const { query, variables } = JSON.parse(init.body);
    const hit = recorded.responses.find((r) => r.query === query && JSON.stringify(r.variables) === JSON.stringify(variables));
    if (!hit) throw new Error("not recorded");
    return Response.json({ data: hit.data });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("отчёт: две суммы и диагноз; неполный повторяется из кэша только 30 секунд", async () => {
  const sui = recordedSui();
  const query = vi.spyOn(sui, "query");
  const get = handle(sui);
  const first = await get();
  expect(first.status).toBe(200);
  expect(first.body).toMatchObject({ address: recorded.address, paperUsd: 0, handUsd: 0 });
  expect(first.body.diagnoses.map((d) => d.kind)).toContain("thin_ice");
  expect(first.body.trades?.some((t) => !t.checked)).toBe(true);
  const calls = query.mock.calls.length;
  vi.advanceTimersByTime(29_000);
  expect(await get()).toEqual(first);
  expect(query.mock.calls.length).toBe(calls);
  vi.advanceTimersByTime(2_000);
  await get();
  expect(query.mock.calls.length).toBeGreaterThan(calls);
});

test("полный отчёт повторяется из кэша, через 5 минут считается заново", async () => {
  const query = vi.spyOn(emptySui, "query");
  const get = handle(emptySui);
  const first = await get();
  const calls = query.mock.calls.length;
  vi.advanceTimersByTime(299_000);
  expect(await get()).toEqual(first);
  expect(query.mock.calls.length).toBe(calls);
  vi.advanceTimersByTime(2_000);
  await get();
  expect(query.mock.calls.length).toBeGreaterThan(calls);
});

test("пересчёт с частичным отказом не затирает более полный отчёт того же кошелька", async () => {
  let amount = "5000000000";
  let priced = true;
  const sui = {
    query: async (document: string) => document.includes("balances(")
      ? { checkpoint, address: { balances: { pageInfo: { hasNextPage: false, endCursor: null },
          nodes: [{ coinType: { repr: "0x2::sui::SUI" }, totalBalance: amount }] } } }
      : emptySui.query(document),
    batch: async (items: unknown[]) => items.map(() => ({ symbol: "SUI", decimals: 9, supply: null })),
  } as unknown as SuiReader;
  const flaky = {
    ...market,
    priceUsd: async () => (priced ? { "0x2::sui::SUI": { usd: 2, volume24hUsd: null } } : {}),
  } as unknown as MarketData;
  const get = route(schema, walletHandler({ sui, quoter, market: flaky }), { store: memoryStore() });
  const read = async () => (await get(new Request(`http://t/api/wallet?address=${recorded.address}`))).json();

  const full = await read();
  expect(full).toMatchObject({ paperUsd: 10, unpriced: [] });
  priced = false;
  vi.advanceTimersByTime(301_000);
  expect(await read()).toEqual(full);
  // Баланс изменился — прошлый отчёт уже не про этот кошелёк.
  amount = "4000000000";
  vi.advanceTimersByTime(301_000);
  expect(await read()).toMatchObject({ paperUsd: 0, unpriced: [{ amount }] });
  // Цены вернулись — неполный заменяется полным.
  priced = true;
  vi.advanceTimersByTime(31_000);
  expect(await read()).toMatchObject({ paperUsd: 8, unpriced: [] });
  // Прошлый отчёт старше суток не держим.
  priced = false;
  vi.advanceTimersByTime(86_400_000);
  expect(await read()).toMatchObject({ paperUsd: 0, unpriced: [{ amount }] });
});

test("к кошельку пришла монета без цены — отдаётся свежий отчёт с ней в unpriced", async () => {
  const node = (coinType: string) => ({ coinType: { repr: coinType }, totalBalance: "5000000000" });
  const nodes = [node("0x2::sui::SUI")];
  const sui = {
    query: async (document: string) => document.includes("balances(")
      ? { checkpoint, address: { balances: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } } }
      : emptySui.query(document),
    batch: async (items: unknown[]) => items.map(() => ({ symbol: "X", decimals: 9, supply: null })),
  } as unknown as SuiReader;
  const priced = { ...market, priceUsd: async () => ({ "0x2::sui::SUI": { usd: 2, volume24hUsd: null } }) };
  const get = route(schema, walletHandler({ sui, quoter, market: priced as unknown as MarketData }), { store: memoryStore() });
  const read = async () => (await get(new Request(`http://t/api/wallet?address=${recorded.address}`))).json();

  expect(await read()).toMatchObject({ paperUsd: 10, unpriced: [] });
  nodes.push(node("0x5::spam::SPAM"));
  vi.advanceTimersByTime(301_000);
  expect(await read()).toMatchObject({ paperUsd: 10, unpriced: [{ coinType: "0x5::spam::SPAM" }] });
});

test("отказ свечей при пересчёте не затирает отчёт с проверенными сделками", async () => {
  let down = false;
  const flaky = {
    ...market,
    candles: async (...args: Parameters<MarketData["candles"]>) => {
      if (down) throw new Error("down");
      return market.candles(...args);
    },
  } as MarketData;
  const get = route(schema, walletHandler({ sui: recordedSui(), quoter, market: flaky }), { store: memoryStore() });
  const read = async () =>
    (await (await get(new Request(`http://t/api/wallet?address=${recorded.address}`))).json()) as WalletReport;

  const first = await read();
  down = true;
  vi.advanceTimersByTime(31_000);
  expect(await read()).toEqual(first);
  // Контроль: без прошлого отчёта тот же отказ виден в pricesMissing.
  vi.advanceTimersByTime(86_400_000);
  expect((await read()).pricesMissing).toBeGreaterThan(first.pricesMissing);
});

test("пустой кошелёк — нули, а не ошибка", async () => {
  expect(await handle(emptySui)()).toMatchObject({
    status: 200,
    body: { paperUsd: 0, handUsd: 0, positions: [], unpriced: [], diagnoses: [], mistakesUsd: 0 },
  });
});

test("отказ источника — UPSTREAM_UNAVAILABLE", async () => {
  expect(await handle(downSui)()).toMatchObject({ status: 503, body: { error: { code: "UPSTREAM_UNAVAILABLE" } } });
});

test.each(["", "0x2", "lofi", `0x${"g".repeat(64)}`])("неверный адрес %j — INVALID_INPUT", async (address) => {
  expect(await handle(downSui)(address)).toMatchObject({ status: 400, body: { error: { code: "INVALID_INPUT" } } });
});

test("адрес без 0x и в другом регистре — тот же отчёт и тот же ключ кэша", async () => {
  const sui = recordedSui();
  const query = vi.spyOn(sui, "query");
  const get = handle(sui);
  const first = await get();
  const calls = query.mock.calls.length;
  expect(await get(recorded.address.slice(2).toUpperCase())).toEqual(first);
  expect(query.mock.calls.length).toBe(calls);
});
