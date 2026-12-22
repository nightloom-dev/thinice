import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { proveQueue } from "../../lib/simulate.ts";
import { queueOnCurve } from "../../lib/simulate/dex.ts";
import { createSuiReader } from "../../lib/sui.ts";

// The real SuiReader on top of a recorded live $LOFI run (2026-12-22): 500 SUI with 1.5M LOFI of the three largest
// address holders ahead. Order: pool, sellers' coins, build (1 request), gas price, simulation.
interface Exchange {
  request: unknown;
  status: number;
  response: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}
const LOFI = "0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503::LOFI::LOFI";
const POOL = "0xd6918afa64d432b84b48088d165b0dda0b7459463a7d66365f7ff890cae22d2d";
const SELLERS = [
  "0x5641ca1eee1e6fc628795ba87836bf04e8536728bb5d2e99cfccdaeba1f60b6b",
  "0x6bbdf87d42d8bf98145afb9d66003a0b27a8bca28949ad9335f3ebba956f9249",
  "0x89065888234811a32f5a238cba6a272de7ca7288779f5119b1ee80d7e3a9b26e",
];
const recorded = (): Exchange[] => JSON.parse(readFileSync("tests/fixtures/sui/queue-lofi.json", "utf8"));
const [POOLS, COINS, SIMULATE] = [0, 1, 4];
const fetchMock = vi.fn<typeof fetch>();

/** Returns recorded responses in order; the requests must match the recorded ones. */
const replay = (exchanges: Exchange[]) =>
  fetchMock.mockImplementation(async (_, init) => {
    const next = exchanges.shift();
    expect(JSON.parse(String(init?.body))).toEqual(next?.request);
    return new Response(JSON.stringify(next?.response), { status: next?.status });
  });

const run = (input: Partial<Parameters<typeof proveQueue>[1]> = {}) =>
  proveQueue(createSuiReader({ url: "https://graphql.mainnet.sui.io/graphql", pauseMs: 1 }), {
    coinType: LOFI,
    pool: POOL,
    buyMist: 500_000_000_000n,
    sellers: SELLERS,
    sellTokens: 1_500_000_000_000_000n,
    ...input,
  });

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

test("recorded simulation: the remainder in SUI, the sold coins and the checkpoint", async () => {
  const exchanges = recorded();
  replay(exchanges);
  expect(await run()).toEqual({
    ok: true,
    pool: POOL,
    soldTokens: "1500000000000000",
    leftSui: "170721863383",
    // S(sold) − S(sold − bought) for the same pool: 0.01% away from the simulation.
    curveSui: "170705541537",
    checkpoint: recorded()[SIMULATE]!.response.data.checkpoint.sequenceNumber,
  });
  expect(exchanges).toEqual([]);
});

// A live pool, $1000 = 1813.6 SUI, group linked-1 ahead (390 addresses, 6.69% of supply): X is much larger than Q.
test("much more is sold ahead than we bought: the simulation passes and matches the curve", async () => {
  const { sellers, sellTokens, exchanges } = JSON.parse(readFileSync("tests/fixtures/sui/queue-lofi-deep.json", "utf8"));
  replay(exchanges);
  expect(await run({ buyMist: 1_813_600_000_000n, sellers, sellTokens: BigInt(sellTokens) })).toMatchObject({
    ok: true,
    soldTokens: sellTokens,
    leftSui: "1158557311",
    curveSui: "1158540318",
  });
  expect(exchanges).toEqual([]);
});

test("less is sold ahead than we bought: the remainder follows the curve as the price recovers", () => {
  // A live $LOFI run on 2026-12-22: 2,000 SUI with 100 thousand LOFI ahead, the simulation returned 1832.605744952
  // SUI.
  const quotes = [218_775_445_163_545n, 801_962_552_981n, 947_061_864_865n, 1_032_612_956_531n, 2_588_002_399n];
  const curve = queueOnCurve(100_000_000_000_000n, quotes);
  expect(curve).toBe(1_831_993_977_119n);
  expect(Math.abs(Number(curve) / 1_832_605_744_952 - 1)).toBeLessThan(0.005);
});

test("fewer coins than asked to sell: everything available is sold", async () => {
  const exchanges = recorded();
  // Keep only the largest coin: the recorded run picks the same one.
  const [largest] = Object.values<any>(exchanges[COINS]!.response.data) // eslint-disable-line @typescript-eslint/no-explicit-any
    .flatMap((seller) => seller.objects.nodes)
    .sort((x, y) => Number(y.contents.json.balance) - Number(x.contents.json.balance));
  exchanges[COINS]!.response.data = { q0: { objects: { nodes: [largest] } }, q1: null, q2: null };
  const held: string = largest.contents.json.balance;
  // The transaction now has a different sale amount, so the simulation request is not compared: the response is the
  // same recorded one.
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(exchanges.shift()!.response)));
  expect(await run({ sellTokens: BigInt(held) + 1n })).toMatchObject({ ok: true, soldTokens: held });
});

test("a pool that is not Cetus: ok:false without a simulation", async () => {
  const exchanges = recorded().slice(0, POOLS + 1);
  exchanges[POOLS]!.response.data.object.asMoveObject.contents.type.repr = `0x2::pool::Pool<${LOFI}, 0x2::sui::SUI>`;
  replay(exchanges);
  expect(await run()).toMatchObject({ ok: false, reason: expect.stringContaining("Cetus") });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("the sellers have no coins: ok:false", async () => {
  const exchanges = recorded().slice(0, COINS + 1);
  exchanges[COINS]!.response.data = { q0: { objects: { nodes: [] } }, q1: null, q2: null };
  replay(exchanges);
  expect(await run()).toMatchObject({ ok: false, reason: expect.stringContaining("no coins") });
});

test("the network aborted the simulation: ok:false with the rejection text", async () => {
  const exchanges = recorded();
  exchanges[SIMULATE]!.response.data.simulateTransaction = {
    effects: { status: "FAILURE", executionError: { message: "Insufficient coin balance for operation" } },
    outputs: null,
  };
  replay(exchanges);
  expect(await run()).toMatchObject({ ok: false, reason: expect.stringContaining("Insufficient coin balance") });
});

test("a Sui GraphQL failure is ok:false, not an exception", async () => {
  fetchMock.mockRejectedValue(new TypeError("fetch failed"));
  expect(await run()).toMatchObject({ ok: false, reason: expect.stringContaining("data source failed") });
});

test("garbage in place of a seller address is not sent in a request", async () => {
  expect(await run({ sellers: ['0x1") { x } '] })).toMatchObject({ ok: false });
  expect(fetchMock).not.toHaveBeenCalled();
});
