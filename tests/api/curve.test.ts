import { expect, test } from "vitest";
import { curveHandler, schema } from "../../app/api/curve/handler.ts";
import { memoryStore } from "../../lib/cache.ts";
import { route } from "../../lib/http.ts";
import type { CurveResponse } from "../../src/contracts/api.ts";
import type { Quoter } from "../../src/contracts/market.ts";
import type { SuiReader } from "../../src/contracts/sui.ts";

const TYPE = `0x${"0".repeat(63)}2::test::TEST`;

// Кривой нужны только decimals и supply: любой другой запрос — лишнее время на холодном пути.
const sui = (found = true, decimals: number | null = 9) => ({
  async query(document: string) {
    if (!/coinMetadata\(coinType: \$coin\) \{ decimals supply \}/.test(document)) throw new Error("unexpected query");
    return { coinMetadata: found ? { decimals, supply: String(1_000_000_000n * 10n ** 9n) } : null };
  },
}) as unknown as SuiReader;

// Пул с постоянным произведением: 1 000 000 USDC против 10 000 000 монет.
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

// Верх сетки S сверх B($20,000) — это X_max.
const xMax = (c: CurveResponse) => c.sell.at(-1)!.tokens - c.buy.at(-1)!.tokens;

test("кривые и iceHoldsUsd; без кластера X_max — 1% выпуска", async () => {
  const { status, body } = await handle()();
  expect(status).toBe(200);
  expect(body.coinType).toBe(TYPE);
  expect(body.buy).toHaveLength(12);
  expect(body.iceHoldsUsd).toBeGreaterThan(0);
  expect(xMax(body)).toBeCloseTo(10_000_000, 0);
});

test("кластер из кэша меняет верх кривой, даже если кривая уже в кэше", async () => {
  const store = memoryStore();
  const get = handle({}, store);
  await get();
  const report = { clusters: [{ tokens: String(50_000_000n * 10n ** 9n) }] };
  await store.set(`cache:clusters:${TYPE}`, JSON.stringify({ value: report, at: "2026-12-22T00:00:00Z" }), 600);
  expect(xMax((await get()).body)).toBeCloseTo(50_000_000, 0);
});

test.each([
  ["нет маршрута", { quoter: { quote: async () => null } }, 422, "NO_MARKET"],
  ["нет монеты", { sui: sui(false) }, 404, "TOKEN_NOT_FOUND"],
  ["нет decimals", { sui: sui(true, null) }, 404, "TOKEN_NOT_FOUND"],
])("%s", async (_name, deps, status, code) => {
  expect(await handle(deps)()).toMatchObject({ status, body: { error: { code } } });
});

test.each(["", "SUI", "0x2::sui", "0x2::a::B<0x2::c::D>"])("вход %j — INVALID_INPUT", async (type) => {
  expect(await handle()(type)).toMatchObject({ status: 400, body: { error: { code: "INVALID_INPUT" } } });
});
