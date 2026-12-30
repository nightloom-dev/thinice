import { readFileSync } from "node:fs";
import type { AggregatorClient } from "@cetusprotocol/aggregator-sdk";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { schema, verdictHandler } from "../../app/api/verdict/handler.ts";
import { memoryStore, type Store } from "../../lib/cache.ts";
import { readCard } from "../../lib/card.ts";
import { route } from "../../lib/http.ts";
import type { MarketData, Quoter, TradeFeed } from "../../src/contracts/market.ts";
import type { SuiReader } from "../../src/contracts/sui.ts";

interface Exchange { request: { query: string }; response: { data: unknown } }
const { coinType, exchanges } = JSON.parse(readFileSync("tests/fixtures/sui/rights/lofi.json", "utf8")) as {
  coinType: string; exchanges: Exchange[];
};

const METADATA_QUERY = /coinMetadata\(coinType: \$coin\) \{ decimals supply \}/;

/** Recorded mainnet responses for readRights plus the short metadata request of the curve. */
const lofi = {
  async query(document: string) {
    if (METADATA_QUERY.test(document)) {
      return { coinMetadata: { decimals: 9, supply: String(10n ** 18n) } };
    }
    const hit = exchanges.find((e) => e.request.query === document);
    if (!hit) throw new Error("unrecorded query");
    return hit.response.data;
  },
} as unknown as SuiReader;
// Only rights fail: the metadata for the curve is readable and prices exist.
const noRights = {
  async query(document: string) {
    if (METADATA_QUERY.test(document)) return lofi.query(document);
    throw new Error("down");
  },
} as unknown as SuiReader;

// Constant-product pool: 1,000,000 USDC against 10,000,000 coins.
const amm: Quoter = {
  async quote(_from, to, amountIn) {
    const [usdc, coin] = [10n ** 12n, 10n ** 16n];
    const [x, y] = to === coinType ? [usdc, coin] : [coin, usdc];
    return { amountIn, amountOut: (y * amountIn) / (x + amountIn), feePct: 0, dexes: [], router: null, at: "2026-12-22T00:00:00Z" };
  },
};
const market = { pools: async () => [], candles: async () => [], trades: async () => [] } as unknown as MarketData & TradeFeed;

const cluster = (id: string, supplyPct: number, coins: bigint) =>
  ({ id, kind: "linked", wallets: [], links: [], tokens: String(coins * 10n ** 9n), supplyPct, netChange24h: "0", valueUsd: null });
const report = {
  check: { id: "clusters", status: "warn", title: "Linked wallets", detail: "", source: "Sui GraphQL" },
  clusters: [cluster("a", 8, 3_000_000n), cluster("b", 1, 500_000n)],
  largestHolder: null, analysedWallets: 10, stamp: { source: "Sui GraphQL", at: "2026-12-22T00:00:00Z" },
};

async function setup(sui: SuiReader = lofi, clusters: object = report, aggregator = {} as AggregatorClient) {
  const store: Store = memoryStore();
  await store.set(`cache:clusters:${coinType}`, JSON.stringify({ value: clusters, at: new Date().toISOString() }), 600);
  const post = route(schema, verdictHandler({ sui, quoter: amm, market, aggregator }), { store });
  const send = async (body: object = {}) => {
    const response = await post(new Request("http://t/api/verdict", {
      method: "POST", body: JSON.stringify({ coinType, amountUsd: 1000, ...body }),
    }));
    return { status: response.status, body: (await response.json()) as { id: string; error?: { code: string } } };
  };
  return { store, send };
}

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test("a snapshot with the server's numbers is stored for 90 days and does not change", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T10:00:00Z") });
  const { store, send } = await setup();
  const { status, body } = await send();
  expect(status).toBe(200);
  const card = (await readCard(body.id, store))!;
  expect(card).toMatchObject({ id: body.id, coinType, symbol: "LOFI", amountUsd: 1000, createdAt: "2026-12-22T10:00:00.000Z" });
  expect(card.checkpoint).toBeGreaterThan(0);
  // $1,000 into a 1M/10M pool and back loses almost nothing; after a 3M coin cluster noticeably less is left.
  expect(card.returnedUsd).toBeGreaterThan(990);
  expect(card.returnedUsd).toBeLessThanOrEqual(1000);
  expect(card.queueUsd).toBeLessThan(700);
  expect(card.iceHoldsUsd).toBeGreaterThan(1000);
  expect(card.verdict.level).not.toBe("solid");

  vi.advanceTimersByTime(3_600_000);
  const second = await send({ amountUsd: 2000 });
  expect(second.body.id).not.toBe(body.id);
  expect(await readCard(body.id, store)).toEqual(card);

  vi.advanceTimersByTime(90 * 86_400_000);
  expect(await readCard(body.id, store)).toBeNull();
});

test("a LOFI card also stores the amount after 1% of supply is sold", async () => {
  const { store, send } = await setup();
  const { returnedUsd, supplyUsd, queueUsd } = (await readCard((await send()).body.id, store))!;
  // 10M of the 1B supply against a 10M pool: more than the 3M coin cluster sells, so less is left.
  expect(supplyUsd).toBeGreaterThan(0);
  expect(supplyUsd).toBeLessThan(queueUsd!);
  expect(queueUsd).toBeLessThan(returnedUsd);
});

test("x in the request is INVALID_INPUT, the queue source cannot be chosen", async () => {
  const { send } = await setup();
  for (const x of [{ source: "cluster" }, { source: "holder" }, { source: "preset", supplyPct: 0.2 }, null]) {
    expect(await send({ x })).toMatchObject({ status: 400, body: { error: { code: "INVALID_INPUT" } } });
  }
});

test("the queue follows the largest linked group even if creator is bigger; with only creator there is no queue", async () => {
  const creator = { ...cluster("team", 9, 9_000_000n), kind: "creator" };
  const queueOf = async (clusters: object[]) => {
    const { store, send } = await setup(lofi, { ...report, clusters });
    return (await readCard((await send()).body.id, store))!.queueUsd;
  };
  // The top of the curve grid depends on the sum of all groups, so interpolation shifts by a few percent. A queue
  // behind creator would give half as much.
  const linked = await queueOf(report.clusters);
  expect(Math.abs((await queueOf([creator, ...report.clusters]))! / linked! - 1)).toBeLessThan(0.05);
  expect(await queueOf([creator])).toBeNull();
});

test("safe: rights and wallets decide whether a safe amount exists; when only the amount is the problem, there is no field", async () => {
  // The trial sale passes: without it sellable is unknown.
  const sellable = { ...lofi, simulate: async () => ({ ok: true, checkpoint: 1 }) } as unknown as SuiReader;
  const router = { routerSwap: async ({ inputCoin }: { inputCoin: unknown }) => inputCoin } as unknown as AggregatorClient;
  const cardOf = async (clusters: object, amountUsd = 1000) => {
    const { store, send } = await setup(sellable, clusters, router);
    return (await readCard((await send({ amountUsd })).body.id, store))!;
  };
  const check = (status: string) => ({ ...report.check, status });
  expect((await cardOf({ ...report, check: check("danger") })).safe).toBe("none");
  expect((await cardOf({ ...report, check: check("unknown"), clusters: [] })).safe).toBe("unknown");
  // A clean coin, only the amount is too big: the verdict is not solid but a smaller amount is safe.
  const clean = await cardOf({ ...report, check: check("ok"), clusters: [] }, 20_000);
  expect(clean.verdict.level).not.toBe("solid");
  expect(clean).not.toHaveProperty("safe");
});

test("the cached curve is older than the card: pricesAt is the curve time, createdAt is the issue time", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T10:00:00Z") });
  const { store, send } = await setup();
  const issue = async () => (await readCard((await send()).body.id, store))!;
  const first = await issue();
  vi.advanceTimersByTime(20_000); // the curve is still cached
  const second = await issue();
  expect(second.createdAt).toBe("2026-12-22T10:00:20.000Z");
  expect(second.pricesAt).toBe(first.pricesAt);
  expect(second.pricesAt).not.toBe(second.createdAt);
});

test("no card gives null", async () => {
  expect(await readCard("nope", memoryStore())).toBeNull();
});

test.each([
  ["number from the client", { returnedUsd: 999 }],
  ["amount below the grid", { amountUsd: 1 }],
  ["amount above the grid", { amountUsd: 50_000 }],
  ["not a coin type", { coinType: "LOFI" }],
])("%s — INVALID_INPUT", async (_name, body) => {
  const { send } = await setup();
  expect(await send(body)).toMatchObject({ status: 400, body: { error: { code: "INVALID_INPUT" } } });
});

test("rights could not be read, so the card is not issued", async () => {
  const { send } = await setup(noRights);
  expect(await send()).toMatchObject({ status: 503, body: { error: { code: "UPSTREAM_UNAVAILABLE" } } });
});

test("Redis did not save it, so the id is not returned", async () => {
  const { store, send } = await setup();
  const set = store.set.bind(store);
  store.set = (key, value, ttl) => (key.startsWith("card:") ? Promise.reject(new Error("down")) : set(key, value, ttl));
  expect(await send()).toMatchObject({ status: 503 });
});

test("wallets are not fully checked: no amount behind the found part of the group, and the verdict is no softer", async () => {
  const cardOf = async (status: string) => {
    const { store, send } = await setup(lofi, { ...report, check: { ...report.check, status } });
    return (await readCard((await send()).body.id, store))!;
  };
  const full = await cardOf("warn");
  const partial = await cardOf("unknown");
  expect(full.queueUsd).not.toBeNull();
  expect(partial.queueUsd).toBeNull();
  expect(partial.verdict.level).toBe(full.verdict.level);
  // The queue loss is the main reason: it has no amount behind a part of the group either.
  expect(full.verdict.reason).toMatchObject({ checkId: "queue", lossUsd: expect.any(Number) });
  expect(partial.verdict.reason).toMatchObject({ checkId: "queue", lossUsd: null });
  expect(partial.verdict.reason.text).not.toContain("$");
});

test("the largest linked group has sold everything, so there is no queue behind it", async () => {
  const { store, send } = await setup(lofi, { ...report, clusters: [cluster("a", 0, 0n)] });
  const card = (await readCard((await send()).body.id, store))!;
  expect(card.queueUsd).toBeNull();
  expect(card.verdict.reason.checkId).not.toBe("queue");
});
