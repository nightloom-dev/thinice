import { readFileSync } from "node:fs";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createQuoter } from "../../lib/market.ts";
import { checkSellable } from "../../lib/simulate.ts";
import { createSuiReader } from "../../lib/sui.ts";

// Настоящие SuiReader и Quoter поверх записи живой проверки $LOFI (2026-12-22): подменён только fetch.
// Порядок: котировка покупки, котировка продажи, пулы, сборка транзакции (2 запроса), симуляция.
interface Exchange {
  request: unknown;
  status: number;
  response: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}
const LOFI = "0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503::LOFI::LOFI";
const read = (path: string) => JSON.parse(readFileSync(`tests/fixtures/${path}.json`, "utf8"));
const recorded = (): Exchange[] => read("sui/sellable/lofi");
const [SELL, POOLS, SIMULATE] = [1, 2, 5];
const fetchMock = vi.fn<typeof fetch>();

/** Отдаёт записанные ответы по порядку; GraphQL — только на записанные запросы. */
const replay = (exchanges: Exchange[]) =>
  fetchMock.mockImplementation(async (_, init) => {
    const next = exchanges.shift();
    if (init?.body) expect(JSON.parse(String(init.body))).toEqual(next?.request);
    return new Response(JSON.stringify(next?.response), { status: next?.status });
  });

const run = (coinType = LOFI) =>
  checkSellable(
    createSuiReader({ url: "https://graphql.mainnet.sui.io/graphql", pauseMs: 1 }),
    createQuoter({
      client: new SuiGrpcClient({ network: "mainnet", baseUrl: "https://grpc.invalid" }),
      signer: `0x${"0".repeat(64)}`,
    }),
    coinType,
  );

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

test("обычная монета — ok с номером чекпоинта", async () => {
  const exchanges = recorded();
  const checkpoint = exchanges[SIMULATE]!.response.data.checkpoint.sequenceNumber;
  replay(exchanges);
  const result = await run();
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

test("отказ самого пула Cetus — unknown, а не danger", async () => {
  // Живая запись 2026-12-22: в лучшем пуле Cetus монеты HOPCAT пробе в 1 SUI не хватает ликвидности.
  replay(read("sui/sellable/hopcat-cetus-abort"));
  const result = await run("0x0af5c10e828852ed8f5cdcc824a80dbe11693be84284aee5dea47d6c2810b4a1::hopcat::HOPCAT");
  expect(result).toMatchObject({ status: "unknown", detail: expect.stringContaining("::pool::swap_in_pool") });
});

test("сам SUI — unknown без запросов и без жалобы на источник", async () => {
  expect(await run("0x2::sui::SUI")).toMatchObject({ status: "unknown", detail: expect.stringContaining("quote currency") });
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

test("нет пула Cetus к SUI — unknown: симуляцию не собрали по нашей вине (A-29)", async () => {
  const exchanges = recorded().slice(0, POOLS + 1);
  exchanges[POOLS]!.response.data.ab.nodes = [];
  exchanges[POOLS]!.response.data.ba.nodes = [];
  replay(exchanges);
  expect(await run()).toMatchObject({ status: "unknown", detail: expect.stringContaining("no Cetus pool") });
});
