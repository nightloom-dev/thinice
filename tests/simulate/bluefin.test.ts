import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { proveQueue } from "../../lib/simulate.ts";
import { createSuiReader } from "../../lib/sui.ts";

// Recorded live runs on the Bluefin LOFI/SUI pool (2026-12-22) with the three largest address holders ahead.
const LOFI = "0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503::LOFI::LOFI";
const POOL = "0xa5d3cef1ada6bfdc865ead54509b4282dc63ae017311c0f3e52c7824aa0a2214";
const SELLERS = [
  "0x5641ca1eee1e6fc628795ba87836bf04e8536728bb5d2e99cfccdaeba1f60b6b",
  "0x6bbdf87d42d8bf98145afb9d66003a0b27a8bca28949ad9335f3ebba956f9249",
  "0x89065888234811a32f5a238cba6a272de7ca7288779f5119b1ee80d7e3a9b26e",
];
interface Exchange {
  request: unknown;
  status: number;
  response: unknown;
}
const recorded = (name: string): Exchange[] => JSON.parse(readFileSync(`tests/fixtures/sui/${name}.json`, "utf8"));
const fetchMock = vi.fn<typeof fetch>();

const run = (buyMist: bigint, sellTokens: bigint) =>
  proveQueue(createSuiReader({ url: "https://graphql.mainnet.sui.io/graphql", pauseMs: 1 }), {
    coinType: LOFI, pool: POOL, buyMist, sellers: SELLERS, sellTokens,
  });

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

// curveSui matches the simulation within 0.1%, the threshold is 0.5%.
test.each([
  ["more than we bought", "queue-bluefin", 5_000_000_000n, 3_000_000_000_000n, "3497622205", "3495309854"],
  ["less than we bought", "queue-bluefin-short", 20_000_000_000n, 1_000_000_000n, "19614381258", "19601133036"],
])("Bluefin, %s is sold ahead: the remainder matches the pool curve", async (_, name, buyMist, sold, leftSui, curveSui) => {
  const exchanges = recorded(name);
  fetchMock.mockImplementation(async (_url, init) => {
    const next = exchanges.shift();
    expect(JSON.parse(String(init?.body))).toEqual(next?.request);
    return new Response(JSON.stringify(next?.response), { status: next?.status });
  });
  expect(await run(buyMist, sold)).toMatchObject({ ok: true, soldTokens: sold.toString(), leftSui, curveSui });
  expect(exchanges).toEqual([]);
});

test("the network rejects the simulation: ok:false with the rejection text", async () => {
  const exchanges = recorded("queue-bluefin");
  exchanges.at(-1)!.response = {
    data: {
      checkpoint: { sequenceNumber: 1 },
      simulateTransaction: {
        effects: { status: "FAILURE", executionError: { message: "MoveAbort in pool::swap_in_pool" } },
        outputs: null,
      },
    },
  };
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(exchanges.shift()!.response)));
  expect(await run(5_000_000_000n, 3_000_000_000_000n))
    .toMatchObject({ ok: false, reason: expect.stringContaining("MoveAbort in pool::swap_in_pool") });
});

test("the network does not respond: ok:false, not an exception", async () => {
  fetchMock.mockRejectedValue(new TypeError("fetch failed"));
  expect(await run(5_000_000_000n, 3_000_000_000_000n))
    .toMatchObject({ ok: false, reason: expect.stringContaining("data source failed") });
});
