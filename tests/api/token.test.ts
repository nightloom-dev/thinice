import { readFileSync } from "node:fs";
import type { AggregatorClient } from "@cetusprotocol/aggregator-sdk";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { schema } from "../../app/api/curve/handler.ts";
import { tokenHandler } from "../../app/api/token/handler.ts";
import { memoryStore } from "../../lib/cache.ts";
import { route } from "../../lib/http.ts";
import type { TokenResponse } from "../../src/contracts/api.ts";
import type { MarketData, Quoter } from "../../src/contracts/market.ts";
import type { SuiReader } from "../../src/contracts/sui.ts";

interface Exchange { request: { query: string }; response: { data: unknown } }
const read = (name: string) =>
  JSON.parse(readFileSync(`tests/fixtures/sui/rights/${name}.json`, "utf8")) as { coinType: string; exchanges: Exchange[] };

/** Записанные ответы mainnet на запросы readRights; незаписанный запрос — отказ источника. */
const recordedSui = (name: string): SuiReader => ({
  async query(document: string) {
    const hit = read(name).exchanges.find((e) => e.request.query === document);
    if (!hit) throw new Error("unrecorded query");
    return hit.response.data;
  },
}) as unknown as SuiReader;
const downSui = { query: async () => { throw new Error("down"); } } as unknown as SuiReader;

// Без маршрута checkSellable отвечает danger и до агрегатора не доходит.
const quoter: Quoter = { quote: async () => null };
const pool = { address: "0x1", dex: "cetus", pair: "LOFI / SUI", feePct: 0.25, tvlUsd: 100, volume24hUsd: 1, createdAt: "2025-01-01T00:00:00Z" };
const market = { pools: async () => [pool], candles: async () => [] } as unknown as MarketData;
const downMarket = { pools: async () => { throw new Error("down"); } } as unknown as MarketData;

const handle = (deps: { sui?: SuiReader; quoter?: Quoter; market?: MarketData } = {}) => {
  const get = route(
    schema,
    tokenHandler({ sui: recordedSui("lofi"), quoter, market, aggregator: {} as AggregatorClient, ...deps }),
    { store: memoryStore() },
  );
  return async (type = read("lofi").coinType) => {
    const response = await get(new Request(`http://t/api/token?type=${encodeURIComponent(type)}`));
    return { status: response.status, body: (await response.json()) as TokenResponse };
  };
};

const statuses = ({ rights, sellable, liquidity }: TokenResponse) =>
  [...rights.checks, sellable, liquidity.feeCheck].map((check) => check.status);

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test("все части на месте", async () => {
  const { status, body } = await handle()();
  expect(status).toBe(200);
  expect(statuses(body)).toEqual(["ok", "ok", "ok", "danger", "ok"]);
  expect(body.rights.token.symbol).toBe("LOFI");
});

test.each([
  ["права", { sui: downSui }, ["unknown", "unknown", "unknown", "danger", "ok"]],
  ["продаваемость", { quoter: { quote: async () => { throw new Error("down"); } } }, ["ok", "ok", "ok", "unknown", "ok"]],
  ["ликвидность", { market: downMarket }, ["ok", "ok", "ok", "danger", "unknown"]],
])("упали %s — остальное на месте", async (_name, deps, expected) => {
  const { status, body } = await handle(deps)();
  expect(status).toBe(200);
  expect(statuses(body)).toEqual(expected);
});

test("монеты нет — TOKEN_NOT_FOUND", async () => {
  const missing = read("missing");
  expect(await handle({ sui: recordedSui("missing") })(missing.coinType))
    .toMatchObject({ status: 404, body: { error: { code: "TOKEN_NOT_FOUND" } } });
});

test("повтор берётся из кэша, через 60 с считается заново", async () => {
  vi.useFakeTimers();
  const pools = vi.fn(market.pools);
  const get = handle({ market: { ...market, pools } });
  const first = await get();
  vi.advanceTimersByTime(59_000);
  expect(await get()).toEqual(first);
  expect(pools).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(2_000);
  await get();
  expect(pools).toHaveBeenCalledTimes(2);
});

test("неверный вход — INVALID_INPUT", async () => {
  expect(await handle()("SUI")).toMatchObject({ status: 400, body: { error: { code: "INVALID_INPUT" } } });
});

test("права не прочитались — decimals null, а не 0 (ADR-0018)", async () => {
  const { body } = await handle({ sui: downSui })();
  expect(body.rights.token.decimals).toBeNull();
});
