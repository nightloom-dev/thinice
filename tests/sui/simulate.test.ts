import { readFileSync } from "node:fs";
import { bcs } from "@mysten/sui/bcs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createSuiReader } from "../../lib/sui.ts";
import { scenarios } from "./scenarios.ts";

interface Exchange {
  request: unknown;
  status: number;
  response: { data?: { simulateTransaction?: { outputs?: unknown }; checkpoint?: { sequenceNumber: number } } | null; errors?: unknown };
}
const fixture = (name: string): Exchange[] => JSON.parse(readFileSync(`tests/fixtures/sui/simulate-${name}.json`, "utf8"));
const fetchMock = vi.fn<typeof fetch>();

/** Returns recorded responses in order and only for recorded requests. */
const replay = (exchanges: Exchange[]) =>
  fetchMock.mockImplementation(async (_, init) => {
    const next = exchanges.shift();
    expect(JSON.parse(String(init?.body))).toEqual(next?.request);
    return new Response(JSON.stringify(next?.response), { status: next?.status });
  });

const reader = () => createSuiReader({ url: "https://graphql.mainnet.sui.io/graphql", pauseMs: 100 });
const run = (name: keyof typeof scenarios) => reader().simulate(scenarios[name].tx(), scenarios[name]);
/** The response of the simulation itself among the recorded ones. */
const simulation = (exchanges: Exchange[]) => exchanges.find((e) => e.response.data?.simulateTransaction?.outputs)!;

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("success: returnValues per command and the checkpoint, the caller's transaction does not change", async () => {
  const exchanges = fixture("success");
  const { checkpoint } = simulation(exchanges).response.data!;
  replay(exchanges);
  const tx = scenarios.success.tx();
  const before = tx.getData();
  const result = await reader().simulate(tx, scenarios.success);

  expect(result).toMatchObject({ ok: true, error: null, checkpoint: checkpoint!.sequenceNumber });
  expect(result.returnValues).toHaveLength(4);
  expect(bcs.u64().parse(result.returnValues[1]![0]!)).toBe("1000");
  expect(Number(bcs.u64().parse(result.returnValues[2]![0]!))).toBeGreaterThan(1_700_000_000_000);
  expect(tx.getData()).toEqual(before);
  expect(exchanges).toEqual([]);
});

test.each([
  ["abort", "abort code: 0"],
  ["foreign-coin", "not signed by the correct sender"],
  ["missing-object", "not found"],
] as const)("network rejection (%s): ok:false with the text and the checkpoint", async (name, text) => {
  const exchanges = fixture(name);
  replay(exchanges);
  const result = await run(name);
  expect(result).toMatchObject({ ok: false, error: expect.stringContaining(text), returnValues: [] });
  expect(result.checkpoint).toBeGreaterThan(0);
  expect(exchanges).toEqual([]);
});

test("with checks the gas is real: an empty address gives ok:false, an address with SUI succeeds", async () => {
  const empty = fixture("no-gas");
  replay(empty);
  expect(await run("no-gas")).toMatchObject({ ok: false, error: expect.stringContaining("insufficient SUI balance") });
  expect(empty).toEqual([]);

  const funded = fixture("gas");
  replay(funded);
  expect(await run("gas")).toMatchObject({ ok: true, error: null });
  expect(funded).toEqual([]);
});

test("the source does not respond: UPSTREAM_UNAVAILABLE", async () => {
  vi.useFakeTimers();
  fetchMock.mockImplementation(async () => new Response("{}", { status: 500 }));
  const result = expect(run("success")).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
  await vi.runAllTimersAsync();
  await result;
});

test("an internal GraphQL error during the simulation is UPSTREAM_UNAVAILABLE, not ok:false", async () => {
  const exchanges = fixture("success");
  simulation(exchanges).response = { data: null, errors: [{ message: "Request timed out", extensions: { code: "REQUEST_TIMEOUT" } }] };
  replay(exchanges);
  await expect(run("success")).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
});

test("the gas price is requested without waiting for the transaction build", async () => {
  const exchanges = fixture("gas");
  const sent: string[] = [];
  let release = () => {};
  const priceAsked = new Promise<void>((resolve) => (release = resolve));
  fetchMock.mockImplementation(async (_, init) => {
    const { query } = JSON.parse(String(init?.body)) as { query: string };
    const next = exchanges.find((e) => (e.request as { query: string }).query === query)!;
    sent.push(query);
    if (query.includes("getReferenceGasPrice")) release();
    // The build gets no answer until the gas price is requested, so sequential requests would hang the test.
    if (query.includes("resolveTransaction")) await priceAsked;
    return new Response(JSON.stringify(next.response), { status: next.status });
  });

  expect(await run("gas")).toMatchObject({ ok: true });
  expect(sent).toHaveLength(3);
});
