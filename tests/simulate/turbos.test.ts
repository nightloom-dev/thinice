import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { proveQueue } from "../../lib/simulate.ts";
import { createSuiReader } from "../../lib/sui.ts";

// Записи живых прогонов на пуле Turbos MAGMA/SUI (2026-12-22), впереди два крупных адресных держателя.
// Порядок: пул (2 запроса), монеты, пробная симуляция покупки (газ, сборка, запуск), основная (так же).
interface Exchange {
  request: unknown;
  status: number;
  response: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}
const MAGMA = "0x9f854b3ad20f8161ec0886f15f4a1752bf75d22261556f14cc8d3a1c5d50e529::magma::MAGMA";
const POOL = "0x16e80334f12c98ff9eef79a1d538b17c04cf97a03a40ef0ff75a1ee3639eb64d";
const SELLERS = [
  "0xfa04138996cb4ca0354b560410807f98d2f34779ef6aea8c225b8170a3885b0e",
  "0xeae21f7b87451fd4dac2565b1f380ee701563313193b838c308760f724fccbb4",
];
const recorded = (name = "queue-turbos"): Exchange[] => JSON.parse(readFileSync(`tests/fixtures/sui/${name}.json`, "utf8"));
const [PROBE, SIMULATE] = [5, 8];
const fetchMock = vi.fn<typeof fetch>();

/** Отдаёт записанные ответы по порядку; запросы обязаны совпасть с записанными. */
const replay = (exchanges: Exchange[]) =>
  fetchMock.mockImplementation(async (_, init) => {
    const next = exchanges.shift();
    expect(JSON.parse(String(init?.body))).toEqual(next?.request);
    return new Response(JSON.stringify(next?.response), { status: next?.status });
  });

const run = (buyMist: bigint, sellTokens: bigint) =>
  proveQueue(createSuiReader({ url: "https://graphql.mainnet.sui.io/graphql", pauseMs: 1 }), {
    coinType: MAGMA, pool: POOL, buyMist, sellers: SELLERS, sellTokens,
  });

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

test.each([
  ["больше, чем купили", "queue-turbos", 100_000_000_000n, 1_000_000_000_000n, "95458867333", "95455656246"],
  ["меньше, чем купили", "queue-turbos-short", 500_000_000_000n, 1_000_000_000n, "480237424613", "480197008246"],
])("Turbos, впереди продают %s: остаток сходится с кривой пула", async (_, name, buyMist, sold, leftSui, curveSui) => {
  const exchanges = recorded(name);
  replay(exchanges);
  expect(await run(buyMist, sold)).toMatchObject({ ok: true, soldTokens: sold.toString(), leftSui, curveSui });
  expect(exchanges).toEqual([]);
});

test("сделка в пуле между двумя симуляциями — спрашиваем купленное заново", async () => {
  const all = recorded();
  const moved = structuredClone(all.slice(3));
  // В первой пробе подменяем купленное: основная транзакция насчитает другое.
  const value = moved[PROBE - 3]!.response.data.simulateTransaction.outputs[0].returnValues[0].value;
  const bytes = Buffer.from(value.bcs, "base64");
  bytes[0] = bytes[0]! ^ 1;
  value.bcs = bytes.toString("base64");
  const queue = [...all.slice(0, 3), ...moved, ...structuredClone(all.slice(3))];
  // Запросы первой основной транзакции зависят от подменённого числа — не сверяем.
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(queue.shift()!.response)));
  expect(await run(100_000_000_000n, 1_000_000_000_000n)).toMatchObject({ ok: true, leftSui: "95458867333" });
  expect(queue).toEqual([]);
});

test("сеть отклоняет обе попытки — ok:false с текстом отказа", async () => {
  const all = recorded();
  const failed = structuredClone(all);
  failed[SIMULATE]!.response.data.simulateTransaction = {
    effects: { status: "FAILURE", executionError: { message: "MoveAbort in pool::flash_swap" } },
    outputs: null,
  };
  const queue = [...failed, ...failed.slice(3)];
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(queue.shift()!.response)));
  expect(await run(100_000_000_000n, 1_000_000_000_000n))
    .toMatchObject({ ok: false, reason: expect.stringContaining("MoveAbort in pool::flash_swap") });
  expect(queue).toEqual([]);
});

test("отказ сети на втором запросе пула — ok:false, а не исключение", async () => {
  const [first] = recorded();
  fetchMock.mockRejectedValue(new TypeError("fetch failed"))
    .mockResolvedValueOnce(new Response(JSON.stringify(first!.response)));
  expect(await run(100_000_000_000n, 1_000_000_000_000n))
    .toMatchObject({ ok: false, reason: expect.stringContaining("data source failed") });
});

test("неизвестный DEX — ok:false с причиной, без симуляции", async () => {
  const [first] = recorded();
  first!.response.data.object.asMoveObject.contents.type.repr = `0x2::pool::Pool<${MAGMA}, 0x2::sui::SUI>`;
  replay([first!]);
  expect(await run(100_000_000_000n, 1_000_000_000_000n))
    .toEqual({ ok: false, reason: "Only Cetus and Turbos pools of this coin against SUI can be simulated" });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
