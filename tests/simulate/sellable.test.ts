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
const [SELL, SIMULATE] = [1, 4];
const fetchMock = vi.fn<typeof fetch>();

/** Отдаёт записанные ответы по порядку; GraphQL — только на записанные запросы. */
const replay = (exchanges: Exchange[]) =>
  fetchMock.mockImplementation(async (_, init) => {
    const next = exchanges.shift();
    if (init?.body) expect(JSON.parse(String(init.body))).toEqual(next?.request);
    return new Response(JSON.stringify(next?.response), { status: next?.status });
  });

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
});
afterEach(() => vi.unstubAllGlobals());

test.each([
  ["обычная монета", "lofi", LOFI],
  ["монета с почти пустым пулом Cetus к SUI", "ausd", AUSD],
])("%s — ok с номером чекпоинта", async (_, name, coinType) => {
  const exchanges = recorded(name);
  const checkpoint = exchanges[SIMULATE]!.response.data.checkpoint.sequenceNumber;
  replay(exchanges);
  const result = await run(coinType);
  expect(result).toMatchObject({ id: "sellable", status: "ok", detail: expect.stringContaining(String(checkpoint)) });
  expect(exchanges).toEqual([]);
});

test("сеть отклоняет перевод — danger с текстом отказа", async () => {
  const exchanges = recorded();
  // Ответ с отказом — из записи аборта тестов sui.
  const abort = (read("sui/simulate-abort") as Exchange[]).find((e) => e.response.data?.simulateTransaction?.outputs !== undefined)!;
  exchanges[SIMULATE]!.response = abort.response;
  replay(exchanges);
  const result = await run();
  expect(result).toMatchObject({ status: "danger", detail: expect.stringContaining("abort code: 0") });
});

test("сам SUI — ok без запросов", async () => {
  expect(await run("0x2::sui::SUI")).toMatchObject({ status: "ok", detail: expect.stringContaining("quote currency") });
  expect(fetchMock).not.toHaveBeenCalled();
});

test("нет маршрута продажи — danger «нет рынка»", async () => {
  const exchanges = recorded().slice(0, SELL + 1);
  exchanges[SELL]!.response = read("cetus/no-route");
  replay(exchanges);
  expect(await run()).toMatchObject({ status: "danger", detail: "No market to sell this coin" });
});

test("отказ Cetus API — unknown, а не danger", async () => {
  fetchMock.mockRejectedValue(new TypeError("fetch failed"));
  expect(await run()).toMatchObject({ status: "unknown", source: "Cetus Aggregator" });
});

test("отказ Sui GraphQL на симуляции — unknown", async () => {
  const exchanges = recorded();
  exchanges[SIMULATE]!.response = { data: null, errors: [{ message: "Request timed out" }] };
  replay(exchanges);
  expect(await run()).toMatchObject({ status: "unknown", source: "Sui GraphQL" });
});

test("транзакция не собралась — unknown", async () => {
  const exchanges = recorded().slice(0, SELL + 1);
  // На незнакомом DEX в маршруте routerSwap бросает, до симуляции дело не доходит.
  exchanges[SELL]!.response.data.paths[0].provider = "NOPE";
  replay(exchanges);
  expect(await run()).toMatchObject({ status: "unknown", source: "Cetus Aggregator" });
  expect(fetchMock).toHaveBeenCalledTimes(SELL + 1);
});
