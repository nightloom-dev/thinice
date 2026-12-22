import type { AggregatorClient } from "@cetusprotocol/aggregator-sdk";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { stressHandler } from "../../app/api/stress/handler.ts";
import { tokenHandler } from "../../app/api/token/handler.ts";
import { checkHandler, schema } from "../../app/api/v1/check/handler.ts";
import { memoryStore, type Store } from "../../lib/cache.ts";
import { route } from "../../lib/http.ts";
import { CURVE_CACHE_TTL_SEC, RATE_CHECKS_PER_MIN } from "../../lib/thresholds.ts";
import type { CheckResult } from "../../src/contracts/api.ts";
import type { MarketData, Quoter, TradeFeed } from "../../src/contracts/market.ts";
import type { SuiReader } from "../../src/contracts/sui.ts";
import { lofi, market, quoter, sui } from "./fakes.ts";

const BUDGET_MS = 1_000; // the test uses its own deadline: fake timers

const handle = (
  deps: { market?: MarketData & TradeFeed; quoter?: Quoter; aggregator?: AggregatorClient; sui?: SuiReader } = {},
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

// 0.1% of supply.
const PART = { tokens: String(1_000_000n * 10n ** 9n), supplyPct: 0.1 };

// Cluster report in the cache: by default linked holds PART.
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

test("full response", async () => {
  const { status, body } = await handle({}, await withCluster())();
  expect(status).toBe(200);
  expect(body).toMatchObject({ coinType: lofi.coinType, symbol: "LOFI", amountUsd: 1000 });
  expect(body.checks.map((check) => check.id)).toEqual(["mint", "freeze", "upgrade", "sellable", "clusters", "entry", "pool_fee"]);
  // No aggregator, so sellable is unknown and the verdict is not solid.
  expect(body.verdict).toBe("cracking");
  expect(body.exit.expectedUsd).toBeCloseTo(997.87, 1);
  expect(body.exit.bestUsd).toBeGreaterThanOrEqual(body.exit.expectedUsd);
  expect(body.exit.breakevenPct).toBeCloseTo((1000 / body.exit.expectedUsd - 1) * 100, 6);
  expect(body.iceHoldsUsd).toBe(0); // sellability is not checked, so there is no safe amount
  expect(body.queue).toMatchObject({ source: "cluster", supplyPct: 0.1 });
  expect(body.queue!.leftUsd).toBeLessThan(body.exit.expectedUsd);
  expect(body.checkpoint).toBeGreaterThan(0);
  expect(Date.parse(body.generatedAt)).not.toBeNaN();
  expect(body.pricesAt).toBe("2026-12-22T00:00:00Z"); // the curve time, not the response time
});

// The trial sale passes: sellable is ok.
const simulating = { ...sui, simulate: async () => ({ ok: true, checkpoint: 1 }) } as unknown as SuiReader;
const aggregator = { routerSwap: async ({ inputCoin }: { inputCoin: unknown }) => inputCoin } as unknown as AggregatorClient;

test.each([
  ["all checks passed", 0.1, "ok", true],
  ["wallets not fully checked", 0.1, "unknown", false],
  ["danger in the checks", 0.1, "danger", false],
  ["large linked group", 40, "ok", false],
])("iceHoldsUsd (%s)", async (_name, supplyPct, status, holds) => {
  const store = await withCluster({
    check: { id: "clusters", status, title: "Linked wallets", detail: "", source: "Sui GraphQL" },
    clusters: [{ kind: "linked", ...PART, supplyPct }], largestHolder: null,
  });
  const { body } = await handle({ aggregator, sui: simulating }, store)();
  if (holds) expect(body.iceHoldsUsd).toBeGreaterThan(1000);
  else expect(body.iceHoldsUsd).toBe(0);
});

test("the curve is older than the cache TTL and Cetus is silent: pricesAt stays, generatedAt is the response time", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T10:00:00Z") });
  const store = await withCluster();
  const first = (await handle({}, store)()).body;
  vi.advanceTimersByTime((CURVE_CACHE_TTL_SEC + 30) * 1_000);
  const { status, body } = await handle({ quoter: { quote: async () => { throw new Error("down"); } } }, store)();
  expect(status).toBe(200);
  expect(body.pricesAt).toBe(first.pricesAt);
  expect(body.generatedAt).toBe("2026-12-22T10:01:00.000Z");
});

test("no linked group, so the queue is behind the largest holder", async () => {
  const { body } = await handle({}, await withCluster({ clusters: [], largestHolder: PART }))();
  expect(body.queue).toMatchObject({ source: "holder", supplyPct: 0.1 });
  expect(body.queue!.leftUsd).toBeLessThan(body.exit.expectedUsd);
});

test("the holder is beyond the grid and quotes failed: the response has the seller but no amount", async () => {
  // A holder outside the groups is always part of the grid; only one whose balance exceeds the share of its group can
  // go beyond it.
  const store = await withCluster({
    clusters: [{ kind: "creator", ...PART, wallets: ["0xa"] }],
    largestHolder: { address: "0xa", tokens: String(900_000_000n * 10n ** 9n), supplyPct: 90 },
  });
  await handle({}, store)(); // the curve and rights are cached, then the price source goes silent
  const { status, body } = await handle({ quoter: { quote: async () => { throw new Error("down"); } } }, store)();
  expect(status).toBe(200);
  expect(body.queue).toEqual({ source: "holder", supplyPct: 90, leftUsd: null });
});

test("the market cannot absorb that much: the verdict uses the upper bound, but the bound is not returned as an amount", async () => {
  // The router refuses sales above 20M coins, and the group holds 900M.
  const shallow: Quoter = { quote: async (from, to, amountIn) => (from === lofi.coinType && amountIn > 20_000_000n * 10n ** 9n ? null : quoter.quote(from, to, amountIn)) };
  const store = await withCluster({ clusters: [{ kind: "linked", tokens: String(900_000_000n * 10n ** 9n), supplyPct: 90 }], largestHolder: null });
  const { body } = await handle({ quoter: shallow }, store)();
  expect(body.queue).toEqual({ source: "cluster", supplyPct: 90, leftUsd: null });
  expect(body.verdict).toBe("broken");
});

test("neither a group nor a holder: queue is null", async () => {
  expect((await handle({}, await withCluster({ clusters: [], largestHolder: null }))()).body.queue).toBeNull();
});

test("a holder beyond the curve grid gets the same quote as /api/stress", async () => {
  // As in the test above, only a holder whose balance exceeds the share of its group goes beyond the grid.
  const store = await withCluster({
    clusters: [{ kind: "creator", ...PART, wallets: ["0xa"] }],
    largestHolder: { address: "0xa", tokens: String(900_000_000n * 10n ** 9n), supplyPct: 90 },
  });
  const stress = await stressHandler({ sui, quoter })(
    { coinType: lofi.coinType, amountUsd: 1000, x: { source: "holder" } }, { store });
  const { body } = await handle({}, store)();
  expect(stress.queueUsd).not.toBeNull();
  expect(body.queue).toEqual({ source: "holder", supplyPct: 90, leftUsd: stress.queueUsd });
});

test("clusters did not finish in time: the response is preliminary and has no queue", async () => {
  vi.useFakeTimers();
  // Rights and pools are already in the token cache: only the cluster source is silent.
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
  // The search was handed to after(), so it finishes after the response.
  release();
  await expect(kept[0]).resolves.toMatchObject({ check: { id: "clusters" } });
});

test("no market is NO_MARKET", async () => {
  expect(await handle({ quoter: { quote: async () => null } })()).toMatchObject({ status: 422, body: { error: { code: "NO_MARKET" } } });
});

test("limit of 30 checks per minute", async () => {
  const post = handle();
  for (let i = 0; i < RATE_CHECKS_PER_MIN; i++) expect((await post()).status).toBe(200);
  expect(await post()).toMatchObject({ status: 429, body: { error: { code: "RATE_LIMITED" } } });
});

test.each([{ coinType: "LOFI" }, { amountUsd: 0 }, { amountUsd: "1000" }, { amountUsd: 1e9 }])(
  "invalid input %o is INVALID_INPUT",
  async (input) => {
    expect(await handle()(input)).toMatchObject({ status: 400, body: { error: { code: "INVALID_INPUT" } } });
  },
);

test("wallets not fully checked: leftUsd behind the linked group is null", async () => {
  const store = await withCluster({
    check: { id: "clusters", status: "unknown", title: "Linked wallets", detail: "", source: "Sui GraphQL" },
    clusters: [{ kind: "linked", ...PART }], largestHolder: null,
  });
  expect((await handle({}, store)()).body.queue).toEqual({ source: "cluster", supplyPct: 0.1, leftUsd: null });
});

test("the linked group has sold everything, so the queue is behind the largest holder", async () => {
  const store = await withCluster({ clusters: [{ kind: "linked", wallets: [], tokens: "0", supplyPct: 0 }], largestHolder: PART });
  expect((await handle({}, store)()).body.queue).toMatchObject({ source: "holder", supplyPct: 0.1 });
});
