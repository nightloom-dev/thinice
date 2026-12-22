// coinMetadata.supply = null: curve and stress take the supply from readSupply (real search, fake network).
import { afterEach, expect, test, vi } from "vitest";
import { curveHandler, schema as curveSchema } from "../../app/api/curve/handler.ts";
import { schema, stressHandler } from "../../app/api/stress/handler.ts";
import { memoryStore, type Store } from "../../lib/cache.ts";
import { route } from "../../lib/http.ts";
import type { CurveResponse, StressResponse } from "../../src/contracts/api.ts";
import type { Quoter } from "../../src/contracts/market.ts";
import type { SuiReader } from "../../src/contracts/sui.ts";

const ID = `0x${"0".repeat(63)}2`;
const TYPE = `${ID}::test::TEST`;
const SUPPLY = 1_000_000_000n * 10n ** 9n;

/** The supply sits in an object created by the publication; `down` makes the source fail on the search. */
function chain() {
  const state = { down: false, searches: 0 };
  const sui = {
    async query(document: string) {
      if (document.includes("coinMetadata")) return { coinMetadata: { decimals: 9, supply: null } };
      if (state.down) throw new Error("graphql down");
      if (document.includes("extract(")) {
        const field = { type: { repr: `0x2::balance::Supply<${TYPE}>` }, json: { value: String(SUPPLY) } };
        return { object: { asMoveObject: { contents: { p0: field } } } };
      }
      const holder = { asMoveObject: { contents: { json: { total: { value: String(SUPPLY) } } } } };
      if (document.includes("previousTransaction")) {
        state.searches += 1;
        return { object: { previousTransaction: { sender: null, effects: {
          objectChanges: { pageInfo: { hasNextPage: false }, nodes: [{ address: "0xcap", outputState: holder }] },
        } } } };
      }
      return { object: holder, transactions: { nodes: [] } };
    },
  } as unknown as SuiReader;
  return { sui, state };
}

// Constant-product pool: 1,000,000 USDC against 10,000,000 coins.
const pool: Quoter = {
  async quote(_from, to, amountIn) {
    const [usdc, coin] = [10n ** 12n, 10n ** 16n];
    const [x, y] = to === TYPE ? [usdc, coin] : [coin, usdc];
    return { amountIn, amountOut: (y * amountIn) / (x + amountIn), feePct: 0, dexes: [], router: null, at: "2026-12-22T00:00:00Z" };
  },
};

const curve = async (sui: SuiReader, store: Store) => {
  const get = route(curveSchema, curveHandler({ sui, quoter: pool }), { store });
  const body = (await (await get(new Request(`http://t/api/curve?type=${TYPE}`))).json()) as CurveResponse;
  return body.sell.at(-1)!.tokens - body.buy.at(-1)!.tokens; // X_max
};

const stress = async (sui: SuiReader, store: Store) => {
  const post = route(schema, stressHandler({ sui, quoter: pool }), { store });
  const request = { coinType: TYPE, amountUsd: 1000, x: { source: "preset", supplyPct: 1 } };
  return (await (await post(new Request("http://t/api/stress", { method: "POST", body: JSON.stringify(request) }))).json()) as StressResponse;
};

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("supply found: the preset gives queueUsd and the second route does not search again", async () => {
  const { sui, state } = chain();
  const store = memoryStore();
  expect(await curve(sui, store)).toBeCloseTo(10_000_000, 0);
  expect((await stress(sui, store)).queueUsd).toBeGreaterThan(0);
  expect(state.searches).toBe(1);
});

test("supply is already in cache:token: no search at all", async () => {
  const { sui, state } = chain();
  const store = memoryStore();
  const token = { rights: { token: { supply: String(SUPPLY) }, stamp: { at: new Date().toISOString() } } };
  await store.set(`cache:token:${TYPE}`, JSON.stringify({ value: token, at: new Date().toISOString() }), 600);
  expect((await stress(sui, store)).queueUsd).toBeGreaterThan(0);
  expect(state.searches).toBe(0);
});

test.each([
  ["rights were read long ago", "2026-12-21T09:59:59Z", undefined],
  ["the carried-over supply is old while the rights are fresh", "2026-12-22T10:00:00Z", "2026-12-21T09:59:59Z"],
])("supply in cache:token is older than STALE_TTL_SEC (%s): search again", async (_name, at, supplyAt) => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T10:00:00Z") });
  const { sui, state } = chain();
  const store = memoryStore();
  const token = { rights: { token: { supply: "1" }, stamp: { at } }, supplyAt };
  await store.set(`cache:token:${TYPE}`, JSON.stringify({ value: token, at }), 600);
  expect(await curve(sui, store)).toBeCloseTo(10_000_000, 0);
  expect(state.searches).toBe(1);
});

test("the source failed: the queue is unknown and a curve without supply does not stick in the cache", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { sui, state } = chain();
  const store = memoryStore();
  state.down = true;
  expect(await curve(sui, store)).toBe(0);
  expect(await stress(sui, store)).toMatchObject({ queueUsd: null, returnedUsd: expect.any(Number) });
  state.down = false;
  expect(await curve(sui, store)).toBeCloseTo(10_000_000, 0);
});
