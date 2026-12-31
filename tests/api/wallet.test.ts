import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { liveSchema, liveWalletHandler, schema, walletHandler } from "../../app/api/wallet/handler.ts";
import { memoryStore } from "../../lib/cache.ts";
import { route } from "../../lib/http.ts";
import { createSuiReader } from "../../lib/sui.ts";
import type { MarketData, Quoter } from "../../src/contracts/market.ts";
import type { SuiReader } from "../../src/contracts/sui.ts";
import type { WalletLine, WalletReport } from "../../src/contracts/wallet.ts";
import recorded from "../fixtures/sui/wallet/history.json" with { type: "json" };

const checkpoint = { sequenceNumber: 7, timestamp: recorded.recordedAt };
const noBalances = { checkpoint, address: { balances: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } } };

/** The history is a mainnet recording (an unrecorded request fails), the balances are empty. */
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
// No candles: thin ice is computed from the pool and the trade's own prices, FOMO is not.
const market = {
  pools: async () => [],
  priceUsd: async () => ({}),
  candles: async (_pool: string, o: { before: string }) => {
    const at = new Date(Date.parse(o.before) - 25 * 3_600_000).toISOString();
    return [{ at, open: 2, high: 2, low: 2, close: 2 }];
  },
} as unknown as MarketData;

/** A wallet with 5 SUI, which cost $2 each and sell for $9. */
const oneCoin = {
  query: async (document: string) => document.includes("balances(")
    ? { checkpoint, address: { balances: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ coinType: { repr: "0x2::sui::SUI" }, totalBalance: "5000000000" }] } } }
    : emptySui.query(document),
  batch: async (items: unknown[]) => items.map(() => ({ symbol: "SUI", decimals: 9, supply: null })),
} as unknown as SuiReader;
const nine = { quote: async () => ({ amountOut: 9_000_000n }) } as unknown as Quoter;
const priced = { ...market, priceUsd: async () => ({ "0x2::sui::SUI": { usd: 2, volume24hUsd: null } }) } as unknown as MarketData;

/** The route as the screen asks it: in parts. */
const live = (sui: SuiReader, store = memoryStore()) => {
  const get = route(liveSchema, liveWalletHandler({ sui, quoter: nine, market: priced }), { store });
  return (query = "&live=1") => get(new Request(`http://t/api/wallet?address=${recorded.address}${query}`));
};
const lines = async (response: Response) => (await response.text()).trimEnd().split("\n").map((line) => JSON.parse(line) as WalletLine);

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

test("report: two amounts and a diagnosis; an incomplete one is served from the cache for only 30 seconds", async () => {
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

test("a complete report is served from the cache and computed again after 5 minutes", async () => {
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

test("a recalculation with a partial failure does not overwrite a more complete report of the same wallet", async () => {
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
  // The balance changed, so the previous report is no longer about this wallet.
  amount = "4000000000";
  vi.advanceTimersByTime(301_000);
  expect(await read()).toMatchObject({ paperUsd: 0, unpriced: [{ amount }] });
  // Prices are back: the complete report replaces the incomplete one.
  priced = true;
  vi.advanceTimersByTime(31_000);
  expect(await read()).toMatchObject({ paperUsd: 8, unpriced: [] });
  // A previous report older than a day is not kept.
  priced = false;
  vi.advanceTimersByTime(86_400_000);
  expect(await read()).toMatchObject({ paperUsd: 0, unpriced: [{ amount }] });
});

test("the wallet received a coin without a price: a fresh report with the coin in unpriced is returned", async () => {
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

test("a candle failure during a recalculation does not overwrite a report with checked trades", async () => {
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
  // Control: without a previous report the same failure shows up in pricesMissing.
  vi.advanceTimersByTime(86_400_000);
  expect((await read()).pricesMissing).toBeGreaterThan(first.pricesMissing);
});

test("live: a line for the coins, for each quote and for both sums, the last one is the report; then the cache has it whole", async () => {
  const get = live(oneCoin);
  const first = await get();
  expect([first.status, first.headers.get("content-type")]).toEqual([200, "application/x-ndjson"]);
  const said = await lines(first);
  expect(said.map((line) => Object.keys(line)[0])).toEqual(["coins", "position", "hand", "report"]);
  const [{ coins }, { position }, { hand }, { report }] = said as [{ coins: object[] }, { position: object }, { hand: object }, { report: WalletReport }];
  expect(report).toMatchObject({ address: recorded.address, paperUsd: 10, handUsd: 9, positions: [position], diagnoses: [], trades: [] });
  expect(report).toMatchObject(hand);
  expect(position).toMatchObject(coins[0]!);

  const again = await get();
  expect(again.headers.get("content-type")).toContain("application/json");
  expect(await again.json()).toEqual(report);
  expect(await (await get("")).json()).toEqual(report);
});

test("live: without `live` it is one JSON as before, another value is INVALID_INPUT", async () => {
  const plain = await live(oneCoin)("");
  expect(plain.headers.get("content-type")).toContain("application/json");
  expect(await plain.json()).toMatchObject({ paperUsd: 10, handUsd: 9 });
  expect((await live(oneCoin)("&live=2")).status).toBe(400);
});

test("live: a failure before the first part has its status, a later one is the last line", async () => {
  const before = await live(downSui)();
  expect([before.status, await before.json()]).toMatchObject([503, { error: { code: "UPSTREAM_UNAVAILABLE" } }]);
  const halfDown = {
    ...oneCoin,
    query: async (document: string) => { if (document.includes("balances(")) return oneCoin.query(document); throw new Error("down"); },
  } as unknown as SuiReader;
  const after = await live(halfDown)();
  expect(after.status).toBe(200);
  const said = await lines(after);
  expect(said.map((line) => Object.keys(line)[0])).toEqual(["coins", "position", "hand", "error"]);
  expect(said.at(-1)).toMatchObject({ error: { code: "UPSTREAM_UNAVAILABLE" } });
});

test("live: the page was closed midway: the report still gets into the cache", async () => {
  const get = live(oneCoin);
  await (await get()).body!.cancel();
  await vi.runAllTimersAsync();
  expect((await get()).headers.get("content-type")).toContain("application/json");
});

test("an empty wallet gives zeros, not an error", async () => {
  expect(await handle(emptySui)()).toMatchObject({
    status: 200,
    body: { paperUsd: 0, handUsd: 0, positions: [], unpriced: [], diagnoses: [], mistakesUsd: 0 },
  });
});

test("source failure is UPSTREAM_UNAVAILABLE", async () => {
  expect(await handle(downSui)()).toMatchObject({ status: 503, body: { error: { code: "UPSTREAM_UNAVAILABLE" } } });
});

test.each(["", "0x2", "lofi", `0x${"g".repeat(64)}`])("invalid address %j is INVALID_INPUT", async (address) => {
  expect(await handle(downSui)(address)).toMatchObject({ status: 400, body: { error: { code: "INVALID_INPUT" } } });
});

test("an address without 0x and in another case gives the same report and the same cache key", async () => {
  const sui = recordedSui();
  const query = vi.spyOn(sui, "query");
  const get = handle(sui);
  const first = await get();
  const calls = query.mock.calls.length;
  expect(await get(recorded.address.slice(2).toUpperCase())).toEqual(first);
  expect(query.mock.calls.length).toBe(calls);
});
