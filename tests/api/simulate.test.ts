import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { simulateHandler } from "../../app/api/simulate/handler.ts";
import { schema } from "../../app/api/stress/handler.ts";
import { memoryStore } from "../../lib/cache.ts";
import { ApiFailure, route } from "../../lib/http.ts";
import { createSuiReader } from "../../lib/sui.ts";
import type { ClusterReport } from "../../src/contracts/clusters.ts";
import type { MarketData, Pool, Quoter } from "../../src/contracts/market.ts";

// Настоящий proveQueue поверх записи живого прогона $LOFI (tests/simulate/queue.test.ts).
const LOFI = "0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503::LOFI::LOFI";
const POOL = "0xd6918afa64d432b84b48088d165b0dda0b7459463a7d66365f7ff890cae22d2d";
const SELLERS = [
  "0x5641ca1eee1e6fc628795ba87836bf04e8536728bb5d2e99cfccdaeba1f60b6b",
  "0x6bbdf87d42d8bf98145afb9d66003a0b27a8bca28949ad9335f3ebba956f9249",
  "0x89065888234811a32f5a238cba6a272de7ca7288779f5119b1ee80d7e3a9b26e",
];
const recorded = () => JSON.parse(readFileSync("tests/fixtures/sui/queue-lofi.json", "utf8")) as
  { request: unknown; status: number; response: unknown }[];
const SOLD = "1500000000000000";
interface Coin { contents: { json: { balance: string } } }

const report: ClusterReport = {
  check: { id: "clusters", status: "ok", title: "Linked wallets", detail: "", source: "Sui GraphQL" },
  clusters: [{ id: "linked-1", kind: "linked", wallets: SELLERS, links: [], tokens: SOLD, supplyPct: 0.5, netChange24h: "0", valueUsd: null }],
  largestHolder: null,
  analysedWallets: 3,
  stamp: { source: "Sui GraphQL", at: "2026-12-22T00:00:00.000Z" },
};

const pool = (address: string, dex: string, pair: string, tvlUsd: number): Pool =>
  ({ address, dex, pair, feePct: 0.25, tvlUsd, volume24hUsd: 1, createdAt: null });
// Крупнее, но DEX не поддержан или пул не против SUI — не берём.
const POOLS = [pool("0x1", "steamm", "LOFI / SUI", 900), pool("0x2", "cetus", "LOFI / USDC", 800), pool(POOL, "cetus", "LOFI / SUI", 100)];

const fetchMock = vi.fn<typeof fetch>();
/** Записанные ответы по порядку; strict — запросы обязаны совпасть с записанными. */
const replay = (strict = true) => {
  const exchanges = recorded();
  // Транзакция с другой суммой или продавцами: симуляцию не сверяем, а монету оставляем ту же, что выбрал прогон.
  if (!strict) {
    const coins = exchanges[1]!.response as { data: Record<string, { objects: { nodes: Coin[] } } | null> };
    const [largest] = Object.values(coins.data).flatMap((seller) => seller?.objects.nodes ?? [])
      .sort((x, y) => Number(y.contents.json.balance) - Number(x.contents.json.balance));
    coins.data = { q0: { objects: { nodes: [largest!] } } };
  }
  fetchMock.mockImplementation(async (_, init) => {
    const next = exchanges.shift();
    if (strict) expect(JSON.parse(String(init?.body))).toEqual(next?.request);
    return new Response(JSON.stringify(next?.response), { status: next?.status });
  });
};

/** Поиск выпуска (ADR-0022): объект из публикации с полем Supply<LOFI>; прочие запросы — undefined. */
function supplySearch(search: string, document: string, variables?: Record<string, unknown>) {
  if (!document.includes("previousTransaction { sender") && variables?.id !== "0xcap") return undefined;
  if (search === "down") throw new Error("429");
  const holder = { asMoveObject: { contents: { json: { total: { value: search } } } } };
  if (document.includes("extract(")) {
    const field = { type: { repr: `0x2::balance::Supply<${LOFI}>` }, json: { value: search } };
    return { object: { asMoveObject: { contents: { p0: field } } } };
  }
  if (variables?.id === "0xcap") return { object: holder, transactions: { nodes: [] } };
  return { object: { previousTransaction: { sender: null, effects: {
    objectChanges: { pageInfo: { hasNextPage: false }, nodes: [{ address: "0xcap", outputState: holder }] },
  } } } };
}

async function call(body: object, o: { report?: ClusterReport; supply?: string | null; search?: string | "down"; pools?: Pool[]; cachedPools?: Pool[]; marketDown?: boolean } = {}) {
  const store = memoryStore();
  await store.set(`cache:clusters:${LOFI}`, JSON.stringify({ value: o.report ?? report, at: new Date().toISOString() }), 600);
  if (o.cachedPools) {
    const token = { value: { liquidity: { pools: o.cachedPools } }, at: new Date().toISOString() };
    await store.set(`cache:token:${LOFI}`, JSON.stringify(token), 600);
  }
  const reader = createSuiReader({ url: "https://graphql.mainnet.sui.io/graphql", pauseMs: 1 });
  const sui = {
    ...reader,
    query: async <T>(document: string, variables?: Record<string, unknown>) => {
      if (document.includes("coinMetadata")) return { coinMetadata: { decimals: 6, supply: o.supply } } as T;
      return (o.search ? supplySearch(o.search, document, variables) : undefined) as T ?? reader.query<T>(document, variables);
    },
  };
  // 500 SUI — вход записанного прогона; здесь они стоят $1000.
  const quote = vi.fn(async () => ({ amountOut: 500_000_000_000n }));
  const handle = route(schema, simulateHandler({
    sui,
    quoter: { quote } as unknown as Quoter,
    market: {
      pools: async () => {
        if (o.marketDown) throw new ApiFailure("UPSTREAM_UNAVAILABLE", "GeckoTerminal answered 429");
        return o.pools ?? POOLS;
      },
    } as unknown as MarketData,
  }), { store });
  const request = new Request("http://t/api/simulate", {
    method: "POST",
    body: JSON.stringify({ coinType: LOFI, amountUsd: 1000, x: { source: "cluster" }, ...body }),
  });
  const response = await handle(request);
  return { status: response.status, body: await response.json(), quote };
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

test("AC-5: оба числа по одному курсу и чекпоинт", async () => {
  replay();
  const { status, body, quote } = await call({});
  expect(status).toBe(200);
  expect(body).toMatchObject({ ok: true, pool: POOL, soldTokens: SOLD, checkpoint: expect.any(Number) });
  expect(body.leftUsd).toBeCloseTo((170_721_863_383 * 1000) / 500_000_000_000, 8);
  expect(body.curveUsd).toBeCloseTo((170_705_541_537 * 1000) / 500_000_000_000, 8);
  expect(quote).toHaveBeenCalledWith(expect.stringContaining("::usdc::USDC"), "0x2::sui::SUI", 1_000_000_000n);
});

test.each(["turbos-finance", "bluefin", "momentum"])("пул %s против SUI проходит фильтр", async (dex) => {
  replay();
  const { body } = await call({}, { pools: [POOLS[0]!, pool(POOL, dex, "LOFI / SUI", 100)] });
  expect(body).toMatchObject({ ok: true, pool: POOL });
});

// Записанный прогон идёт по POOL: верный выбор — всегда он.
const traded = (address: string, tvlUsd: number, volume24hUsd: number) =>
  ({ ...pool(address, "cetus", "LOFI / SUI", tvlUsd), volume24hUsd });

test.each([
  ["крупный пул без оборота проигрывает пулу со сделками", [traded("0x3", 900, 0), traded(POOL, 100, 50)]],
  ["обороты у всех 0 — берём больший TVL", [traded("0x3", 100, 0), traded(POOL, 900, 0)]],
])("%s", async (_, pools) => {
  replay();
  const { body } = await call({}, { pools });
  expect(body).toMatchObject({ ok: true, pool: POOL });
});

// creator крупнее linked и стоит в отчёте первым (ADR-0023).
const creator: ClusterReport["clusters"][number] =
  { ...report.clusters[0]!, id: "creator-1", kind: "creator", wallets: ["0xc"], tokens: "9000000000000000", supplyPct: 3 };

test("без clusterId продаёт крупнейшая linked, а не creator", async () => {
  replay();
  const { body } = await call({}, { report: { ...report, clusters: [creator, ...report.clusters] } });
  expect(body).toMatchObject({ ok: true, soldTokens: SOLD });
});

test("доля выпуска: продаём монеты известных кошельков", async () => {
  replay();
  // 0.5% от этого выпуска — ровно записанные 1.5M LOFI.
  const { body } = await call({ x: { source: "preset", supplyPct: 0.5 } }, { supply: "300000000000000000" });
  expect(body).toMatchObject({ ok: true, soldTokens: SOLD });
});

test("coinMetadata.supply пуст — продаём долю найденного выпуска (ADR-0022)", async () => {
  replay();
  const { body } = await call({ x: { source: "preset", supplyPct: 0.5 } }, { supply: null, search: "300000000000000000" });
  expect(body).toMatchObject({ ok: true, soldTokens: SOLD });
});

test("поиск выпуска отказал — 200 и ok:false, выпуск неизвестен", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { status, body } = await call({ x: { source: "preset", supplyPct: 0.5 } }, { supply: null, search: "down" });
  expect(status).toBe(200);
  expect(body).toEqual({ ok: false, reason: "The supply of the coin is unknown", curveUsd: null, leftUsd: null });
});

test("у известных кошельков меньше заданной доли — ok:false, а не продажа поменьше", async () => {
  replay(false);
  const { body } = await call({ x: { source: "preset", supplyPct: 1 } }, { supply: `1${"0".repeat(30)}` });
  expect(body).toEqual({ ok: false, reason: expect.stringContaining("less than 1%"), curveUsd: null, leftUsd: null });
});

test("крупнейший держатель — продаёт он один", async () => {
  replay(false);
  const largestHolder = { address: SELLERS[0]!, tokens: SOLD, supplyPct: 0.1 };
  const { body } = await call({ x: { source: "holder" } }, { report: { ...report, largestHolder } });
  expect(body).toMatchObject({ ok: true, soldTokens: SOLD });
  const coins = String(fetchMock.mock.calls[1]![1]?.body);
  expect(coins).toContain(SELLERS[0]);
  expect(coins).not.toContain(SELLERS[1]);
});

test.each([
  [{ x: { source: "holder" } }, {}, "No holder"],
  [{ x: { source: "cluster", clusterId: "linked-9" } }, {}, "No such linked group"],
  [{}, { report: { ...report, clusters: [creator] } }, "No such linked group"],
  [{}, { pools: [POOLS[0]!] }, "Only Cetus, Turbos, Bluefin and Momentum pools"],
])("продавать нечего или негде (%j) — 200 и ok:false с причиной", async (body, options, reason) => {
  const response = await call(body, options);
  expect(response.status).toBe(200);
  expect(response.body).toEqual({ ok: false, reason: expect.stringContaining(reason), curveUsd: null, leftUsd: null });
  expect(fetchMock).not.toHaveBeenCalled();
});

test("GeckoTerminal отказал, пулы лежат в кэше token — доказательство есть", async () => {
  replay();
  const { body } = await call({}, { cachedPools: POOLS, marketDown: true });
  expect(body).toMatchObject({ ok: true, pool: POOL });
});

test("пустой список в кэше token — спрашиваем пулы сами", async () => {
  replay();
  const { body } = await call({}, { cachedPools: [] });
  expect(body).toMatchObject({ ok: true, pool: POOL });
});

test("GeckoTerminal отказал и кэша нет — 503", async () => {
  const { status, body } = await call({}, { marketDown: true });
  expect(status).toBe(503);
  expect(body).toMatchObject({ error: { code: "UPSTREAM_UNAVAILABLE" } });
});

test("отказ симуляции — 200 и ok:false с причиной", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  fetchMock.mockRejectedValue(new TypeError("fetch failed"));
  const { status, body } = await call({});
  expect(status).toBe(200);
  expect(body).toEqual({ ok: false, reason: expect.stringContaining("data source failed"), curveUsd: null, leftUsd: null });
});

test.each([
  { coinType: "LOFI" },
  { amountUsd: 0 },
  { x: { source: "preset", supplyPct: 2 } },
  { x: { source: "whale" } },
])("неверный вход %j — INVALID_INPUT", async (input) => {
  const { status, body, quote } = await call(input);
  expect(status).toBe(400);
  expect(body).toMatchObject({ error: { code: "INVALID_INPUT" } });
  expect(quote).not.toHaveBeenCalled();
});
