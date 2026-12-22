import { expect, test } from "vitest";
import { schema, stressHandler } from "../../app/api/stress/handler.ts";
import { memoryStore } from "../../lib/cache.ts";
import { route } from "../../lib/http.ts";
import type { QueueSource, StressResponse } from "../../src/contracts/api.ts";
import type { Quoter } from "../../src/contracts/market.ts";
import type { SuiReader } from "../../src/contracts/sui.ts";

const TYPE = `0x${"0".repeat(63)}2::test::TEST`;
const AT = "2026-12-22T00:00:00Z";
const COIN = 10n ** 9n;
const SUPPLY = 1_000_000_000n * COIN;

const sui = (metadata: { supply: string | null } | null = { supply: String(SUPPLY) }) =>
  ({ query: async () => ({ coinMetadata: metadata }) }) as unknown as SuiReader;

// Constant-product pool without a fee: 1,000,000 USDC against 10,000,000 coins.
const USDC_RAW = 10n ** 12n;
const COIN_RAW = 10_000_000n * COIN;
const out = (to: string, amountIn: bigint) => {
  const [x, y] = to === TYPE ? [USDC_RAW, COIN_RAW] : [COIN_RAW, USDC_RAW];
  return (y * amountIn) / (x + amountIn);
};
const pool: Quoter = {
  quote: async (_from, to, amountIn) =>
    ({ amountIn, amountOut: out(to, amountIn), feePct: 0, dexes: [], router: null, at: AT }),
};

// X differs for every source: the 50M coins of the cluster are far beyond the curve grid.
const REPORT = {
  // creator is the largest of all: it is not used without clusterId.
  clusters: [
    { id: "team", kind: "creator", tokens: String(90_000_000n * COIN) },
    { id: "big", kind: "linked", tokens: String(50_000_000n * COIN) },
    { id: "small", kind: "linked", tokens: String(3_000_000n * COIN) },
  ],
  largestHolder: { tokens: String(7_000_000n * COIN) },
};

async function post(
  x: unknown,
  { report = REPORT as object | null, metadata = sui(), quoter = pool, body = {} as object } = {},
) {
  const store = memoryStore();
  if (report) await store.set(`cache:clusters:${TYPE}`, JSON.stringify({ value: report, at: AT }), 600);
  const handle = route(schema, stressHandler({ sui: metadata, quoter }), { store });
  const request = { coinType: "0x2::test::TEST", amountUsd: 1_000, x, ...body };
  const response = await handle(new Request("http://t/api/stress", { method: "POST", body: JSON.stringify(request) }));
  return { status: response.status, body: (await response.json()) as StressResponse };
}

// The same numbers directly from the pool.
const q = out(TYPE, 1_000_000_000n);
const usd = (tokens: bigint) => Number(out("usdc", tokens)) / 1e6;
const queue = (x: bigint) => usd(x + q) - usd(x);

test.each<[string, QueueSource, bigint]>([
  ["largest linked although creator is larger", { source: "cluster" }, 50_000_000n],
  ["creator by id", { source: "cluster", clusterId: "team" }, 90_000_000n],
  ["cluster by id", { source: "cluster", clusterId: "small" }, 3_000_000n],
  ["largest holder", { source: "holder" }, 7_000_000n],
  ["0.2% of supply", { source: "preset", supplyPct: 0.2 }, 2_000_000n],
  ["0.5% of supply", { source: "preset", supplyPct: 0.5 }, 5_000_000n],
  ["1% of supply", { source: "preset", supplyPct: 1 }, 10_000_000n],
])("%s: exact S(Q) and S(X + Q) − S(X)", async (_name, x, tokens) => {
  const { status, body } = await post(x);
  expect(status).toBe(200);
  expect(body).toEqual({
    returnedUsd: usd(q),
    queueUsd: queue(tokens * COIN),
    stamp: { source: "Cetus Aggregator", at: AT },
  });
});

test.each<[string, unknown, object | null]>([
  ["no cluster report", { source: "cluster" }, null],
  ["no clusters found", { source: "cluster" }, { clusters: [], largestHolder: null }],
  ["only creator exists", { source: "cluster" }, { clusters: [{ id: "team", kind: "creator", tokens: "1" }], largestHolder: null }],
  ["no cluster with this id", { source: "cluster", clusterId: "gone" }, REPORT],
  ["holder unknown", { source: "holder" }, { clusters: [], largestHolder: null }],
])("%s is INVALID_INPUT with an explanation", async (_name, x, report) => {
  expect(await post(x, { report })).toMatchObject({
    status: 400,
    body: { error: { code: "INVALID_INPUT", message: expect.stringMatching(/cluster|holder/i) } },
  });
});

test("supply unknown: the queue is null, the main figure stays", async () => {
  const { body } = await post({ source: "preset", supplyPct: 1 }, { metadata: sui({ supply: null }) });
  expect(body).toMatchObject({ returnedUsd: usd(q), queueUsd: null });
});

test("GraphQL failed: the queue is null, the main figure stays", async () => {
  const metadata = { query: async () => Promise.reject(new Error("graphql down")) } as unknown as SuiReader;
  const { status, body } = await post({ source: "preset", supplyPct: 1 }, { metadata });
  expect(status).toBe(200);
  expect(body).toMatchObject({ returnedUsd: usd(q), queueUsd: null });
});

test.each([
  ["S(X)", 7_000_000n * COIN],
  ["S(X + Q)", 7_000_000n * COIN + q],
])("the %s quote failed: the queue is null, the main figure stays", async (_name, failing) => {
  const quoter: Quoter = {
    quote: async (from, to, amount) => {
      if (from === TYPE && amount === failing) throw new Error("cetus down");
      return pool.quote(from, to, amount);
    },
  };
  const { status, body } = await post({ source: "holder" }, { quoter });
  expect(status).toBe(200);
  expect(body).toMatchObject({ returnedUsd: usd(q), queueUsd: null });
});

test("no sell route: both figures are null", async () => {
  const quoter: Quoter = { quote: async (from, to, amount) => (from === TYPE ? null : pool.quote(from, to, amount)) };
  const { body } = await post({ source: "holder" }, { quoter });
  expect(body).toMatchObject({ returnedUsd: null, queueUsd: null });
});

test("cannot buy: NO_MARKET", async () => {
  const quoter: Quoter = { quote: async () => null };
  expect(await post({ source: "holder" }, { quoter })).toMatchObject({ status: 422, body: { error: { code: "NO_MARKET" } } });
});

test("no such coin: TOKEN_NOT_FOUND", async () => {
  expect(await post({ source: "preset", supplyPct: 1 }, { metadata: sui(null) }))
    .toMatchObject({ status: 404, body: { error: { code: "TOKEN_NOT_FOUND" } } });
});

test.each<[string, object]>([
  ["coin", { coinType: "SUI" }],
  ["zero amount", { amountUsd: 0 }],
  ["amount as a string", { amountUsd: "1000" }],
  ["no x", { x: undefined }],
  ["unknown source", { x: { source: "whale" } }],
  ["another share", { x: { source: "preset", supplyPct: 2 } }],
])("invalid input (%s) is INVALID_INPUT", async (_name, body) => {
  expect(await post({ source: "holder" }, { body })).toMatchObject({ status: 400, body: { error: { code: "INVALID_INPUT" } } });
});
