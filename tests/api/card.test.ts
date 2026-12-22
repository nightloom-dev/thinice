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

async function setup(sui: SuiReader = lofi, clusters: object = report) {
  const store: Store = memoryStore();
  await store.set(`cache:clusters:${coinType}`, JSON.stringify({ value: clusters, at: new Date().toISOString() }), 600);
  const post = route(schema, verdictHandler({ sui, quoter: amm, market, aggregator: {} as AggregatorClient }), { store });
  const send = async (body: object = {}) => {
    const response = await post(new Request("http://t/api/verdict", {
      method: "POST", body: JSON.stringify({ coinType, amountUsd: 1000, x: { source: "cluster" }, ...body }),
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

test("источник X меняет только очередь: вердикт считается по крупнейшему linked", async () => {
  const { store, send } = await setup();
  const card = async (x: object) => (await readCard((await send({ x })).body.id, store))!;
  const largest = await card({ source: "cluster" });
  const smaller = await card({ source: "cluster", clusterId: "b" });
  const preset = await card({ source: "preset", supplyPct: 0.2 });   // 2M монет из 1B
  expect(smaller.queueUsd).toBeGreaterThan(largest.queueUsd!);
  expect(preset.queueUsd).toBeGreaterThan(largest.queueUsd!);
  expect(preset.queueUsd).toBeLessThan(smaller.queueUsd!);
  expect(smaller.verdict).toEqual(largest.verdict);
  expect((await card({ source: "holder" })).queueUsd).toBeNull();
});

test("без id — крупнейший linked, даже если creator больше; один creator — очереди нет", async () => {
  const creator = { ...cluster("team", 9, 9_000_000n), kind: "creator" };
  const queueOf = async (clusters: object[], x: object = { source: "cluster" }) => {
    const { store, send } = await setup(lofi, { ...report, clusters });
    return (await readCard((await send({ x })).body.id, store))!.queueUsd;
  };
  const mixed = [creator, ...report.clusters];
  const linked = await queueOf(mixed, { source: "cluster", clusterId: "a" });
  expect(await queueOf(mixed)).toBe(linked);
  expect(await queueOf(mixed, { source: "cluster", clusterId: "team" })).toBeLessThan(linked!);
  expect(await queueOf([creator])).toBeNull();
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
  ["число в источнике", { x: { source: "cluster", tokens: "1" } }],
  ["сумма ниже сетки", { amountUsd: 1 }],
  ["сумма выше сетки", { amountUsd: 50_000 }],
  ["чужой кластер", { x: { source: "cluster", clusterId: "zzz" } }],
  ["чужая доля", { x: { source: "preset", supplyPct: 5 } }],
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
