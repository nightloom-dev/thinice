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

/** Записанные ответы mainnet на readRights плюс короткий запрос метаданных кривой. */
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
// Отказывают только права: метаданные для кривой читаются, цены есть.
const noRights = {
  async query(document: string) {
    if (METADATA_QUERY.test(document)) return lofi.query(document);
    throw new Error("down");
  },
} as unknown as SuiReader;

// Пул с постоянным произведением: 1 000 000 USDC против 10 000 000 монет.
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

test("снимок с числами сервера лежит 90 дней и не меняется", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T10:00:00Z") });
  const { store, send } = await setup();
  const { status, body } = await send();
  expect(status).toBe(200);
  const card = (await readCard(body.id, store))!;
  expect(card).toMatchObject({ id: body.id, coinType, symbol: "LOFI", amountUsd: 1000, createdAt: "2026-12-22T10:00:00.000Z" });
  expect(card.checkpoint).toBeGreaterThan(0);
  // 1000 $ в пул 1M/10M и обратно — почти без потерь; за кластером в 3M монет остаётся заметно меньше.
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

test("x в запросе — INVALID_INPUT, источник очереди не выбирают", async () => {
  const { send } = await setup();
  for (const x of [{ source: "cluster" }, { source: "holder" }, { source: "preset", supplyPct: 0.2 }, null]) {
    expect(await send({ x })).toMatchObject({ status: 400, body: { error: { code: "INVALID_INPUT" } } });
  }
});

test("очередь — по крупнейшему linked, даже если creator больше; один creator — очереди нет", async () => {
  const creator = { ...cluster("team", 9, 9_000_000n), kind: "creator" };
  const queueOf = async (clusters: object[]) => {
    const { store, send } = await setup(lofi, { ...report, clusters });
    return (await readCard((await send()).body.id, store))!.queueUsd;
  };
  // Верх сетки кривой зависит от суммы всех групп (ADR-0027): интерполяция сдвигается на проценты. Очередь за creator была бы вдвое меньше.
  const linked = await queueOf(report.clusters);
  expect(Math.abs((await queueOf([creator, ...report.clusters]))! / linked! - 1)).toBeLessThan(0.05);
  expect(await queueOf([creator])).toBeNull();
});

test("safe: права и кошельки решают, есть ли безопасная сумма; дело только в сумме — поля нет", async () => {
  // Пробная продажа проходит: без неё sellable — unknown.
  const sellable = { ...lofi, simulate: async () => ({ ok: true, checkpoint: 1 }) } as unknown as SuiReader;
  const router = { routerSwap: async ({ inputCoin }: { inputCoin: unknown }) => inputCoin } as unknown as AggregatorClient;
  const cardOf = async (clusters: object, amountUsd = 1000) => {
    const { store, send } = await setup(sellable, clusters, router);
    return (await readCard((await send({ amountUsd })).body.id, store))!;
  };
  const check = (status: string) => ({ ...report.check, status });
  expect((await cardOf({ ...report, check: check("danger") })).safe).toBe("none");
  expect((await cardOf({ ...report, check: check("unknown"), clusters: [] })).safe).toBe("unknown");
  // Чистая монета, велика только сумма: вердикт не solid, но меньшая сумма безопасна.
  const clean = await cardOf({ ...report, check: check("ok"), clusters: [] }, 20_000);
  expect(clean.verdict.level).not.toBe("solid");
  expect(clean).not.toHaveProperty("safe");
});

test("кривая из кэша старше карточки: pricesAt — время кривой, createdAt — время выпуска", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T10:00:00Z") });
  const { store, send } = await setup();
  const issue = async () => (await readCard((await send()).body.id, store))!;
  const first = await issue();
  vi.advanceTimersByTime(20_000); // кривая ещё в кэше
  const second = await issue();
  expect(second.createdAt).toBe("2026-12-22T10:00:20.000Z");
  expect(second.pricesAt).toBe(first.pricesAt);
  expect(second.pricesAt).not.toBe(second.createdAt);
});

test("нет карточки — null", async () => {
  expect(await readCard("nope", memoryStore())).toBeNull();
});

test.each([
  ["число от клиента", { returnedUsd: 999 }],
  ["сумма ниже сетки", { amountUsd: 1 }],
  ["сумма выше сетки", { amountUsd: 50_000 }],
  ["не тип монеты", { coinType: "LOFI" }],
])("%s — INVALID_INPUT", async (_name, body) => {
  const { send } = await setup();
  expect(await send(body)).toMatchObject({ status: 400, body: { error: { code: "INVALID_INPUT" } } });
});

test("права не прочитались — карточку не выпускаем", async () => {
  const { send } = await setup(noRights);
  expect(await send()).toMatchObject({ status: 503, body: { error: { code: "UPSTREAM_UNAVAILABLE" } } });
});

test("Redis не сохранил — id не отдаём", async () => {
  const { store, send } = await setup();
  const set = store.set.bind(store);
  store.set = (key, value, ttl) => (key.startsWith("card:") ? Promise.reject(new Error("down")) : set(key, value, ttl));
  expect(await send()).toMatchObject({ status: 503 });
});

test("кошельки проверены не до конца — суммы за найденной частью группы нет, вердикт не мягче", async () => {
  const cardOf = async (status: string) => {
    const { store, send } = await setup(lofi, { ...report, check: { ...report.check, status } });
    return (await readCard((await send()).body.id, store))!;
  };
  const full = await cardOf("warn");
  const partial = await cardOf("unknown");
  expect(full.queueUsd).not.toBeNull();
  expect(partial.queueUsd).toBeNull();
  expect(partial.verdict.level).toBe(full.verdict.level);
  // Потеря по очереди — главная причина: в ней тоже нет суммы за частью группы.
  expect(full.verdict.reason).toMatchObject({ checkId: "queue", lossUsd: expect.any(Number) });
  expect(partial.verdict.reason).toMatchObject({ checkId: "queue", lossUsd: null });
  expect(partial.verdict.reason.text).not.toContain("$");
});

test("крупнейшая связанная группа всё продала — очереди за ней нет", async () => {
  const { store, send } = await setup(lofi, { ...report, clusters: [cluster("a", 0, 0n)] });
  const card = (await readCard((await send()).body.id, store))!;
  expect(card.queueUsd).toBeNull();
  expect(card.verdict.reason.checkId).not.toBe("queue");
});
