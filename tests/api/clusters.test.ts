import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { clustersHandler } from "../../app/api/clusters/handler.ts";
import { schema } from "../../app/api/curve/handler.ts";
import { schema as stressSchema, stressHandler } from "../../app/api/stress/handler.ts";
import { memoryStore, type Store } from "../../lib/cache.ts";
import { route } from "../../lib/http.ts";
import { createSuiReader } from "../../lib/sui.ts";
import type { ClusterReport } from "../../src/contracts/clusters.ts";
import type { MarketData, Pool, Quoter } from "../../src/contracts/market.ts";
import type { SuiReader } from "../../src/contracts/sui.ts";

const read = (name: string) => JSON.parse(readFileSync(`tests/fixtures/sui/clusters/${name}.json`, "utf8"));
const { input, exchanges } = read("loom");
const report = read("loom-report");
const recorded: Record<string, unknown> = { ...exchanges, ...report.exchanges };

// Ответы на запросы readRights к LOOM не записаны: отдаём то, что маршрут из них берёт, — выпуск и создателя.
function rightsAnswer(query: string): unknown {
  if (query.includes("coinMetadata")) {
    return {
      checkpoint: { sequenceNumber: 1, timestamp: "2026-12-22T00:00:00.000Z" },
      coinMetadata: { decimals: 9, supply: report.supply },
    };
  }
  if (query.includes("TreasuryCap") || query.includes("objects(first: 1")) return { objects: { nodes: [] } };
  if (query.includes("previousTransaction { sender")) {
    return { object: { previousTransaction: {
      sender: { address: input.creator },
      effects: { objectChanges: { pageInfo: { hasNextPage: false }, nodes: [] } },
    } } };
  }
  return undefined;
}

const loom = () => {
  vi.stubGlobal("fetch", async (_: unknown, init?: RequestInit) => {
    const body = String(init?.body);
    const data = rightsAnswer((JSON.parse(body) as { query: string }).query);
    const answer = data ? { data } : recorded[body];
    if (!answer) throw new Error(`no recorded answer: ${body.slice(0, 200)}`);
    return new Response(JSON.stringify(answer));
  });
  const reader = createSuiReader({ url: "https://graphql.invalid", pauseMs: 0 });
  // Даты пулов (ADR-0020) в записи нет: по умолчанию нода пулы не знает, остаётся дата источника.
  return { ...reader, batch: dated({}, reader.batch) };
};

/** batch, у которого на запрос даты пула отвечает `dates`, остальное — `rest`. */
const dated = (dates: Record<string, string>, rest: SuiReader["batch"]): SuiReader["batch"] =>
  async <I, T>(items: I[], fragment: (item: I) => string, size: number) => {
    const asked = items.map((item) => /affectedObject:"(\w+)"/.exec(fragment(item))?.[1]);
    if (!asked[0]) return rest<I, T>(items, fragment, size);
    return asked.map((address) => {
      const timestamp = dates[address!];
      return { nodes: timestamp ? [{ effects: { timestamp } }] : [] } as T;
    });
  };

// Для поддельных читателей без сети: ни одного пула нода не знает.
const noDates = dated({}, async () => []);

const pool = (address: string, createdAt: string | null): Pool =>
  ({ address, dex: "cetus", pair: "LOOM / SUI", feePct: 0.25, tvlUsd: 100, volume24hUsd: 1, createdAt });
// Первый пул — самый старый, а не первый в списке. MarketData.price нет: маршрут цену не запрашивает (ADR-0015).
const market = {
  pools: async () => [pool("0x1", "2026-01-01T00:00:00Z"), pool(input.firstPool, "2025-01-01T00:00:00Z")],
  candles: async () => [],
} as unknown as MarketData;

const handle = (deps: { sui?: SuiReader; market?: MarketData; store?: Store } = {}) => {
  const store = deps.store ?? memoryStore();
  const get = route(schema, clustersHandler({ sui: deps.sui ?? loom(), market: deps.market ?? market }), { store });
  return async (type: string = input.coinType) => {
    const response = await get(new Request(`http://t/api/clusters?type=${encodeURIComponent(type)}`));
    return { status: response.status, body: (await response.json()) as ClusterReport };
  };
};

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test("отчёт по первому пулу: valueUsd всегда null, stamp — источник кластеров", async () => {
  const { status, body } = await handle()();
  expect(status).toBe(200);
  expect(body.clusters).toHaveLength(32);
  expect(body.clusters[0]).toMatchObject({ supplyPct: 0.1119, tokens: "1119066142916600" });
  expect(body.clusters.every((cluster) => cluster.valueUsd === null)).toBe(true);
  expect(body.stamp.source).toBe("Sui GraphQL");
});

test("создатель не определён — detail говорит, что группы creator нет", async () => {
  const live = loom();
  const sui: SuiReader = {
    query: <T>(document: string, variables?: Record<string, unknown>) =>
      document.includes("previousTransaction { sender")
        ? Promise.resolve({ object: { previousTransaction: null } } as T)
        : live.query<T>(document, variables),
    batch: (items, fragment, size) => live.batch(items, fragment, size),
    simulate: (tx, options) => live.simulate(tx, options),
  };
  const { body } = await handle({ sui })();
  expect(body.check.detail).toContain(". The creator is not identified, so there is no creator group.");
  expect((await handle()()).body.check.detail).not.toContain("not identified");
});

test("отказ чтения публикации: unknown о создателе не кэшируется и не затирает хороший отчёт", async () => {
  const recordedAt = (await handle()()).body.stamp.at;
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(recordedAt) });
  let down = true;
  const live = loom();
  const sui: SuiReader = {
    query: <T>(document: string, variables?: Record<string, unknown>) =>
      down && document.includes("previousTransaction { sender")
        ? Promise.reject(new Error("429"))
        : live.query<T>(document, variables),
    batch: (items, fragment, size) => live.batch(items, fragment, size),
    simulate: (tx, options) => live.simulate(tx, options),
  };
  const get = handle({ sui });
  expect((await get()).body.check.detail).toContain("could not be looked up");
  down = false;
  const good = (await get()).body;
  expect(good.check.detail).not.toContain("creator group");
  down = true;
  vi.advanceTimersByTime(601_000);
  expect((await get()).body).toEqual(good);
});

test("лаунчпад — unknown", async () => {
  const sui = {
    query: async (document: string) => rightsAnswer(document) ?? (document.startsWith("{ checkpoint")
      ? { checkpoint: { sequenceNumber: document.includes("sequenceNumber:") ? 0 : 1_000_000,
          timestamp: document.includes("sequenceNumber:") ? "2026-12-19T00:00:00Z" : "2026-12-22T00:00:00Z" } }
      : { object: { asMoveObject: { contents: { type: { repr: "0x1::move_pump::Pool<0x2::m::M>" } } } },
          transactions: { pageInfo: { hasNextPage: false }, nodes: [] } }),
    batch: noDates,
  } as unknown as SuiReader;
  const { body } = await handle({ sui })();
  expect(body.check).toMatchObject({ status: "unknown", detail: expect.stringContaining("Launchpad") });
  expect(body.clusters).toEqual([]);
});

test("первый пул не найден — unknown, кластеры не ищем", async () => {
  const down = { pools: async () => { throw new Error("down"); } } as unknown as MarketData;
  const { status, body } = await handle({ market: down })();
  expect(status).toBe(200);
  expect(body.check).toMatchObject({ status: "unknown", source: "GeckoTerminal" });
  expect(body.analysedWallets).toBe(0);
});

test.each(["GeckoTerminal", "Sui GraphQL"])(
  "отказ %s после хорошего ответа — прошлый отчёт с прежним stamp, старше суток — unknown",
  async (failing) => {
    // Время отчёта — время чекпоинта из записи, поэтому часы ставим по нему.
    const recordedAt = (await handle()()).body.stamp.at;
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(recordedAt) });
    let down = false;
    const live = loom();
    const fail = () => Promise.reject(Object.assign(new Error("429"), { code: "UPSTREAM_UNAVAILABLE" }));
    // Права читаются (query с ними живой), отказывают только запросы самих кластеров.
    const sui: SuiReader = {
      query: <T>(document: string, variables?: Record<string, unknown>) =>
        down && failing === "Sui GraphQL" && !rightsAnswer(document) ? fail() : live.query<T>(document, variables),
      batch: (items, fragment, size) => (down && failing === "Sui GraphQL" ? fail() : live.batch(items, fragment, size)),
      simulate: (tx, options) => live.simulate(tx, options),
    };
    const get = handle({ sui, market: { ...market, pools: (coin) => (down && failing === "GeckoTerminal" ? fail() : market.pools(coin)) } });
    const good = (await get()).body;
    expect(good.check.status).not.toBe("unknown");
    down = true;
    vi.advanceTimersByTime(601_000);
    expect((await get()).body).toEqual(good);
    vi.advanceTimersByTime(86_400_000);
    expect((await get()).body).toMatchObject({ check: { status: "unknown" }, clusters: [] });
  },
);

test("отказ источника на холодном кэше: unknown не держим, следующий запрос считает заново", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  let down = true;
  const pools = vi.fn(async (coin: string) => {
    if (down) throw new Error("down");
    return market.pools(coin);
  });
  const get = handle({ market: { ...market, pools } });
  expect((await get()).body.check.status).toBe("unknown");
  down = false;
  expect((await get()).body.clusters).toHaveLength(32);
  await get();
  expect(pools).toHaveBeenCalledTimes(2);
});

test("GeckoTerminal отказал — пулы из кэша /api/token, отчёт полный и кэшируется на обычный срок", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const store = memoryStore();
  const value = { liquidity: { pools: await market.pools(input.coinType) } };
  await store.set(`cache:token:${input.coinType}`, JSON.stringify({ value, at: new Date().toISOString() }), 600);
  const pools = vi.fn(async (): Promise<Pool[]> => {
    throw new Error("429");
  });
  const get = handle({ market: { ...market, pools }, store });
  const first = (await get()).body;
  expect(first.clusters).toHaveLength(32);
  vi.advanceTimersByTime(599_000);
  expect((await get()).body).toEqual(first);
  expect(pools).toHaveBeenCalledTimes(1);
});

// У первого пула источник даты не знает.
const undated = {
  ...market,
  pools: async () => [pool("0x1", "2026-01-01T00:00:00Z"), pool(input.firstPool, null)],
} as MarketData;
const chainDates = { [input.firstPool]: "2025-01-01T00:00:00Z" };

test("пул без даты у источника получает дату из сети, свечи не запрашиваются", async () => {
  const candles = vi.fn(market.candles);
  const live = loom();
  const sui: SuiReader = { ...live, batch: dated(chainDates, live.batch) };
  const { body } = await handle({ sui, market: { ...undated, candles } })();
  expect(body.clusters).toHaveLength(32);
  expect(candles).not.toHaveBeenCalled();
});

test("сеть отказала на датах пулов — прошлый отчёт с прежним stamp", async () => {
  const recordedAt = (await handle()()).body.stamp.at;
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(recordedAt) });
  let down = false;
  const live = loom();
  const batch = dated(chainDates, live.batch);
  const sui: SuiReader = {
    ...live,
    batch: (items, fragment, size) => (down ? Promise.reject(new Error("429")) : batch(items, fragment, size)),
  };
  const get = handle({ sui, market: undated });
  const good = (await get()).body;
  expect(good.clusters).toHaveLength(32);
  down = true;
  vi.advanceTimersByTime(601_000);
  expect((await get()).body).toEqual(good);
});

test("выпуск монеты неизвестен — unknown, кластеры не ищем", async () => {
  const sui = {
    query: async (document: string) => (document.includes("coinMetadata")
      ? { checkpoint: { sequenceNumber: 1, timestamp: "2026-12-22T00:00:00Z" }, coinMetadata: { decimals: 9, supply: null } }
      : rightsAnswer(document)),
    batch: noDates,
  } as unknown as SuiReader;
  const { body } = await handle({ sui })();
  expect(body.check).toMatchObject({ status: "unknown", detail: expect.stringContaining("supply") });
  expect(body.analysedWallets).toBe(0);
});

/** coinMetadata.supply пуст, выпуск лежит в объекте из публикации; `down` — источник отказывает на поиске (ADR-0022). */
function wrappedSupply() {
  const state = { down: false, searches: 0 };
  const reader = loom();
  const sui: SuiReader = {
    ...reader,
    query: async <T>(document: string, variables?: Record<string, unknown>) => {
      if (document.includes("coinMetadata")) {
        return { checkpoint: { sequenceNumber: 1, timestamp: "2026-12-22T00:00:00Z" }, coinMetadata: { decimals: 9, supply: null } } as T;
      }
      // Поиск выпуска: объект из публикации с полем Supply<LOOM>.
      const holder = { asMoveObject: { contents: { json: { total: { value: report.supply } } } } };
      if (document.includes("extract(")) {
        const field = { type: { repr: `0x2::balance::Supply<${input.coinType}>` }, json: { value: report.supply } };
        return { object: { asMoveObject: { contents: { p0: field } } } } as T;
      }
      if (document.includes("previousTransaction { sender")) {
        return { object: { previousTransaction: { sender: { address: input.creator }, effects: {
          objectChanges: { pageInfo: { hasNextPage: false }, nodes: [{ address: "0xcap", outputState: holder }] },
        } } } } as T;
      }
      if (variables?.id === "0xcap") {
        state.searches += 1;
        if (state.down) throw new Error("429");
        return { object: holder, transactions: { nodes: [] } } as T;
      }
      return reader.query<T>(document, variables);
    },
  };
  return { sui, state };
}

test("coinMetadata.supply пуст — доли считаем от выпуска из readRights (ADR-0022)", async () => {
  const { body } = await handle(wrappedSupply())();
  expect(body.clusters[0]).toMatchObject({ supplyPct: 0.1119 });
});

test("поиск выпуска отказал: хороший отчёт не затирается", async () => {
  const recordedAt = (await handle()()).body.stamp.at;
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(recordedAt) });
  const { sui, state } = wrappedSupply();
  const get = handle({ sui });
  const good = (await get()).body;
  state.down = true;
  vi.advanceTimersByTime(601_000);
  expect((await get()).body).toEqual(good);
});

test("поиск выпуска отказал на холодном кэше: unknown не держим, следующий запрос ищет заново", async () => {
  const { sui, state } = wrappedSupply();
  state.down = true;
  const get = handle({ sui });
  expect((await get()).body.check).toMatchObject({ status: "unknown", detail: expect.stringContaining("supply") });
  state.down = false;
  expect((await get()).body.clusters[0]).toMatchObject({ supplyPct: 0.1119 });
  expect(state.searches).toBe(2);
});

test("монеты нет — TOKEN_NOT_FOUND", async () => {
  const sui = {
    query: async (document: string) => (document.includes("coinMetadata")
      ? { checkpoint: { sequenceNumber: 1, timestamp: "2026-12-22T00:00:00Z" }, coinMetadata: null }
      : rightsAnswer(document)),
    batch: noDates,
  } as unknown as SuiReader;
  expect(await handle({ sui })()).toMatchObject({ status: 404, body: { error: { code: "TOKEN_NOT_FOUND" } } });
});

test("повтор берётся из кэша, через 10 минут считается заново", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const pools = vi.fn(market.pools);
  const get = handle({ market: { ...market, pools } });
  const first = await get();
  vi.advanceTimersByTime(599_000);
  expect(await get()).toEqual(first);
  expect(pools).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(2_000);
  await get();
  expect(pools).toHaveBeenCalledTimes(2);
});

test("неверный вход — INVALID_INPUT", async () => {
  expect(await handle()("LOOM")).toMatchObject({ status: 400, body: { error: { code: "INVALID_INPUT" } } });
});

// Полный обход держателей (ADR-0024).
const scanned = { address: "0xwhale", tokens: "5000000000000000", supplyPct: 0.5 };
const scan = JSON.stringify({
  top: [scanned, { address: "0xsecond", tokens: "1", supplyPct: 0 }], objects: 2,
  stamp: { source: "Sui GraphQL", at: "2026-12-21T10:00:00Z" },
});
const withKey = async (value: string) => {
  const store = memoryStore();
  await store.set(`holders:${input.coinType}`, value, 600);
  return store;
};
const fromScan = { ...scanned, scannedAt: "2026-12-21T10:00:00Z" };

test("ключ holders: — largestHolder из полного обхода со scannedAt", async () => {
  const { body } = await handle({ store: await withKey(scan) })();
  expect(body.largestHolder).toEqual(fromScan);
  expect(body.clusters).toHaveLength(32);
});

test.each(["первого пула", "выпуска"])("нет %s — кластеры не ищем, но largestHolder из обхода", async (missing) => {
  const noSupply = {
    query: async (document: string) => (document.includes("coinMetadata")
      ? { checkpoint: { sequenceNumber: 1, timestamp: "2026-12-22T00:00:00Z" }, coinMetadata: { decimals: 9, supply: null } }
      : rightsAnswer(document)),
    batch: noDates,
  } as unknown as SuiReader;
  const noPools = { pools: async () => [] } as unknown as MarketData;
  const deps = missing === "выпуска" ? { sui: noSupply } : { market: noPools };
  const { body } = await handle({ ...deps, store: await withKey(scan) })();
  expect(body).toMatchObject({ check: { status: "unknown" }, analysedWallets: 0 });
  expect(body.largestHolder).toEqual(fromScan);
});

test.each([
  "не JSON", "null", "{}", JSON.stringify({ top: [], stamp: { source: "Sui GraphQL", at: "2026-12-21T10:00:00Z" } }),
  JSON.stringify({ top: [{ ...scanned, tokens: "1.5" }], stamp: { source: "Sui GraphQL", at: "2026-12-21T10:00:00Z" } }),
])("негодное значение holders: (%s) — ответ как без ключа", async (value) => {
  const usual = (await handle()()).body;
  expect(usual.largestHolder).not.toHaveProperty("scannedAt");
  expect((await handle({ store: await withKey(value) })()).body).toEqual(usual);
});

test("/api/stress с holder берёт кошелёк из обхода", async () => {
  const store = await withKey(scan);
  await handle({ store })();
  const quote = vi.fn<Quoter["quote"]>(async (_from, _to, amount) =>
    ({ amountOut: amount, at: "2026-12-22T00:00:00Z" }) as Awaited<ReturnType<Quoter["quote"]>>);
  const post = route(stressSchema, stressHandler({ sui: loom(), quoter: { quote } }), { store });
  const body = JSON.stringify({ coinType: input.coinType, amountUsd: 100, x: { source: "holder" } });
  expect((await post(new Request("http://t/api/stress", { method: "POST", body }))).status).toBe(200);
  expect(quote.mock.calls.map((call) => call[2])).toContain(BigInt(scanned.tokens));
});
