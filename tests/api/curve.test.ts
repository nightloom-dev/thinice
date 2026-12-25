import { expect, test } from "vitest";
import { curveHandler, schema } from "../../app/api/curve/handler.ts";
import { memoryStore } from "../../lib/cache.ts";
import { UpstreamError } from "../../lib/market/retry.ts";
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
  const report = { clusters: [group("linked", 50n, "0xa")], largestHolder: null };
  await store.set(`cache:clusters:${TYPE}`, JSON.stringify({ value: report, at: "2026-12-22T00:00:00Z" }), 600);
  expect(xMax((await get()).body)).toBeCloseTo(50_000_000, 0);
});

const millions = (n: bigint) => String(n * 1_000_000n * 10n ** 9n);
const group = (kind: "linked" | "creator", tokens: bigint, ...wallets: string[]) => ({ kind, tokens: millions(tokens), wallets });

// Выпуск — 1 000 000 000 монет, 1% — 10 000 000.
test.each([
  ["две группы и держатель вне их", [group("linked", 30n, "0xa"), group("linked", 20n, "0xb")], { address: "0xc", tokens: millions(15n) }, 65],
  ["группа creator входит в сумму", [group("linked", 30n, "0xa"), group("creator", 20n, "0xb")], null, 50],
  ["держатель внутри группы — без двойного счёта", [group("linked", 30n, "0xa"), group("creator", 20n, "0xb")], { address: "0xb", tokens: millions(15n) }, 50],
  ["сумма меньше 1% выпуска", [group("linked", 3n, "0xa"), group("linked", 2n, "0xb")], { address: "0xc", tokens: millions(1n) }, 10],
])("X_max: %s", async (_name, clusters, largestHolder, expected) => {
  const store = memoryStore();
  const report = { clusters, largestHolder };
  await store.set(`cache:clusters:${TYPE}`, JSON.stringify({ value: report, at: "2026-12-22T00:00:00Z" }), 600);
  expect(xMax((await handle({}, store)()).body)).toBeCloseTo(expected * 1_000_000, 0);
});

test("на сумму всех продавцов маршрута нет — кривая доходит до крупнейшего из них", async () => {
  // Числа LOFI 25.12: группа 66.6M, держатель вне её 47.4M, выше 80M агрегатор маршрута не даёт.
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
  // И до него маршрута нет — остаётся та из двух кривых, что достаёт дальше.
  const short = (await curve(60n)).sell.at(-1)!.tokens;
  expect(short).toBeGreaterThan(30_000_000);
  expect(short).toBeLessThan(60_000_000);
});

test("отказ источника на второй кривой — отдаём первую и не кэшируем её", async () => {
  const report = { clusters: [group("linked", 66n, "0xa")], largestHolder: { address: "0xc", tokens: millions(47n) } };
  // Выше 80M маршрута нет. Котировки покупки сверх первых двенадцати — уже вторая кривая, на ней агрегатор отказывает.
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
  ["нет маршрута", { quoter: { quote: async () => null } }, 422, "NO_MARKET"],
  ["нет монеты", { sui: sui(false) }, 404, "TOKEN_NOT_FOUND"],
  ["нет decimals", { sui: sui(true, null) }, 404, "TOKEN_NOT_FOUND"],
])("%s", async (_name, deps, status, code) => {
  expect(await handle(deps)()).toMatchObject({ status, body: { error: { code } } });
});

test.each(["", "SUI", "0x2::sui", "0x2::a::B<0x2::c::D>"])("вход %j — INVALID_INPUT", async (type) => {
  expect(await handle()(type)).toMatchObject({ status: 400, body: { error: { code: "INVALID_INPUT" } } });
});
