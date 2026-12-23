import { readFileSync } from "node:fs";
import type { AggregatorClient } from "@cetusprotocol/aggregator-sdk";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { schema } from "../../app/api/curve/handler.ts";
import type { Deps } from "../../app/api/full.ts";
import { tokenHandler } from "../../app/api/token/handler.ts";
import { memoryStore } from "../../lib/cache.ts";
import { route } from "../../lib/http.ts";
import { createSuiReader } from "../../lib/sui.ts";
import { LP_VOLUME_BUDGET_MS } from "../../lib/thresholds.ts";
import type { TokenResponse } from "../../src/contracts/api.ts";
import type { Quoter, Trade } from "../../src/contracts/market.ts";
import type { SuiReader } from "../../src/contracts/sui.ts";

interface Exchange { request: { query: string }; response: { data: unknown } }
const read = (name: string) =>
  JSON.parse(readFileSync(`tests/fixtures/sui/rights/${name}.json`, "utf8")) as { coinType: string; exchanges: Exchange[] };

/** Записанные ответы mainnet на запросы readRights; незаписанный запрос — отказ источника. */
const recordedSui = (name: string): SuiReader => ({
  async query(document: string) {
    const hit = read(name).exchanges.find((e) => e.request.query === document);
    if (!hit) throw new Error("unrecorded query");
    return hit.response.data;
  },
}) as unknown as SuiReader;
const downSui = { query: async () => { throw new Error("down"); } } as unknown as SuiReader;

const trade = (side: Trade["side"]): Trade => ({ at: "2026-12-22T10:00:00Z", address: "0xa", side, usd: 100 });
const trades = [trade("buy"), trade("sell")];

/** Права — из записи прав, пул и позиции — из записи LP пула LOFI/SUI. */
function lpSui(): SuiReader {
  const log = JSON.parse(readFileSync("tests/fixtures/sui/lp/lofi-cetus.json", "utf8")) as { request: unknown; response: unknown }[];
  const answers = new Map(log.map((e) => [JSON.stringify(e.request), JSON.stringify(e.response)]));
  vi.stubGlobal("fetch", async (_: unknown, init: { body: string }) =>
    new Response(answers.get(init.body) ?? '{"errors":[{"message":"not recorded"}]}', { headers: { "content-type": "application/json" } }));
  const rights = recordedSui("lofi");
  const lp = createSuiReader({ url: "http://sui.test" });
  return {
    query: (document: string, variables?: Record<string, unknown>) =>
      variables && ("pool" in variables || "table" in variables) ? lp.query(document, variables) : rights.query(document, variables),
    batch: lp.batch,
  } as unknown as SuiReader;
}

// Без маршрута checkSellable отвечает danger и до агрегатора не доходит.
const quoter: Quoter = { quote: async () => null };
const pool = { address: "0x1", dex: "cetus", pair: "LOFI / SUI", feePct: 0.25, tvlUsd: 100, volume24hUsd: 1, createdAt: "2025-01-01T00:00:00Z" };
const market = { pools: async () => [pool], candles: async () => [], trades: async () => trades } as unknown as Deps["market"];
const lpPool = { ...pool, address: "0xd6918afa64d432b84b48088d165b0dda0b7459463a7d66365f7ff890cae22d2d" };
const downMarket = { pools: async () => { throw new Error("down"); } } as unknown as Deps["market"];

const handle = (deps: { sui?: SuiReader; quoter?: Quoter; market?: Deps["market"] } = {}) => {
  const get = route(
    schema,
    tokenHandler({ sui: recordedSui("lofi"), quoter, market, aggregator: {} as AggregatorClient, ...deps }),
    { store: memoryStore() },
  );
  return async (type = read("lofi").coinType) => {
    const response = await get(new Request(`http://t/api/token?type=${encodeURIComponent(type)}`));
    return { status: response.status, body: (await response.json()) as TokenResponse };
  };
};

const statuses = ({ rights, sellable, liquidity }: TokenResponse) =>
  [...rights.checks, sellable, liquidity.feeCheck].map((check) => check.status);

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test("все части на месте", async () => {
  const { status, body } = await handle()();
  expect(status).toBe(200);
  expect(statuses(body)).toEqual(["ok", "ok", "ok", "danger", "ok"]);
  expect(body.rights.token.symbol).toBe("LOFI");
});

test.each([
  ["права", { sui: downSui }, ["unknown", "unknown", "unknown", "danger", "ok"]],
  ["продаваемость", { quoter: { quote: async () => { throw new Error("down"); } } }, ["ok", "ok", "ok", "unknown", "ok"]],
  ["ликвидность", { market: downMarket }, ["ok", "ok", "ok", "danger", "unknown"]],
])("упали %s — остальное на месте", async (_name, deps, expected) => {
  const { status, body } = await handle(deps)();
  expect(status).toBe(200);
  expect(statuses(body)).toEqual(expected);
});

test("концентрация LP и объём главного пула в ответе (ADR-0010)", async () => {
  const { body } = await handle({ sui: lpSui(), market: { ...market, pools: async () => [lpPool] } })();
  expect(body.lp).toMatchObject({ id: "lp", detail: expect.stringContaining("69.8% is in wrapped positions") });
  expect(body.volume).toMatchObject({ id: "volume", status: "warn" });
});

test("отказали сделки — volume unknown, LP и остальное на месте", async () => {
  const down = { ...market, pools: async () => [lpPool], trades: () => Promise.reject(new Error("429")) };
  const { status, body } = await handle({ sui: lpSui(), market: down })();
  expect(status).toBe(200);
  expect(body.volume).toMatchObject({ status: "unknown" });
  expect(body.lp!.detail).toContain("wrapped positions");
  expect(statuses(body)).toEqual(["ok", "ok", "ok", "danger", "ok"]);
});

test("отказал LP — lp unknown, объём и остальное на месте", async () => {
  // Запросов LP нет в записи прав: для них источник отказал.
  const { status, body } = await handle()();
  expect(status).toBe(200);
  expect(body.lp).toMatchObject({ status: "unknown", detail: "Sui GraphQL is unavailable" });
  expect(body.volume).toMatchObject({ status: "warn" });
  expect(statuses(body)).toEqual(["ok", "ok", "ok", "danger", "ok"]);
});

test("обе проверки висят — по бюджету unknown, остальное отдано", async () => {
  vi.useFakeTimers();
  const rights = recordedSui("lofi");
  const hang = () => new Promise<never>(() => {});
  const sui = {
    query: (document: string, variables?: Record<string, unknown>) =>
      variables && "pool" in variables ? hang() : rights.query(document, variables),
  } as unknown as SuiReader;
  const pending = handle({ sui, market: { ...market, trades: hang } })();
  await vi.advanceTimersByTimeAsync(LP_VOLUME_BUDGET_MS);
  const { body } = await pending;
  expect([body.lp!.status, body.volume!.status]).toEqual(["unknown", "unknown"]);
  expect(statuses(body)).toEqual(["ok", "ok", "ok", "danger", "ok"]);
});

test("монеты нет — TOKEN_NOT_FOUND", async () => {
  const missing = read("missing");
  expect(await handle({ sui: recordedSui("missing") })(missing.coinType))
    .toMatchObject({ status: 404, body: { error: { code: "TOKEN_NOT_FOUND" } } });
});

test("повтор берётся из кэша, через 60 с считается заново", async () => {
  vi.useFakeTimers();
  const pools = vi.fn(market.pools);
  const get = handle({ market: { ...market, pools } });
  const first = await get();
  vi.advanceTimersByTime(59_000);
  expect(await get()).toEqual(first);
  expect(pools).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(2_000);
  await get();
  expect(pools).toHaveBeenCalledTimes(2);
});

test("неверный вход — INVALID_INPUT", async () => {
  expect(await handle()("SUI")).toMatchObject({ status: 400, body: { error: { code: "INVALID_INPUT" } } });
});

test("права не прочитались — decimals null, а не 0 (ADR-0018)", async () => {
  const { body } = await handle({ sui: downSui })();
  expect(body.rights.token.decimals).toBeNull();
});

test("источник отказал после хорошего ответа — прошлые права и ликвидность с их stamp, но не старше суток", async () => {
  // Время прав — время чекпоинта из записи.
  const recorded = (await handle()()).body.rights.stamp.at;
  vi.useFakeTimers({ now: new Date(recorded) });
  let down = false;
  const fail = () => Promise.reject(new Error("down"));
  const live = recordedSui("lofi");
  const get = handle({
    sui: { query: (document: string) => (down ? fail() : live.query(document)) } as unknown as SuiReader,
    market: { ...market, pools: () => (down ? fail() : market.pools("")) },
  });
  const good = (await get()).body;
  down = true;
  vi.advanceTimersByTime(61_000);
  const { body } = await get();
  expect(body.rights).toEqual(good.rights);
  expect(body.liquidity).toEqual(good.liquidity);
  vi.advanceTimersByTime(86_400_000);
  expect(statuses((await get()).body)).toEqual(["unknown", "unknown", "unknown", "danger", "unknown"]);
});

test("отказал один запрос прав — прошлые права целиком, свежая ликвидность", async () => {
  const recorded = (await handle()()).body.rights.stamp.at;
  vi.useFakeTimers({ now: new Date(recorded) });
  let down = false;
  const live = recordedSui("lofi");
  const query = (document: string) =>
    down && document.includes("objects(first: 1") ? Promise.reject(new Error("429")) : live.query(document);
  const get = handle({ sui: { query } as unknown as SuiReader });
  const good = (await get()).body;
  down = true;
  vi.advanceTimersByTime(61_000);
  const { body } = await get();
  expect(body.rights).toEqual(good.rights);
  expect(body.liquidity.stamp.at).not.toBe(good.liquidity.stamp.at);
});

test("отказал один запрос прав, а свежая проверка строже прошлой — прошлые права не берём", async () => {
  const recorded = (await handle()()).body.rights.stamp.at;
  vi.useFakeTimers({ now: new Date(recorded) });
  let changed = false;
  const live = recordedSui("lofi");
  // Монета стала регулируемой (freeze: ok → danger), и тут же не прочиталась публикация пакета.
  const query = async (document: string) => {
    if (changed && document.includes("previousTransaction { sender")) throw new Error("429");
    const data = await live.query(document);
    if (!changed || !document.includes("coinMetadata(")) return data;
    const meta = data as { coinMetadata: object };
    return { ...meta, coinMetadata: { ...meta.coinMetadata, regulatedState: "REGULATED" } };
  };
  const get = handle({ sui: { query } as unknown as SuiReader });
  await get();
  changed = true;
  vi.advanceTimersByTime(61_000);
  expect((await get()).body.rights.checks.map((check) => check.status)).toEqual(["ok", "danger", "unknown"]);
});

test("отказал поиск выпуска — прежний выпуск сохраняется, но не дольше суток (ADR-0022)", async () => {
  // Срок выпуска идёт от времени в записи прав: на настоящих часах тест проходил бы только 12 часов после неё.
  const recorded = (await handle()()).body.rights.stamp.at;
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(recorded) });
  let down = false;
  const live = recordedSui("lofi");
  const holder = { asMoveObject: { contents: { json: { total: { value: "1000" } } } } };
  const query = async (document: string) => {
    // Выпуска в метаданных нет, он в объекте из публикации.
    if (document.includes("coinMetadata(")) {
      const meta = (await live.query(document)) as { coinMetadata: object };
      return { ...meta, coinMetadata: { ...meta.coinMetadata, supply: null } };
    }
    if (document.includes("previousTransaction { sender")) {
      return { object: { previousTransaction: { sender: null, effects: {
        objectChanges: { pageInfo: { hasNextPage: false }, nodes: [{ address: "0xcap", outputState: holder }] },
      } } } };
    }
    if (document.includes("extract(")) {
      const field = { type: { repr: `0x2::balance::Supply<${read("lofi").coinType}>` }, json: { value: "1000" } };
      return { object: { asMoveObject: { contents: { p0: field } } } };
    }
    if (document.includes("outputState")) {
      if (down) throw new Error("429");
      return { object: holder, transactions: { nodes: [] } };
    }
    return live.query(document);
  };
  const get = handle({ sui: { query } as unknown as SuiReader });
  expect((await get()).body.rights.token.supply).toBe("1000");
  down = true;
  vi.advanceTimersByTime(61_000);
  expect((await get()).body.rights.token.supply).toBe("1000");
  // Права перечитываются и свежи, а срок выпуска идёт от его чтения.
  vi.advanceTimersByTime(43_200_000);
  const { body } = await get();
  expect(body.rights.token.supply).toBe("1000");
  expect(body).not.toHaveProperty("supplyAt");
  vi.advanceTimersByTime(43_200_000);
  expect((await get()).body.rights.token.supply).toBeNull();
});

test("пулы не прочитались — detail lp и volume говорит об отказе, а не «пулов нет»", async () => {
  const { body } = await handle({ market: downMarket })();
  for (const check of [body.lp!, body.volume!]) {
    expect(check).toMatchObject({ status: "unknown", detail: "Could not read the pools: GeckoTerminal is unavailable" });
  }
});

test.each(["пулы", "сделки и LP"])("отказали %s после хорошего ответа — прежние lp и volume, не старше суток", async (what) => {
  vi.useFakeTimers({ now: new Date("2026-12-22T10:00:00Z"), toFake: ["Date"] });
  let down = false;
  const fail = () => Promise.reject(new Error("429"));
  const live = lpSui();
  const sui = {
    query: (document: string, variables?: Record<string, unknown>) =>
      down && variables && "pool" in variables ? fail() : live.query(document, variables),
    batch: live.batch,
  } as unknown as SuiReader;
  const get = handle({
    sui,
    market: {
      ...market,
      pools: async () => (down && what === "пулы" ? fail() : [lpPool]),
      trades: async () => (down ? fail() : trades),
    },
  });
  const good = (await get()).body;
  expect(good).not.toHaveProperty("lpAt");
  down = true;
  const kept = (check: TokenResponse["lp"]) => ({ ...check, detail: `${check!.detail}; as of 2026-12-22T10:00:00.000Z` });
  // Дважды: перенесённое переносится дальше с тем же временем чтения.
  for (let i = 0; i < 2; i++) {
    vi.advanceTimersByTime(61_000);
    const { body } = await get();
    expect(body.lp).toEqual(kept(good.lp));
    expect(body.volume).toEqual(kept(good.volume));
    expect(body).not.toHaveProperty("volumeAt");
  }
  vi.advanceTimersByTime(86_400_000);
  const { body } = await get();
  expect([body.lp!.status, body.volume!.status]).toEqual(["unknown", "unknown"]);
});

test("главный пул сменился — прежние lp и volume не переносим", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  let down = false;
  const get = handle({
    market: {
      ...market,
      pools: async () => [down ? { ...pool, address: "0x2" } : pool],
      trades: async () => (down ? Promise.reject(new Error("429")) : trades),
    },
  });
  await get();
  down = true;
  vi.advanceTimersByTime(61_000);
  expect((await get()).body.volume).toMatchObject({ status: "unknown" });
});
