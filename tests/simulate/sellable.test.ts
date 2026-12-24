import { readFileSync } from "node:fs";
import { AggregatorClient, Env } from "@cetusprotocol/aggregator-sdk";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createQuoter } from "../../lib/market.ts";
import { checkSellable } from "../../lib/simulate.ts";
import { createSuiReader } from "../../lib/sui.ts";

// Настоящие SuiReader, Quoter и AggregatorClient поверх записей живых проверок $LOFI и AUSD (2026-12-22): подменён только fetch.
// Порядок: котировка покупки, котировка продажи, сборка транзакции (2 запроса), симуляция.
interface Exchange {
  request: unknown;
  status: number;
  response: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}
const LOFI = "0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503::LOFI::LOFI";
const AUSD = "0x2053d08c1e2bd02791056171aab0fd12bd7cd7efad2ab8f6b9c8902f14df2ff2::ausd::AUSD";
const read = (path: string) => JSON.parse(readFileSync(`tests/fixtures/${path}.json`, "utf8"));
const recorded = (name = "lofi"): Exchange[] => read(`sui/sellable/${name}`);
const [BUY, SELL, SIMULATE] = [0, 1, 4];
const fetchMock = vi.fn<typeof fetch>();

/** Отдаёт записанные ответы по порядку; GraphQL — только на записанные запросы. */
const replay = (exchanges: Exchange[]) =>
  fetchMock.mockImplementation(async (_, init) => {
    const next = exchanges.shift();
    if (init?.body) expect(JSON.parse(String(init.body))).toEqual(next?.request);
    return new Response(JSON.stringify(next?.response), { status: next?.status });
  });

/** Проба, которую сеть отклонила: ответ с отказом — из записи аборта тестов sui. */
const rejected = () => {
  const exchanges = recorded();
  const abort = (read("sui/simulate-abort") as Exchange[]).find((e) => e.response.data?.simulateTransaction?.outputs !== undefined)!;
  exchanges[SIMULATE]!.response = abort.response;
  return exchanges;
};

/** Проба, в которой котировка пустая: дальше неё дело не идёт. */
const noRoute = (step: number) => {
  const exchanges = recorded().slice(0, step + 1);
  exchanges[step]!.response = read("cetus/no-route");
  return exchanges;
};

/** Проба, которая не собралась: на незнакомом DEX в маршруте routerSwap бросает. */
const notBuilt = () => {
  const exchanges = recorded().slice(0, SELL + 1);
  exchanges[SELL]!.response.data.paths[0].provider = "NOPE";
  return exchanges;
};

/** Проба, на симуляции которой Sui GraphQL не ответил. */
const timedOut = () => {
  const exchanges = recorded();
  exchanges[SIMULATE]!.response = { data: null, errors: [{ message: "Request timed out" }] };
  return exchanges;
};

const quotes = () => fetchMock.mock.calls.filter(([url]) => String(url).includes("/find_routes")).length;

const run = (coinType = LOFI) => {
  const client = new SuiGrpcClient({ network: "mainnet", baseUrl: "https://grpc.invalid" });
  return checkSellable(
    createSuiReader({ url: "https://graphql.mainnet.sui.io/graphql", pauseMs: 1 }),
    createQuoter({ client, signer: `0x${"0".repeat(64)}` }),
    coinType,
    new AggregatorClient({ client, env: Env.Mainnet }),
  );
};

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test.each([
  ["обычная монета", "lofi", LOFI],
  ["монета с почти пустым пулом Cetus к SUI", "ausd", AUSD],
])("%s — ok с номером чекпоинта, второй пробы нет", async (_, name, coinType) => {
  const exchanges = recorded(name);
  const checkpoint = exchanges[SIMULATE]!.response.data.checkpoint.sequenceNumber;
  replay(exchanges);
  const result = await run(coinType);
  expect(result).toMatchObject({ id: "sellable", status: "ok", detail: expect.stringContaining(String(checkpoint)) });
  expect(exchanges).toEqual([]);
  expect(quotes()).toBe(2);
  expect(fetchMock).toHaveBeenCalledTimes(SIMULATE + 1);
  expect(console.error).not.toHaveBeenCalled();
});

test.each([
  ["сеть отклонила", rejected, "abort code: 0"],
  ["нет маршрута покупки", () => noRoute(BUY), "No market to sell this coin"],
  ["нет маршрута продажи", () => noRoute(SELL), "No market to sell this coin"],
])("первая проба: %s, вторая прошла — ok, первый отказ в логе", async (_, failed, reason) => {
  const exchanges = [...failed(), ...recorded()];
  replay(exchanges);
  expect(await run()).toMatchObject({ status: "ok", source: "Sui GraphQL" });
  expect(exchanges).toEqual([]);
  expect(console.error).toHaveBeenCalledTimes(1);
  expect(console.error).toHaveBeenCalledWith(expect.stringContaining(LOFI));
  expect(console.error).toHaveBeenCalledWith(expect.stringContaining(reason));
});

test.each([
  ["не собралась", notBuilt, "Cetus Aggregator"],
  ["осталась без ответа Sui GraphQL", timedOut, "Sui GraphQL"],
  ["осталась без ответа Cetus API", () => [], "Cetus Aggregator"],
])("первая проба отказала, вторая %s — unknown", async (_, second, source) => {
  const exchanges = [...rejected(), ...second()];
  replay(exchanges);
  expect(await run()).toMatchObject({ status: "unknown", detail: expect.stringContaining("Could not check sellability"), source });
  expect(exchanges).toEqual([]);
});

test("сеть отклоняет перевод обе пробы — danger с текстом второго отказа", async () => {
  const exchanges = [...noRoute(SELL), ...rejected()];
  replay(exchanges);
  expect(await run()).toMatchObject({ status: "danger", detail: expect.stringContaining("abort code: 0"), source: "Sui GraphQL" });
  expect(exchanges).toEqual([]);
});

test("сам SUI — ok без запросов", async () => {
  expect(await run("0x2::sui::SUI")).toMatchObject({ status: "ok", detail: expect.stringContaining("quote currency") });
  expect(fetchMock).not.toHaveBeenCalled();
});

test.each([
  ["покупки", BUY],
  ["продажи", SELL],
])("обе пробы без маршрута %s — danger «нет рынка»", async (_, step) => {
  const exchanges = [...noRoute(step), ...noRoute(step)];
  replay(exchanges);
  expect(await run()).toMatchObject({ status: "danger", detail: "No market to sell this coin", source: "Cetus Aggregator" });
  expect(exchanges).toEqual([]);
});

test("отказ Cetus API — unknown, а не danger", async () => {
  fetchMock.mockRejectedValue(new TypeError("fetch failed"));
  expect(await run()).toMatchObject({ status: "unknown", source: "Cetus Aggregator" });
});

test("отказ Sui GraphQL на симуляции — unknown", async () => {
  replay(timedOut());
  expect(await run()).toMatchObject({ status: "unknown", source: "Sui GraphQL" });
});

test("транзакция не собралась — unknown", async () => {
  replay(notBuilt());
  expect(await run()).toMatchObject({ status: "unknown", source: "Cetus Aggregator" });
  expect(fetchMock).toHaveBeenCalledTimes(SELL + 1);
});
