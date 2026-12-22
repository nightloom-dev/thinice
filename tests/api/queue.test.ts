// A linked group beyond the curve grid: the queue uses an exact quote, like the screen does.
import type { AggregatorClient } from "@cetusprotocol/aggregator-sdk";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { curveHandler } from "../../app/api/curve/handler.ts";
import { fullCalc } from "../../app/api/full.ts";
import { stressHandler } from "../../app/api/stress/handler.ts";
import { checkHandler } from "../../app/api/v1/check/handler.ts";
import { verdictHandler } from "../../app/api/verdict/handler.ts";
import { memoryStore } from "../../lib/cache.ts";
import { readCard } from "../../lib/card.ts";
import type { Quoter } from "../../src/contracts/market.ts";
import { lofi, market, sui } from "./fakes.ts";

const { coinType } = lofi;
const input = { coinType, amountUsd: 1000 };
const COINS = 10n ** 9n;
const GROUP = 3_000_000n * COINS; // ~$300,000 at a price of $0.1

// Pool of 10,000,000 USDC against 100,000,000 coins. Sales of exactly `failAt` coins fail. While `limit.sell` is set,
// larger sales have no route, so the curve grid ends earlier.
function pool(failAt?: bigint) {
  const calls: bigint[] = [];
  const limit: { sell?: bigint } = {};
  const quoter: Quoter = {
    async quote(_from, to, amountIn) {
      const [usdc, coin] = [10n ** 13n, 10n ** 17n];
      const [x, y] = to === coinType ? [usdc, coin] : [coin, usdc];
      if (to !== coinType) calls.push(amountIn);
      if (to !== coinType && limit.sell !== undefined && amountIn > limit.sell) return null;
      if (to !== coinType && amountIn === failAt) throw new Error("down");
      return { amountIn, amountOut: (y * amountIn) / (x + amountIn), feePct: 0, dexes: [], router: null, at: "2026-12-22T00:00:00Z" };
    },
  };
  return { quoter, calls, limit };
}

async function setup(quoter: Quoter) {
  const store = memoryStore();
  const report = {
    check: { id: "clusters", status: "ok", title: "Linked wallets", detail: "", source: "Sui GraphQL" },
    clusters: [{ id: "a", kind: "linked", wallets: [], links: [], tokens: String(GROUP), supplyPct: 0.1, netChange24h: "0", valueUsd: null }],
    largestHolder: null, analysedWallets: 3, stamp: { source: "Sui GraphQL", at: "2026-12-22T00:00:00Z" },
  };
  await store.set(`cache:clusters:${coinType}`, JSON.stringify({ value: report, at: new Date().toISOString() }), 600);
  const deps = { sui, quoter, market, aggregator: {} as AggregatorClient };
  return { store, deps };
}

/** The cached curve is shorter than the group: it was built while large sales had no route. */
async function beyondGrid({ quoter, limit }: ReturnType<typeof pool>) {
  const { store, deps } = await setup(quoter);
  limit.sell = GROUP / 3n;
  await curveHandler({ sui, quoter })({ type: coinType }, { store });
  delete limit.sell;
  return { store, deps };
}

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

test("a group beyond the grid has the same queue as /api/stress in the calculation, check and card", async () => {
  const { store, deps } = await beyondGrid(pool());
  const stress = await stressHandler(deps)({ ...input, x: { source: "cluster" } }, { store });
  expect(stress.queueUsd).toBeGreaterThan(900);

  const full = await fullCalc(deps, input, store);
  expect(full.queueAt(String(GROUP))).toBeNull(); // the curve does not cover the group
  expect(full.queue).toBe(stress.queueUsd);
  expect(full.verdict.reason.checkId).not.toBe("queue");

  const check = await checkHandler(deps, 1_000, () => {})(input, { store });
  expect(check.queue).toEqual({ source: "cluster", supplyPct: 0.1, leftUsd: stress.queueUsd });

  const { id } = await verdictHandler(deps)(input, { store });
  expect((await readCard(id, store))!.queueUsd).toBe(stress.queueUsd);
});

test("the queue quote failed: NaN, not solid, no amount in check and card", async () => {
  const { store, deps } = await beyondGrid(pool(GROUP));
  const full = await fullCalc(deps, input, store);
  expect(full.queueAt(String(GROUP))).toBeNull();
  expect(full.queue).toBeNaN();
  expect(full.verdict.level).not.toBe("solid");
  // The seller is known, only the amount is not computed.
  expect((await checkHandler(deps, 1_000, () => {})(input, { store })).queue).toMatchObject({ source: "cluster", leftUsd: null });
  const { id } = await verdictHandler(deps)(input, { store });
  expect((await readCard(id, store))!.queueUsd).toBeNull();
});

test("the curve covers the group: no extra quotes", async () => {
  const { quoter, calls } = pool();
  const { store, deps } = await setup(quoter);
  const full = await fullCalc(deps, input, store);
  expect(full.queue).toBe(full.queueAt(String(GROUP)));
  const afterCurve = calls.length;
  // Everything is cached: a repeated calculation makes no quotes at all.
  await fullCalc(deps, input, store);
  expect(calls).toHaveLength(afterCurve);
});
