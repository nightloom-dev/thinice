import { readFileSync } from "node:fs";
import type { AggregatorClient } from "@cetusprotocol/aggregator-sdk";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fullCalc } from "../../app/api/full.ts";
import { memoryStore } from "../../lib/cache.ts";
import type { MarketData, Quoter, TradeFeed } from "../../src/contracts/market.ts";
import type { SuiReader } from "../../src/contracts/sui.ts";

interface Exchange { request: { query: string }; response: { data: unknown } }
const lofi = JSON.parse(readFileSync("tests/fixtures/sui/rights/lofi.json", "utf8")) as { coinType: string; exchanges: Exchange[] };
const sui = {
  async query(document: string) {
    if (/coinMetadata\(coinType: \$coin\) \{ decimals supply \}/.test(document)) {
      return { coinMetadata: { decimals: 9, supply: String(1_000_000_000n * 10n ** 9n) } };
    }
    const hit = lofi.exchanges.find((e) => e.request.query === document);
    if (!hit) throw new Error("unrecorded query");
    return hit.response.data;
  },
  batch: async () => [],
} as unknown as SuiReader;
const quoter: Quoter = { quote: async () => null };

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("clusters did not finish in time: the verdict is preliminary and the search is handed off", async () => {
  // The cluster search is the first to ask for pools: hold it until release(), answer the others right away.
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  let hold = true;
  const market = {
    pools: async () => {
      if (hold) {
        hold = false;
        await held;
      }
      return [];
    },
    candles: async () => [],
  } as unknown as MarketData & TradeFeed;

  const pending = fullCalc(
    { sui, quoter, market, aggregator: {} as AggregatorClient }, { coinType: lofi.coinType, amountUsd: 1000 }, memoryStore(), 10_000,
  );
  await vi.advanceTimersByTimeAsync(10_000);
  const result = await pending;
  expect(result.clusters).toBeNull();
  expect(result.verdict.preliminary).toBe(true);
  expect(result.checks).toContainEqual(expect.objectContaining({
    id: "clusters", status: "unknown", detail: "Preliminary: still checking linked wallets",
  }));
  release();
  await expect(result.search).resolves.toMatchObject({ check: { id: "clusters" } });
});
