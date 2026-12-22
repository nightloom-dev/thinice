import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { proveQueue } from "../../lib/simulate.ts";
import { createSuiReader } from "../../lib/sui.ts";

// Recorded live runs on the Turbos pools MAGMA/SUI and SUI/USDC (2026-12-22) with two large address holders ahead.
// Order: pool (2 requests), coins, trial simulation of the buy (gas, build, run), the main one (same steps).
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
/** Here SUI is the first coin of the pool. */
const USDC_POOL = {
  coinType: "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC",
  pool: "0x0df4f02d0e210169cb6d5aabd03c3058328c06f2c4dbb0804faa041159c78443",
  sellers: [
    "0x37ce504c098bf0cc6593320f4d7c2824cd44ac5cf806f6970f93dcb80b8eedef",
    "0xf96746ed610bcb76f653d44ad9e7abaf54c437c591a3c1970ba4ad31cce9574e",
  ],
};
const recorded = (name = "queue-turbos"): Exchange[] => JSON.parse(readFileSync(`tests/fixtures/sui/${name}.json`, "utf8"));
const [PROBE, SIMULATE] = [5, 8];
const fetchMock = vi.fn<typeof fetch>();

/** Returns recorded responses in order; the requests must match the recorded ones. */
const replay = (exchanges: Exchange[]) =>
  fetchMock.mockImplementation(async (_, init) => {
    const next = exchanges.shift();
    expect(JSON.parse(String(init?.body))).toEqual(next?.request);
    return new Response(JSON.stringify(next?.response), { status: next?.status });
  });

const run = (buyMist: bigint, sellTokens: bigint, target = { coinType: MAGMA, pool: POOL, sellers: SELLERS }) =>
  proveQueue(createSuiReader({ url: "https://graphql.mainnet.sui.io/graphql", pauseMs: 1 }), {
    ...target, buyMist, sellTokens,
  });

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

test.each([
  ["more than we bought", "queue-turbos", 100_000_000_000n, 1_000_000_000_000n, "95458867333", "95455656246"],
  ["less than we bought", "queue-turbos-short", 500_000_000_000n, 1_000_000_000n, "480237424613", "480197008246"],
])("Turbos, %s is sold ahead: the remainder matches the pool curve", async (_, name, buyMist, sold, leftSui, curveSui) => {
  const exchanges = recorded(name);
  replay(exchanges);
  expect(await run(buyMist, sold)).toMatchObject({ ok: true, soldTokens: sold.toString(), leftSui, curveSui });
  expect(exchanges).toEqual([]);
});

test.each([
  ["more than we bought", "queue-turbos-sui-first", 100_000_000_000n, 4_000_000_000n, "99198920722", "99198918435"],
  ["less than we bought", "queue-turbos-sui-first-short", 500_000_000_000n, 10_000_000n, "499491166460", "499491101769"],
])("Turbos with SUI as the first coin, %s is sold ahead: the remainder matches the pool curve", async (_, name, buyMist, sold, leftSui, curveSui) => {
  const exchanges = recorded(name);
  replay(exchanges);
  expect(await run(buyMist, sold, USDC_POOL)).toMatchObject({ ok: true, soldTokens: sold.toString(), leftSui, curveSui });
  expect(exchanges).toEqual([]);
});

test("a trade in the pool between the two simulations: the bought amount is requested again", async () => {
  const all = recorded();
  const moved = structuredClone(all.slice(3));
  // Change the bought amount in the first probe, so the main transaction arrives at a different one.
  const value = moved[PROBE - 3]!.response.data.simulateTransaction.outputs[0].returnValues[0].value;
  const bytes = Buffer.from(value.bcs, "base64");
  bytes[0] = bytes[0]! ^ 1;
  value.bcs = bytes.toString("base64");
  const queue = [...all.slice(0, 3), ...moved, ...structuredClone(all.slice(3))];
  // The requests of the first main transaction depend on the changed number, so they are not compared.
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(queue.shift()!.response)));
  expect(await run(100_000_000_000n, 1_000_000_000_000n)).toMatchObject({ ok: true, leftSui: "95458867333" });
  expect(queue).toEqual([]);
});

test("the network rejects both attempts: ok:false with the rejection text", async () => {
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

test("a network failure on the second pool request is ok:false, not an exception", async () => {
  const [first] = recorded();
  fetchMock.mockRejectedValue(new TypeError("fetch failed"))
    .mockResolvedValueOnce(new Response(JSON.stringify(first!.response)));
  expect(await run(100_000_000_000n, 1_000_000_000_000n))
    .toMatchObject({ ok: false, reason: expect.stringContaining("data source failed") });
});

test("unknown DEX: ok:false with a reason and no simulation", async () => {
  const [first] = recorded();
  first!.response.data.object.asMoveObject.contents.type.repr = `0x2::pool::Pool<${MAGMA}, 0x2::sui::SUI>`;
  replay([first!]);
  expect(await run(100_000_000_000n, 1_000_000_000_000n))
    .toEqual({ ok: false, reason: "Only Cetus, Turbos, Bluefin, Momentum pools of this coin against SUI can be simulated" });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
