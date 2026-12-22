import { readFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import type { AggregatorClient } from "@cetusprotocol/aggregator-sdk";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { explainHandler, schema } from "../../app/api/explain/handler.ts";
import { memoryStore, type Store } from "../../lib/cache.ts";
import { route } from "../../lib/http.ts";
import { RATE_AI_PER_MIN } from "../../lib/thresholds.ts";
import type { ExplainResponse } from "../../src/contracts/api.ts";
import type { MarketData, Quoter, TradeFeed } from "../../src/contracts/market.ts";
import type { SuiReader } from "../../src/contracts/sui.ts";

interface Exchange { request: { query: string }; response: { data: unknown } }
const lofi = JSON.parse(readFileSync("tests/fixtures/sui/rights/lofi.json", "utf8")) as { coinType: string; exchanges: Exchange[] };
const reply = readFileSync("tests/fixtures/anthropic/explain.json", "utf8");

// Rights are a mainnet recording; the curve needs only decimals and supply.
const sui = {
  async query(document: string) {
    if (/coinMetadata\(coinType: \$coin\) \{ decimals supply \}/.test(document)) {
      return { coinMetadata: { decimals: 9, supply: String(1_000_000_000n * 10n ** 9n) } };
    }
    const hit = lofi.exchanges.find((e) => e.request.query === document);
    if (!hit) throw new Error("unrecorded query");
    return hit.response.data;
  },
  async simulate() {
    return { ok: true, checkpoint: 1 };
  },
} as unknown as SuiReader;
// The trial sale passes: without it sellable is unknown and no coin has a safe amount.
const aggregator = { routerSwap: async ({ inputCoin }: { inputCoin: unknown }) => inputCoin } as unknown as AggregatorClient;

// Constant-product pool: 1,000,000 USDC against 10,000,000 coins.
const quoter: Quoter = {
  async quote(_from, to, amountIn) {
    const [usdc, coin] = [10n ** 12n, 10n ** 16n];
    const [x, y] = to === lofi.coinType ? [usdc, coin] : [coin, usdc];
    return { amountIn, amountOut: (y * amountIn) / (x + amountIn), feePct: 0, dexes: [], router: null, at: "2026-12-22T00:00:00Z" };
  },
};
// No pools: the first pool is unknown and clusters are not searched.
const market = { pools: async () => [], candles: async () => [], trades: async () => [] } as unknown as MarketData & TradeFeed;

const withKey = () => new Anthropic({ apiKey: "test", fetch: async () => new Response(reply, { headers: { "content-type": "application/json" } }) });
const noKey = () => new Anthropic({ apiKey: null, authToken: null, fetch: async () => { throw new Error("no key, no request"); } });

const handle = (deps: { ai?: () => Anthropic; quoter?: Quoter } = {}, store: Store = memoryStore()) => {
  const post = route(schema, explainHandler({ sui, quoter, market, aggregator, ai: withKey, ...deps }), { store });
  return async (input: object = {}) => {
    const body = JSON.stringify({ coinType: lofi.coinType, amountUsd: 1000, ...input });
    const response = await post(new Request("http://t/api/explain", { method: "POST", body }));
    return { status: response.status, body: (await response.json()) as ExplainResponse };
  };
};

// Exit with $1,000 on the curve grid of the pool above (analytically about $998, interpolation makes the difference).
const EXIT = "$997.87";

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

test("with AI the server inserts the values into the placeholders", async () => {
  const { status, body } = await handle()();
  expect(status).toBe(200);
  expect(body.by).toBe("ai");
  expect(body).toMatchObject({ level: "cracking", pricesAt: "2026-12-22T00:00:00Z" }); // the curve time, not the response time
  expect(body.text).toContain(`you would keep ${EXIT}.`);
});

test("without a key: template with the same numbers", async () => {
  const { status, body } = await handle({ ai: noKey })();
  expect(status).toBe(200);
  expect(body.by).toBe("template");
  expect(body.text).toContain(`If price returns to where it was before you bought, you keep: ${EXIT}.`);
  expect(body.text).toContain("Your amount: $1,000.00.");
});

/** Cluster report in the cache: a clean coin or a group with a supplyPct share. */
const seedClusters = (store: Store, supplyPct = 0, status = "ok") => store.set(`cache:clusters:${lofi.coinType}`, JSON.stringify({
  value: {
    check: { id: "clusters", status, title: "Linked wallets", detail: "", source: "Sui GraphQL" },
    clusters: supplyPct ? [{ kind: "linked", tokens: String(1_000_000n * 10n ** 9n), supplyPct }] : [],
    largestHolder: null, analysedWallets: 3, stamp: { source: "Sui GraphQL", at: "2026-12-22T00:00:00Z" },
  },
  at: new Date().toISOString(),
}), 600);

test.each([
  [149.6, "Ice holds up to: $149.00."],
  [20_000, "Ice holds at every amount we check, up to: $20,000.00."],
])("clean coin: ice_holds_usd %s is rounded down to a dollar, the grid edge is called an edge", async (ice, line) => {
  const store = memoryStore();
  await seedClusters(store);
  const post = handle({ ai: noKey }, store);
  await post();
  // The pool cannot produce such a number, so patch it in the curve that the first request cached.
  const key = `cache:curve:${lofi.coinType}:0`;
  const entry = JSON.parse((await store.get(key))!) as { value: { iceHoldsUsd: number } };
  entry.value.iceHoldsUsd = ice;
  await store.set(key, JSON.stringify(entry), 600);
  expect((await post()).body.text).toContain(line);
});

test.each([
  ["share of the linked group", 10, "ok"],
  ["clusters not checked", 0, "unknown"],
  ["danger in the checks", 0, "danger"],
])("no safe amount (%s): 'Ice holds up to' is not mentioned", async (_name, supplyPct, status) => {
  const store = memoryStore();
  await seedClusters(store, supplyPct, status);
  const { body } = await handle({ ai: noKey }, store)();
  expect(body.text).toContain(EXIT);
  expect(body.text).not.toContain("Ice holds up to");
});

test.each([["ok", true], ["unknown", false]])("cluster check %s: share of linked wallets in the text: %s", async (status, shown) => {
  const store = memoryStore();
  await seedClusters(store, 10, status);
  const { body } = await handle({ ai: noKey }, store)();
  expect(body.text.includes("Supply held by linked wallets: 10%.")).toBe(shown);
  if (!shown) expect(body.text).not.toContain("Supply held by linked wallets");
});

test.each([
  ["noticeable shares", 10, 54.44, "ok", ["linked wallets: 10%", "the creator: 54.44%"]],
  ["creator below the threshold", 10, 4.99, "ok", ["linked wallets: 10%"]],
  ["creator at the threshold", 10, 5, "ok", ["linked wallets: 10%", "the creator: 5%"]],
  ["shares round to zero", 0.004, 0.001, "ok", []],
  ["check not finished", 10, 54.44, "unknown", []],
])("shares in the facts (%s)", async (_name, linkedPct, creatorPct, status, shown) => {
  const store = memoryStore();
  const group = (kind: string, supplyPct: number) => ({ kind, tokens: String(1_000_000n * 10n ** 9n), supplyPct });
  await store.set(`cache:clusters:${lofi.coinType}`, JSON.stringify({
    value: {
      check: { id: "clusters", status, title: "Linked wallets", detail: "", source: "Sui GraphQL" },
      clusters: [group("linked", linkedPct), group("creator", creatorPct)],
      largestHolder: null, analysedWallets: 3, stamp: { source: "Sui GraphQL", at: "2026-12-22T00:00:00Z" },
    },
    at: new Date().toISOString(),
  }), 600);
  const { body } = await handle({ ai: noKey }, store)();
  expect([...body.text.matchAll(/Supply held by ([^:]+: [\d.]+%)/g)].map((match) => match[1])).toEqual(shown);
});

test("the AI limit is used up: template, not RATE_LIMITED", async () => {
  const ai = vi.fn(withKey);
  const post = handle({ ai });
  for (let i = 0; i < RATE_AI_PER_MIN; i++) await post();
  expect(await post()).toMatchObject({ status: 200, body: { by: "template", text: expect.stringContaining(EXIT) } });
  expect(ai).toHaveBeenCalledTimes(RATE_AI_PER_MIN);
});

test("clusters from the cache: the queue is in the facts, claims are compared with the checks", async () => {
  const store = memoryStore();
  const report = {
    check: { id: "clusters", status: "danger", title: "Linked wallets", detail: "", source: "Sui GraphQL" },
    clusters: [{ kind: "linked", tokens: String(1_000_000n * 10n ** 9n), supplyPct: 12.346 }],
    largestHolder: null, analysedWallets: 3, stamp: { source: "Sui GraphQL", at: "2026-12-22T00:00:00Z" },
  };
  await store.set(`cache:clusters:${lofi.coinType}`, JSON.stringify({ value: report, at: new Date().toISOString() }), 600);
  const claims = [{ quote: "no whales", type: "holders" }, { quote: "100x", type: "price_target" }];
  const { body } = await handle({ ai: noKey }, store)({ claims });
  expect(body.text).toContain("If linked wallets sell first, you keep: $");
  expect(body.text).toContain("Supply held by linked wallets: 12.35%.");
  expect(body.claims).toEqual([
    { quote: "no whales", status: "contradicted" },
    { quote: "100x", status: "not checkable" },
  ]);
});

test("no market: there is still an explanation, without exit figures", async () => {
  const { status, body } = await handle({ ai: noKey, quoter: { quote: async () => null } })();
  expect(status).toBe(200);
  expect(body.text).toContain("No way out: ");
  expect(body.text).not.toContain("If price returns");
  expect(body.pricesAt).toBeNull();
});

test("selling is impossible: no exit amounts in the template or in the AI answer", async () => {
  // Only the reverse sale of the 1 SUI probe fails: sellable=danger while the curve remains.
  const probe = (await quoter.quote("0x2::sui::SUI", lofi.coinType, 10n ** 9n))!.amountOut;
  const oneWay: Quoter = { quote: async (from, to, amountIn) => (amountIn === probe ? null : quoter.quote(from, to, amountIn)) };
  const { body } = await handle({ quoter: oneWay })();
  expect(body.by).toBe("template");
  expect(body.text).toContain("No way out: ");
  expect(body.text).toContain("Your amount: $1,000.00.");
  expect(body.text).not.toMatch(/you keep|Ice holds/i);
  expect(body.pricesAt).not.toBeNull(); // the curve is computed, the amounts are removed on purpose
});

test.each([
  { coinType: "SUI" }, { amountUsd: 0 }, { amountUsd: "1000" }, { claims: [{ quote: "x", type: "vibes" }] },
])("invalid input %j is INVALID_INPUT", async (input) => {
  expect(await handle()(input)).toMatchObject({ status: 400, body: { error: { code: "INVALID_INPUT" } } });
});
