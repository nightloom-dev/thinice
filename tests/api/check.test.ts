import { readFileSync } from "node:fs";
import type { AggregatorClient } from "@cetusprotocol/aggregator-sdk";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { tokenHandler } from "../../app/api/token/handler.ts";
import { checkHandler, schema } from "../../app/api/v1/check/handler.ts";
import { memoryStore, type Store } from "../../lib/cache.ts";
import { route } from "../../lib/http.ts";
import { RATE_CHECKS_PER_MIN } from "../../lib/thresholds.ts";
import type { CheckResult } from "../../src/contracts/api.ts";
import type { MarketData, Quoter, TradeFeed } from "../../src/contracts/market.ts";
import type { SuiReader } from "../../src/contracts/sui.ts";

interface Exchange { request: { query: string }; response: { data: unknown } }
const lofi = JSON.parse(readFileSync("tests/fixtures/sui/rights/lofi.json", "utf8")) as { coinType: string; exchanges: Exchange[] };
const BUDGET_MS = 1_000; // срок в тесте свой: фейковые таймеры

// Права — запись mainnet; кривой нужны только decimals и supply.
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

// Пул с постоянным произведением: 1 000 000 USDC против 10 000 000 монет.
const quoter: Quoter = {
  async quote(_from, to, amountIn) {
    const [usdc, coin] = [10n ** 12n, 10n ** 16n];
    const [x, y] = to === lofi.coinType ? [usdc, coin] : [coin, usdc];
    return { amountIn, amountOut: (y * amountIn) / (x + amountIn), feePct: 0, dexes: [], router: null, at: "2026-12-22T00:00:00Z" };
  },
};
// Пулов нет — первый пул неизвестен, кластеры не ищутся.
const market = { pools: async () => [], candles: async () => [], trades: async () => [] } as unknown as MarketData & TradeFeed;

const handle = (
  deps: { market?: MarketData & TradeFeed; quoter?: Quoter } = {},
  store: Store = memoryStore(),
  keep: (search: Promise<unknown>) => void = () => {},
) => {
  const post = route(
    schema,
    checkHandler({ sui, quoter, market, aggregator: {} as AggregatorClient, ...deps }, BUDGET_MS, keep),
    { store },
  );
  return async (input: object = {}) => {
    const body = JSON.stringify({ coinType: lofi.coinType, amountUsd: 1000, ...input });
    const response = await post(new Request("http://t/api/v1/check", { method: "POST", body }));
    return { status: response.status, body: (await response.json()) as CheckResult };
  };
};

// 0.1% выпуска.
const PART = { tokens: String(1_000_000n * 10n ** 9n), supplyPct: 0.1 };

// Отчёт кластеров в кэше: по умолчанию PART у linked.
const withCluster = async (found: object = { clusters: [{ kind: "linked", ...PART }], largestHolder: null }) => {
  const store = memoryStore();
  const report = {
    check: { id: "clusters", status: "ok", title: "Linked wallets", detail: "", source: "Sui GraphQL" },
    ...found, analysedWallets: 3, stamp: { source: "Sui GraphQL", at: "2026-12-22T00:00:00Z" },
  };
  await store.set(`cache:clusters:${lofi.coinType}`, JSON.stringify({ value: report, at: new Date().toISOString() }), 600);
  return store;
};

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test("полный ответ", async () => {
  const { status, body } = await handle({}, await withCluster())();
  expect(status).toBe(200);
  expect(body).toMatchObject({ coinType: lofi.coinType, symbol: "LOFI", amountUsd: 1000 });
  expect(body.checks.map((check) => check.id)).toEqual(["mint", "freeze", "upgrade", "sellable", "clusters", "entry", "pool_fee"]);
  // Агрегатора нет — продаваемость unknown, поэтому не solid.
  expect(body.verdict).toBe("cracking");
  expect(body.exit.expectedUsd).toBeCloseTo(997.87, 1);
  expect(body.exit.bestUsd).toBeGreaterThanOrEqual(body.exit.expectedUsd);
  expect(body.exit.breakevenPct).toBeCloseTo((1000 / body.exit.expectedUsd - 1) * 100, 6);
  expect(body.iceHoldsUsd).toBeGreaterThan(1000);
  expect(body.queue).toMatchObject({ source: "cluster", supplyPct: 0.1 });
  expect(body.queue!.leftUsd).toBeLessThan(body.exit.expectedUsd);
  expect(body.checkpoint).toBeGreaterThan(0);
  expect(Date.parse(body.generatedAt)).not.toBeNaN();
});

test("linked нет — очередь за крупнейшим держателем", async () => {
  const { body } = await handle({}, await withCluster({ clusters: [], largestHolder: PART }))();
  expect(body.queue).toMatchObject({ source: "holder", supplyPct: 0.1 });
  expect(body.queue!.leftUsd).toBeLessThan(body.exit.expectedUsd);
});

test("кластеры не успели — ответ предварительный, без очереди", async () => {
  vi.useFakeTimers();
  // Права и пулы монеты уже в кэше token: молчит только источник кластеров.
  const store = memoryStore();
  await tokenHandler({ sui, quoter, market, aggregator: {} as AggregatorClient })({ type: lofi.coinType }, { store });
  let release = () => {};
  const held = new Promise<[]>((resolve) => { release = () => resolve([]); });
  const slow: MarketData & TradeFeed = { ...market, pools: () => held };
  const kept: Promise<unknown>[] = [];
  const pending = handle({ market: slow }, store, (search) => kept.push(search))();
  await vi.advanceTimersByTimeAsync(BUDGET_MS);
  const { status, body } = await pending;
  expect(status).toBe(200);
  expect(body.checks.find((check) => check.id === "clusters"))
    .toMatchObject({ status: "unknown", detail: expect.stringContaining("Preliminary") });
  expect(body.queue).toBeNull();
  expect(body.verdict).not.toBe("solid");
  // Поиск отдан в after(): после ответа он досчитывается.
  release();
  await expect(kept[0]).resolves.toMatchObject({ check: { id: "clusters" } });
});

test("нет рынка — NO_MARKET", async () => {
  expect(await handle({ quoter: { quote: async () => null } })()).toMatchObject({ status: 422, body: { error: { code: "NO_MARKET" } } });
});

test("лимит 30 проверок в минуту", async () => {
  const post = handle();
  for (let i = 0; i < RATE_CHECKS_PER_MIN; i++) expect((await post()).status).toBe(200);
  expect(await post()).toMatchObject({ status: 429, body: { error: { code: "RATE_LIMITED" } } });
});

test.each([{ coinType: "LOFI" }, { amountUsd: 0 }, { amountUsd: "1000" }, { amountUsd: 1e9 }])(
  "неверный вход %o — INVALID_INPUT",
  async (input) => {
    expect(await handle()(input)).toMatchObject({ status: 400, body: { error: { code: "INVALID_INPUT" } } });
  },
);
