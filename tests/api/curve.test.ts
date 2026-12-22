import { expect, test } from "vitest";
import { curveHandler, schema } from "../../app/api/curve/handler.ts";
import { memoryStore } from "../../lib/cache.ts";
import { UpstreamError } from "../../lib/market/retry.ts";
import { route } from "../../lib/http.ts";
import type { CurveResponse } from "../../src/contracts/api.ts";
import type { Quoter } from "../../src/contracts/market.ts";
import type { SuiReader } from "../../src/contracts/sui.ts";

const TYPE = `0x${"0".repeat(63)}2::test::TEST`;

// The curve needs only decimals and supply: any other request is wasted time on the cold path.
const sui = (found = true, decimals: number | null = 9) => ({
  async query(document: string) {
    if (!/coinMetadata\(coinType: \$coin\) \{ decimals supply \}/.test(document)) throw new Error("unexpected query");
    return { coinMetadata: found ? { decimals, supply: String(1_000_000_000n * 10n ** 9n) } : null };
  },
}) as unknown as SuiReader;

// Constant-product pool: 1,000,000 USDC against 10,000,000 coins.
const pool: Quoter = {
  async quote(_from, to, amountIn) {
    const [usdc, coin] = [10n ** 12n, 10n ** 16n];
    const [x, y] = to === TYPE ? [usdc, coin] : [coin, usdc];
    return { amountIn, amountOut: (y * amountIn) / (x + amountIn), feePct: 0, dexes: [], router: null, at: "2026-12-22T00:00:00Z" };
  },
};

const handle = (deps: { sui?: SuiReader; quoter?: Quoter } = {}, store = memoryStore()) => {
  const get = route(schema, curveHandler({ sui: sui(), quoter: pool, ...deps }), { store });
  return async (type = "0x2::test::TEST") => {
    const response = await get(new Request(`http://t/api/curve?type=${encodeURIComponent(type)}`));
    return { status: response.status, body: (await response.json()) as CurveResponse };
  };
};

// The top of the S grid beyond B($20,000) is X_max.
const xMax = (c: CurveResponse) => c.sell.at(-1)!.tokens - c.buy.at(-1)!.tokens;

test("curves and iceHoldsUsd; without a cluster X_max is 1% of supply", async () => {
  const { status, body } = await handle()();
  expect(status).toBe(200);
  expect(body.coinType).toBe(TYPE);
  expect(body.buy).toHaveLength(12);
  expect(body.iceHoldsUsd).toBeGreaterThan(0);
  expect(xMax(body)).toBeCloseTo(10_000_000, 0);
});

test("a cached cluster changes the top of the curve even if the curve is already cached", async () => {
  const store = memoryStore();
  const get = handle({}, store);
  await get();
  const report = { clusters: [group("linked", 50n, "0xa")], largestHolder: null };
  await store.set(`cache:clusters:${TYPE}`, JSON.stringify({ value: report, at: "2026-12-22T00:00:00Z" }), 600);
  expect(xMax((await get()).body)).toBeCloseTo(50_000_000, 0);
});

const millions = (n: bigint) => String(n * 1_000_000n * 10n ** 9n);
const group = (kind: "linked" | "creator", tokens: bigint, ...wallets: string[]) => ({ kind, tokens: millions(tokens), wallets });

// Supply is 1,000,000,000 coins, 1% is 10,000,000.
test.each([
  ["two groups and a holder outside them", [group("linked", 30n, "0xa"), group("linked", 20n, "0xb")], { address: "0xc", tokens: millions(15n) }, 65],
  ["the creator group is part of the sum", [group("linked", 30n, "0xa"), group("creator", 20n, "0xb")], null, 50],
  ["a holder inside a group is not counted twice", [group("linked", 30n, "0xa"), group("creator", 20n, "0xb")], { address: "0xb", tokens: millions(15n) }, 50],
  ["the sum is below 1% of supply", [group("linked", 3n, "0xa"), group("linked", 2n, "0xb")], { address: "0xc", tokens: millions(1n) }, 10],
])("X_max: %s", async (_name, clusters, largestHolder, expected) => {
  const store = memoryStore();
  const report = { clusters, largestHolder };
  await store.set(`cache:clusters:${TYPE}`, JSON.stringify({ value: report, at: "2026-12-22T00:00:00Z" }), 600);
  expect(xMax((await handle({}, store)()).body)).toBeCloseTo(expected * 1_000_000, 0);
});

test("no route for the sum of all sellers: the curve reaches the largest of them", async () => {
  // Real LOFI numbers: a 66.6M group, a 47.4M holder outside it, and the aggregator gives no route above 80M.
  const report = { clusters: [group("linked", 66n, "0xa")], largestHolder: { address: "0xc", tokens: millions(47n) } };
  const upTo = (limit: bigint): Quoter => ({
    quote: async (from, to, amount) => (from === TYPE && amount > BigInt(millions(limit)) ? null : pool.quote(from, to, amount)),
  });
  const curve = async (limit: bigint) => {
    const store = memoryStore();
    await store.set(`cache:clusters:${TYPE}`, JSON.stringify({ value: report, at: "2026-12-22T00:00:00Z" }), 600);
    return (await handle({ quoter: upTo(limit) }, store)()).body;
  };
  expect(xMax(await curve(80n))).toBeCloseTo(66_000_000, 0);
  // No route to that one either, so the longer of the two curves stays.
  const short = (await curve(60n)).sell.at(-1)!.tokens;
  expect(short).toBeGreaterThan(30_000_000);
  expect(short).toBeLessThan(60_000_000);
});

test("source failure on the second curve: the first one is returned and not cached", async () => {
  const report = { clusters: [group("linked", 66n, "0xa")], largestHolder: { address: "0xc", tokens: millions(47n) } };
  // No route above 80M. Buy quotes beyond the first twelve belong to the second curve, where the aggregator fails.
  let down = true;
  let buys = 0;
  const quoter: Quoter = {
    async quote(from, to, amount) {
      if (to === TYPE && ++buys > 12 && down) throw new UpstreamError("429");
      return from === TYPE && amount > BigInt(millions(80n)) ? null : pool.quote(from, to, amount);
    },
  };
  const store = memoryStore();
  await store.set(`cache:clusters:${TYPE}`, JSON.stringify({ value: report, at: "2026-12-22T00:00:00Z" }), 600);
  const get = handle({ quoter }, store);
  const first = await get();
  expect(first.status).toBe(200);
  down = false;
  buys = 0;
  const second = (await get()).body;
  expect(xMax(second)).toBeCloseTo(66_000_000, 0);
  expect(first.body.sell.at(-1)!.tokens).toBeLessThan(second.sell.at(-1)!.tokens);
});

test.each([
  ["no route", { quoter: { quote: async () => null } }, 422, "NO_MARKET"],
  ["no coin", { sui: sui(false) }, 404, "TOKEN_NOT_FOUND"],
  ["no decimals", { sui: sui(true, null) }, 404, "TOKEN_NOT_FOUND"],
])("%s", async (_name, deps, status, code) => {
  expect(await handle(deps)()).toMatchObject({ status, body: { error: { code } } });
});

test.each(["", "SUI", "0x2::sui", "0x2::a::B<0x2::c::D>"])("input %j is INVALID_INPUT", async (type) => {
  expect(await handle()(type)).toMatchObject({ status: 400, body: { error: { code: "INVALID_INPUT" } } });
});
