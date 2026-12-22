import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { schema, tradeHandler } from "../../app/api/trade/handler.ts";
import { memoryStore } from "../../lib/cache.ts";
import { route } from "../../lib/http.ts";
import { createSuiReader } from "../../lib/sui.ts";
import { readTrade } from "../../lib/wallet.ts";
import type { MarketData, Quoter } from "../../src/contracts/market.ts";
import type { SuiReader } from "../../src/contracts/sui.ts";
import type { TradeReport } from "../../src/contracts/wallet.ts";
import recorded from "../fixtures/sui/wallet/trade.json" with { type: "json" };

// The real analysis by default; only the cache TTL tests supply a ready report.
vi.mock("../../lib/wallet.ts", async (original) => {
  const real = await original<typeof import("../../lib/wallet.ts")>();
  return { ...real, readTrade: vi.fn(real.readTrade) };
});

// A LOFI buy that moved the pool by 5%: the sender's history is a mainnet recording.
const BUY = "Ebj7KS2cqgf5xjUp3dQci7qKVmoFxnvHCmX32ft1ekMk";
const market = {
  candles: async () => [],
  pools: async () => [],
  priceUsd: async () => ({}),
} as unknown as MarketData;
const unknownSui = {
  query: async () => ({ checkpoint: { sequenceNumber: 7, timestamp: recorded.recordedAt }, transaction: null }),
} as unknown as SuiReader;
const downSui = { query: async () => { throw new Error("down"); } } as unknown as SuiReader;

const handle = (sui: SuiReader) => {
  const get = route(schema, tradeHandler({ sui, quoter: {} as Quoter, market }), { store: memoryStore() });
  return async (digest: string = BUY) => {
    const response = await get(new Request(`http://t/api/trade?digest=${encodeURIComponent(digest)}`));
    return { status: response.status, body: (await response.json()) as TradeReport };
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

test("a digest gives the trade breakdown; with unchecked parts it is served from the cache for only 30 seconds", async () => {
  const sui = createSuiReader({ url: "http://sui.test" });
  const query = vi.spyOn(sui, "query");
  const get = handle(sui);
  const first = await get();
  expect(first).toMatchObject({ status: 200, body: { digest: BUY, swap: { symbol: "LOFI", side: "buy" } } });
  const calls = query.mock.calls.length;
  expect(first.body.unchecked.length).toBeGreaterThan(0);
  vi.advanceTimersByTime(29_000);
  expect(await get()).toEqual(first);
  expect(query.mock.calls.length).toBe(calls);
  vi.advanceTimersByTime(2_000);
  await get();
  expect(query.mock.calls.length).toBeGreaterThan(calls);
});

const candle = { at: recorded.recordedAt, open: 1, high: 1, low: 1, close: 1 };
const detail = { tokens: 1, priceUsd: 1, movedPct: null, poolFeePct: 0.25, candles: [candle] };
const sell = {
  digest: BUY, unchecked: [], diagnoses: [], swap: { symbol: "LOFI", side: "sell", usd: 1 }, detail,
} as unknown as TradeReport;

test.each<[string, TradeReport, number]>([
  ["full", sell, 300],
  ["not a swap", { ...sell, swap: null, detail: undefined }, 300],
  ["no candles", { ...sell, detail: { ...detail, candles: [] } }, 30],
  ["no detail", { ...sell, detail: undefined }, 30],
])("a report with empty unchecked, %s, stays in the cache for its TTL", async (_name, report, ttlSec) => {
  const read = vi.mocked(readTrade).mockClear().mockResolvedValueOnce(report).mockResolvedValueOnce(report);
  const get = handle(downSui);
  await get();
  vi.advanceTimersByTime((ttlSec - 1) * 1000);
  await get();
  expect(read).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(2_000);
  await get();
  expect(read).toHaveBeenCalledTimes(2);
});

test.each(["", "lofi", "a".repeat(42), "a".repeat(45), `0${"a".repeat(43)}`])(
  "the digest-like string %j is INVALID_INPUT, no network request", async (digest) => {
    expect(await handle(downSui)(digest)).toMatchObject({ status: 400, body: { error: { code: "INVALID_INPUT" } } });
  });

test("an unknown digest is INVALID_INPUT and is not cached", async () => {
  const query = vi.spyOn(unknownSui, "query");
  const get = handle(unknownSui);
  const missing = { status: 400, body: { error: { code: "INVALID_INPUT", message: "Transaction not found" } } };
  expect(await get()).toMatchObject(missing);
  expect(await get()).toMatchObject(missing);
  expect(query).toHaveBeenCalledTimes(2);
});

test("source failure is UPSTREAM_UNAVAILABLE", async () => {
  expect(await handle(downSui)()).toMatchObject({ status: 503, body: { error: { code: "UPSTREAM_UNAVAILABLE" } } });
});
