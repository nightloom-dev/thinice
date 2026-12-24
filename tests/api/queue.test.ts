// Связанная группа за сеткой кривой: очередь берём точной котировкой, как экран (thinice-dfn.34).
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
const GROUP = 3_000_000n * COINS; // ~$300 000 при цене $0.1

// Пул 10 000 000 USDC против 100 000 000 монет. Продажи ровно `failAt` монет отказывают.
// Пока `limit.sell` задан, на продажи крупнее маршрута нет: сетка кривой кончается раньше.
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

/** Кривая в кэше короче группы: построена, пока крупным продажам не было маршрута. */
async function beyondGrid({ quoter, limit }: ReturnType<typeof pool>) {
  const { store, deps } = await setup(quoter);
  limit.sell = GROUP / 3n;
  await curveHandler({ sui, quoter })({ type: coinType }, { store });
  delete limit.sell;
  return { store, deps };
}

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

test("группа за сеткой — та же очередь, что у /api/stress, в расчёте, check и карточке", async () => {
  const { store, deps } = await beyondGrid(pool());
  const stress = await stressHandler(deps)({ ...input, x: { source: "cluster" } }, { store });
  expect(stress.queueUsd).toBeGreaterThan(900);

  const full = await fullCalc(deps, input, store);
  expect(full.queueAt(String(GROUP))).toBeNull(); // кривая группу не покрывает
  expect(full.queue).toBe(stress.queueUsd);
  expect(full.verdict.reason.checkId).not.toBe("queue");

  const check = await checkHandler(deps, 1_000, () => {})(input, { store });
  expect(check.queue).toEqual({ source: "cluster", supplyPct: 0.1, leftUsd: stress.queueUsd });

  const { id } = await verdictHandler(deps)(input, { store });
  expect((await readCard(id, store))!.queueUsd).toBe(stress.queueUsd);
});

test("котировка очереди отказала — NaN, не solid, в check и карточке суммы нет", async () => {
  const { store, deps } = await beyondGrid(pool(GROUP));
  const full = await fullCalc(deps, input, store);
  expect(full.queueAt(String(GROUP))).toBeNull();
  expect(full.queue).toBeNaN();
  expect(full.verdict.level).not.toBe("solid");
  // Продавец известен, не посчитана только сумма (ADR-0029).
  expect((await checkHandler(deps, 1_000, () => {})(input, { store })).queue).toMatchObject({ source: "cluster", leftUsd: null });
  const { id } = await verdictHandler(deps)(input, { store });
  expect((await readCard(id, store))!.queueUsd).toBeNull();
});

test("кривая группу покрывает — лишних котировок нет", async () => {
  const { quoter, calls } = pool();
  const { store, deps } = await setup(quoter);
  const full = await fullCalc(deps, input, store);
  expect(full.queue).toBe(full.queueAt(String(GROUP)));
  const afterCurve = calls.length;
  // Всё из кэша: повторный расчёт не котирует вовсе.
  await fullCalc(deps, input, store);
  expect(calls).toHaveLength(afterCurve);
});
