import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { proveQueue } from "../../lib/simulate.ts";
import { createSuiReader } from "../../lib/sui.ts";

// Записи живых прогонов на пулах Momentum (2026-12-22): DEEP/SUI (комиссия 0.2%) и LOFI/SUI (5%),
// впереди крупные адресные держатели.
// Порядок: пул (2 запроса), монеты, симуляция (газ, сборка, запуск).
interface Exchange {
  request: unknown;
  status: number;
  response: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}
const DEEP = "0xdeeb7a4662eec9f2f3def03fb937a663dddaa2e215b8078a284d026b7946c270::deep::DEEP";
const POOL = "0x9b06ea8e1a0ee5c86f0b47512a3337e3c9c4e235c4ec698d15b51b0a8ec3e5a9";
const DEEP_POOL = {
  coinType: DEEP,
  pool: POOL,
  sellers: [
    "0x2540f2a6aaf9620092d62257ffc8ace995509d9f445475475ff77e23188abc8c",
    "0x38cbee381603fcf8b35ba5d9fceec7ef8d16e373bb363d2a4d6f6852a2eddcb8",
  ],
};
const LOFI_POOL = {
  coinType: "0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503::LOFI::LOFI",
  pool: "0x53f204110bf072d08d64902b7a70ce07acfd7adfe6574da119f8ef56e635f44f",
  sellers: [
    "0x5641ca1eee1e6fc628795ba87836bf04e8536728bb5d2e99cfccdaeba1f60b6b",
    "0x6bbdf87d42d8bf98145afb9d66003a0b27a8bca28949ad9335f3ebba956f9249",
    "0x89065888234811a32f5a238cba6a272de7ca7288779f5119b1ee80d7e3a9b26e",
  ],
};
const recorded = (name = "queue-momentum"): Exchange[] => JSON.parse(readFileSync(`tests/fixtures/sui/${name}.json`, "utf8"));
const fetchMock = vi.fn<typeof fetch>();

/** Отдаёт записанные ответы по порядку; запросы обязаны совпасть с записанными. */
const replay = (exchanges: Exchange[]) =>
  fetchMock.mockImplementation(async (_, init) => {
    const next = exchanges.shift();
    expect(JSON.parse(String(init?.body))).toEqual(next?.request);
    return new Response(JSON.stringify(next?.response), { status: next?.status });
  });

const run = (buyMist: bigint, sellTokens: bigint, target = DEEP_POOL) =>
  proveQueue(createSuiReader({ url: "https://graphql.mainnet.sui.io/graphql", pauseMs: 1 }), {
    ...target, buyMist, sellTokens,
  });

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

// Допуск 0.1% заметно уже порога AC-12: без доли протокола в комиссии пул 5% расходится на 2%.
test.each([
  ["больше, чем купили", "queue-momentum", DEEP_POOL, 100_000_000_000n, 100_000_000_000n, "7739319448", "7737679403"],
  ["меньше, чем купили", "queue-momentum-short", DEEP_POOL, 5_000_000_000_000n, 100_000_000n, "4981956262092", "4977630706927"],
  ["малую долю покупки при комиссии 5%", "queue-momentum-fee", LOFI_POOL, 2_000_000_000n, 100_000_000n, "1805282410", "1804994964"],
])("Momentum, впереди продают %s: остаток сходится с кривой пула", async (_, name, target, buyMist, sold, leftSui, curveSui) => {
  const exchanges = recorded(name);
  replay(exchanges);
  expect(await run(buyMist, sold, target))
    .toMatchObject({ ok: true, soldTokens: sold.toString(), leftSui, curveSui });
  expect(exchanges).toEqual([]);
  expect(Math.abs(Number(leftSui) / Number(curveSui) - 1)).toBeLessThan(0.001);
});

test("Momentum: сеть отклоняет симуляцию — ok:false с текстом отказа", async () => {
  const exchanges = recorded();
  exchanges.at(-1)!.response.data.simulateTransaction = {
    effects: { status: "FAILURE", executionError: { message: "MoveAbort in trade::flash_swap" } },
    outputs: null,
  };
  replay(exchanges);
  expect(await run(100_000_000_000n, 100_000_000_000n))
    .toMatchObject({ ok: false, reason: expect.stringContaining("MoveAbort in trade::flash_swap") });
});

test("Momentum: отказ сети на симуляции — ok:false, а не исключение", async () => {
  const before = recorded().slice(0, 3);
  fetchMock.mockRejectedValue(new TypeError("fetch failed"));
  for (const e of before) fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(e.response)));
  expect(await run(100_000_000_000n, 100_000_000_000n))
    .toMatchObject({ ok: false, reason: expect.stringContaining("data source failed") });
});
