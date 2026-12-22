import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { POST } from "../../app/api/resolve/route.ts";
import { createMarketData } from "../../lib/market.ts";
import { resolveInput, type ResolveDeps } from "../../lib/resolve.ts";
import { createSuiReader } from "../../lib/sui.ts";
import type { MarketData, TokenHit } from "../../src/contracts/market.ts";

const PACKAGE = "0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503";
const LOFI = `${PACKAGE}::LOFI::LOFI`;
const fixture = (path: string) => readFileSync(new URL(`../fixtures/${path}.json`, import.meta.url), "utf8");
const sui = JSON.parse(fixture("sui/resolve")) as Record<"package" | "coins" | "wallet" | "object", unknown>;

const hit = (symbol: string, liquidityUsd: number, n = 1): TokenHit =>
  ({ coinType: `0x${String(n).padStart(64, "0")}::t::T`, symbol, liquidityUsd, createdAt: "2025-01-01T00:00:00Z" });

/** Sources are replaced at the network level: the responses are recorded. */
const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
  if (String(input instanceof Request ? input.url : input).includes("geckoterminal")) {
    return new Response(fixture("geckoterminal/search"));
  }
  const { query, variables } = JSON.parse(String(init?.body)) as { query: string; variables?: { address: string } };
  const body = query.includes("coinMetadata") ? sui.coins
    : variables?.address === PACKAGE ? sui.package
    : variables?.address.endsWith("06") ? sui.object : sui.wallet;
  return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
});

const searched: string[] = [];
const market = (hits: TokenHit[]) =>
  ({ search: async (ticker: string) => (searched.push(ticker), hits) }) as unknown as MarketData;
const resolve = (text: string, hits: TokenHit[] = [hit("LOFI", 100)]) =>
  resolveInput(text, { sui: createSuiReader({ url: "https://sui.test/graphql" }), market: market(hits) });

beforeEach(() => {
  searched.length = 0;
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  fetchMock.mockClear();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test.each([
  ["$LOFI", "LOFI", 1_000],
  ["$LOFI 500", "LOFI", 500],
  ["lofi 2k", "lofi", 2_000],
  ["lofi 1.5K", "lofi", 1_500],
  ["lofi 1,500", "lofi", 1_500],
  ["  $lofi   $500 ", "lofi", 500],
])("ticker with an amount: %s", async (text, ticker, amountUsd) => {
  expect(await resolve(text)).toMatchObject({ kind: "token", amountUsd });
  expect(searched).toEqual([ticker]);
});

test("zero amount is INVALID_INPUT", async () => {
  await expect(resolve("lofi 0")).rejects.toMatchObject({ code: "INVALID_INPUT" });
});

test("two similar tickers: choose, at most 5", async () => {
  vi.useFakeTimers({ now: new Date("2026-12-22T12:00:00Z"), toFake: ["Date"] });
  const hits = [hit("LOFI", 900, 1), hit("LOFI", 100, 2)];
  expect(await resolve("lofi 2k", hits)).toEqual({ kind: "choose", options: hits, amountUsd: 2_000,
    stamp: { source: "GeckoTerminal", at: "2026-12-22T12:00:00.000Z" } });
  const many = [6, 5, 4, 3, 2, 1].map((n) => hit("LOFI", n * 100, n));
  expect(await resolve("lofi", many)).toMatchObject({ kind: "choose", options: many.slice(0, 5) });
});

test("a 10x liquidity lead picks the first one; empty and zeros give choose", async () => {
  expect(await resolve("lofi", [hit("LOFI", 1_000, 1), hit("LOFI", 100, 2)]))
    .toMatchObject({ kind: "token", coinType: hit("LOFI", 0, 1).coinType });
  expect(await resolve("lofi", [hit("LOFI", 0, 1), hit("LOFI", 0, 2)])).toMatchObject({ kind: "choose" });
  expect(await resolve("lofi", [])).toMatchObject({ kind: "choose", options: [] });
});

test("a coin type goes straight to the token, in the full form", async () => {
  expect(await resolve(`${LOFI} 500`)).toEqual({ kind: "token", coinType: LOFI, amountUsd: 500 });
  expect(await resolve("0x2::sui::SUI"))
    .toEqual({ kind: "token", coinType: `0x${"2".padStart(64, "0")}::sui::SUI`, amountUsd: 1_000 });
  expect(fetchMock).not.toHaveBeenCalled();
});

test("address: a package gives its coin, a missing object is a wallet, any other object is unclear", async () => {
  expect(await resolve(PACKAGE)).toEqual({ kind: "token", coinType: LOFI, amountUsd: 1_000 });
  const wallet = `0xdeadbeef${"0".repeat(55)}1`;
  expect(await resolve(wallet)).toEqual({ kind: "wallet", address: wallet });
  expect(await resolve(`0x${"6".padStart(64, "0")}`)).toEqual({ kind: "unclear" });
});

test.each(["https://x.com/someone/status/1864000000000000000?s=20", "twitter.com/a_b/status/1", "https://x.com/i/web/status/1"])(
  "a link to X: ask for the text: %s", async (text) => {
    expect(await resolve(text)).toEqual({ kind: "paste_text" });
  });

const POST_TEXT = "$LOFI going to 10x this week, no one can mint more. Aping $500";
const CLAIMS = [
  { quote: "going to 10x this week", type: "price_target" },
  { quote: "no one can mint more", type: "safety" },
] as const;
type Parsed = NonNullable<Awaited<ReturnType<NonNullable<ResolveDeps["parse"]>>>>;
const PARSED: Parsed =
  { kind: "post", ticker: "$LOFI", coinType: null, amountUsd: 500, claims: [...CLAIMS], truncated: false };
/** Free text with a fake analysis. */
const resolveParsed = (parsed: Partial<Parsed> | null, hits: TokenHit[] = [hit("LOFI", 100)], text = POST_TEXT) =>
  resolveInput(text, {
    sui: createSuiReader({ url: "https://sui.test/graphql" }), market: market(hits),
    parse: async () => parsed && { ...PARSED, ...parsed },
  });

test("a digest leads to the trade breakdown, without search or AI", async () => {
  for (const digest of ["Ebj7KS2cqgf5xjUp3dQci7qKVmoFxnvHCmX32ft1ekMk", "8sZ5Qm1rVvJ3cWq9tKx2bNfHyLpD4gAeUu7RjTnMkXo"]) {
    expect(await resolve(` ${digest} `)).toEqual({ kind: "trade", digest });
  }
  expect(searched).toEqual([]);
});

test("a string that looks like a digest is unclear", async () => {
  // Shorter, longer and with a letter outside base58.
  for (const text of ["a".repeat(42), "a".repeat(45), `0${"a".repeat(43)}`]) {
    expect(await resolve(text)).toEqual({ kind: "unclear" });
  }
  expect(searched).toEqual([]);
});

test("free text without AI: a single $ticker gives token with the amount from the text", async () => {
  const expected = { kind: "token", coinType: hit("LOFI", 0).coinType, amountUsd: 500 };
  expect(await resolve(POST_TEXT)).toEqual(expected);
  expect(await resolveParsed(null)).toEqual(expected);
  expect(searched).toEqual(["LOFI", "LOFI"]);
});

test.each([
  ["$lofi and $LOFI again, $1,500.", 1_500],
  ["$2k into $LOFI", 2_000],
  ["$LOFI: $0 fees, aping $500", 500],
  ["$LOFI up 20% or 10x, 500 holders", 1_000],
  ["$LOFI mcap $1.5m", 1_000],
  ["$LOFI to $10M mcap, aping $500", 500],
  ["$LOFI did $5m volume", 1_000],
  ["$LOFI mcap $2B", 1_000],
  ["$LOFI mcap $10bn", 1_000],
  ["$LOFI did $5mm, FDV $20MN, aping $500", 500],
  ["$LOFI to $1t or $2tn", 1_000],
  ["$LOFI mcap $1,500M, $2.5b FDV, aping $500", 500],
  ["$LOFI: aping $500, then $900", 1_000],
])("without AI the amount is the only amount with $: %s", async (text, amountUsd) => {
  expect(await resolve(text)).toMatchObject({ kind: "token", amountUsd });
});

test("without AI several similar coins give choose without claims", async () => {
  const similar = [hit("LOFI", 2, 1), hit("LOFI", 1, 2)];
  const result = await resolve(POST_TEXT, similar);
  expect(result).toMatchObject({ kind: "choose", options: similar, amountUsd: 500 });
  expect(result).not.toHaveProperty("claims");
});

test.each(["LOFI going to 10x, aping $500", "$LOFI or $MOON with $500", "LOFI will hit $10M, aping $500", "LOFI will hit $10bn, aping $500"])(
  "without AI no ticker or two tickers is unclear: %s", async (text) => {
    expect(await resolve(text)).toEqual({ kind: "unclear" });
    expect(searched).toEqual([]);
  });

test("post: ticker, amount and claims", async () => {
  expect(await resolveParsed({})).toEqual(
    { kind: "post", coinType: hit("LOFI", 0).coinType, amountUsd: 500, claims: CLAIMS, truncated: false });
  expect(searched).toEqual(["LOFI"]);
  expect(await resolveParsed({ ticker: null, amountUsd: -5, truncated: true }))
    .toEqual({ kind: "post", coinType: null, amountUsd: 1_000, claims: CLAIMS, truncated: true });
  expect(await resolveParsed({}, [])).toMatchObject({ kind: "post", coinType: null });
  const similar = [hit("LOFI", 2, 1), hit("LOFI", 1, 2)];
  expect(await resolveParsed({ truncated: true }, similar))
    .toMatchObject({ kind: "choose", amountUsd: 500, claims: CLAIMS, truncated: true });
  expect(await resolveParsed({ kind: "token" }, similar)).not.toHaveProperty("claims");
});

test("token from free text; a coin type only if it is in the text", async () => {
  expect(await resolveParsed({ kind: "token" })).toEqual({ kind: "token", coinType: hit("LOFI", 0).coinType, amountUsd: 500 });
  expect(await resolveParsed({ kind: "token", ticker: null, coinType: LOFI }, [], `check ${LOFI} please`))
    .toEqual({ kind: "token", coinType: LOFI, amountUsd: 500 });
  expect(await resolveParsed({ kind: "token", ticker: null, coinType: LOFI })).toEqual({ kind: "unclear" });
  expect(await resolveParsed({ kind: "wallet" })).toEqual({ kind: "unclear" });
  expect(await resolveParsed({ kind: "unclear" })).toEqual({ kind: "unclear" });
});

// Recorded BUCK package: 43 types, the coins BKT (no pools, 404) and BUCK.
const buck = JSON.parse(fixture("sui/resolve-buck")) as {
  package: { data: { object: { asMovePackage: { modules: { nodes:
    { name: string; datatypes: { nodes: { name: string }[] } }[] } } } } };
  coins: unknown[]; pools: Record<string, unknown>;
};
const BUCK_PACKAGE = "0xce7ff77a83ea0cb6fd39bd8748e2ec89a3f41e8efdc3f4eb123e0ca37b184db2";
const BKT = `${BUCK_PACKAGE}::bkt::BKT`;
const BUCK = `${BUCK_PACKAGE}::buck::BUCK`;

test("package with several coins: the recorded BUCK gives the coin with pools, metadata is requested in batches of METADATA_BATCH", async () => {
  const sizes: number[] = [];
  const types = buck.package.data.object.asMovePackage.modules.nodes
    .flatMap((m) => m.datatypes.nodes.map((t) => `${BUCK_PACKAGE}::${m.name}::${t.name}`));
  // Responses were recorded in batches of 10; map them by type so the test does not depend on the batch size.
  const recorded = (buck.coins as { data: object }[]).flatMap((response) => Object.values(response.data));
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = decodeURIComponent(String(input instanceof Request ? input.url : input));
    if (url.includes("geckoterminal")) {
      const found = buck.pools[url.split("/tokens/")[1]!.replace("/pools", "")];
      return found ? new Response(JSON.stringify(found))
        : new Response(fixture("geckoterminal/not-found"), { status: 404 });
    }
    const { query } = JSON.parse(String(init?.body)) as { query: string };
    if (!query.includes("coinMetadata")) return new Response(JSON.stringify(buck.package));
    const asked = [...query.matchAll(/coinType: "([^"]+)"/g)];
    sizes.push(asked.length);
    const data = Object.fromEntries(asked.map(([, type], i) => [`q${i}`, recorded[types.indexOf(type!)]]));
    return new Response(JSON.stringify({ data }));
  });
  const result = await resolveInput(BUCK_PACKAGE, {
    sui: createSuiReader({ url: "https://sui.test/graphql" }),
    market: createMarketData({ baseUrl: "https://geckoterminal.test" }),
  });
  expect(result).toEqual({ kind: "token", coinType: BUCK, amountUsd: 1_000 });
  expect(sizes).toEqual([7, 7, 7, 7, 7, 7, 1]);
});

/** The BUCK package with its two coins and the given pool liquidity; no value means no pools. */
function resolveBuck(liquidity: Record<string, number>, dates: (string | null)[] = ["2025-01-01T00:00:00Z"]) {
  const sui = {
    query: async () => buck.package.data,
    batch: async (types: string[]) => types.map((type) => (type === BKT || type === BUCK ? { symbol: "X" } : null)),
  };
  const pools = async (coinType: string) => (coinType in liquidity
    ? dates.map((createdAt) => ({ tvlUsd: liquidity[coinType]!, createdAt })) : []);
  return resolveInput(BUCK_PACKAGE, { sui, market: { pools } } as unknown as ResolveDeps);
}

test("several coins: a 10x lead gives token, no lead gives choose in descending order", async () => {
  expect(await resolveBuck({ [BKT]: 1_000, [BUCK]: 100 })).toMatchObject({ kind: "token", coinType: BKT });
  expect(await resolveBuck({ [BKT]: 100, [BUCK]: 900 }))
    .toMatchObject({ kind: "choose", options: [{ coinType: BUCK }, { coinType: BKT }], amountUsd: 1_000 });
});

test.each([
  ["every pool has a date: the oldest one", "2025-01-01T00:00:00Z", "2025-01-01T00:00:00Z"],
  ["one pool has no date: null", null, null],
])("date of the package coin: %s", async (_, second, createdAt) => {
  expect(await resolveBuck({ [BKT]: 100, [BUCK]: 100 }, ["2026-01-01T00:00:00Z", second]))
    .toMatchObject({ kind: "choose", options: [{ createdAt }, { createdAt }] });
});

test("several coins and none has a pool: NO_MARKET", async () => {
  await expect(resolveBuck({})).rejects.toMatchObject({ code: "NO_MARKET" });
});

test.each([
  [false, "This package has no coin"],
  [true, "This package is too large to scan. Paste the coin type."],
])("package without a coin (more pages: %s) is TOKEN_NOT_FOUND", async (hasNextPage, message) => {
  const modules = { pageInfo: { hasNextPage }, nodes: [{ name: "m", datatypes: { pageInfo: { hasNextPage: false }, nodes: [{ name: "T" }] } }] };
  const sui = { query: async () => ({ object: { asMovePackage: { modules } } }), batch: async () => [null] };
  await expect(resolveInput(PACKAGE, { sui } as unknown as ResolveDeps))
    .rejects.toMatchObject({ code: "TOKEN_NOT_FOUND", message });
});

test.each([
  ["module", true, false],
  ["type", false, true],
])("not all %s pages were read and there is a coin with a pool: no automatic choice", async (_, moreModules, moreTypes) => {
  const types = { pageInfo: { hasNextPage: moreTypes }, nodes: [{ name: "A" }] };
  const modules = { pageInfo: { hasNextPage: moreModules }, nodes: [{ name: "m", datatypes: types }] };
  const sui = { query: async () => ({ object: { asMovePackage: { modules } } }), batch: async () => [{ symbol: "A" }] };
  const market = { pools: async () => [{ tvlUsd: 100, createdAt: "2025-01-01T00:00:00Z" }] };
  await expect(resolveInput(PACKAGE, { sui, market } as unknown as ResolveDeps))
    .rejects.toMatchObject({ code: "TOKEN_NOT_FOUND", message: "This package is too large to scan. Paste the coin type." });
});

const call = (text: unknown) =>
  POST(new Request("http://t/api/resolve", { method: "POST", body: JSON.stringify({ text }) }));

test("the route caches the response for 5 minutes", async () => {
  vi.useFakeTimers({ now: new Date("2026-01-01T00:00:00Z") });
  const expected = { kind: "token", coinType: LOFI, amountUsd: 500 };
  expect(await (await call("$LOFI 500")).json()).toEqual(expected);
  vi.advanceTimersByTime(299_000);
  expect(await (await call("$LOFI 500")).json()).toEqual(expected);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(2_000);
  await call("$LOFI 500");
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test("the route: ticker search is cached separately from the text and survives a source failure", async () => {
  vi.useFakeTimers({ now: new Date("2026-02-01T00:00:00Z"), toFake: ["Date"] });
  vi.spyOn(console, "error").mockImplementation(() => {});
  let down = false;
  const source = vi.fn(async () => down ? new Response("", { status: 500 }) : new Response(JSON.stringify({ data: [] })));
  vi.stubGlobal("fetch", source);
  const choose = { kind: "choose", options: [], stamp: { source: "GeckoTerminal", at: "2026-02-01T00:00:00.000Z" } };
  expect(await (await call("MOON")).json()).toMatchObject({ ...choose, amountUsd: 1_000 });
  vi.advanceTimersByTime(60_000);
  // Different text and case, the same key.
  expect(await (await call("$moon 500")).json()).toMatchObject({ ...choose, amountUsd: 500 });
  expect(source).toHaveBeenCalledTimes(1);
  down = true;
  vi.advanceTimersByTime(600_000);
  const stale = await call("moon 2k");
  expect(stale.status).toBe(200);
  expect(await stale.json()).toMatchObject({ ...choose, amountUsd: 2_000 });
  expect(source.mock.calls.length).toBeGreaterThan(1);
});

test("empty text is INVALID_INPUT", async () => {
  expect((await call("   ")).status).toBe(400);
});

/** The route with the real analysis: Claude is replaced at the network level, the request comes from its own IP. */
function stubClaude(status: number) {
  vi.stubEnv("ANTHROPIC_API_KEY", "test");
  const claude = vi.fn(async () => new Response(fixture("anthropic/parse-post"), {
    status, headers: { "content-type": "application/json" },
  }));
  vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) =>
    String(input instanceof Request ? input.url : input).includes("anthropic") ? claude() : fetchMock(input, init));
  return claude;
}
const from = async (ip: string, text: string) => {
  const response = await POST(new Request("http://t/api/resolve",
    { method: "POST", headers: { "x-real-ip": ip }, body: JSON.stringify({ text }) }));
  return { status: response.status, body: await response.json() };
};

test("the route: AI failed, unclear, and this is not cached", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const claude = stubClaude(500);
  for (let i = 0; i < 2; i++) {
    expect(await from("ai-down", "what about that dog coin")).toEqual({ status: 200, body: { kind: "unclear" } });
  }
  expect(claude).toHaveBeenCalledTimes(2);
});

test("the route: AI failed but the text has a ticker: an answer without AI, not cached", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const claude = stubClaude(500);
  for (let i = 0; i < 2; i++) {
    expect(await from("ai-down-ticker", POST_TEXT))
      .toEqual({ status: 200, body: { kind: "token", coinType: LOFI, amountUsd: 500 } });
  }
  expect(claude).toHaveBeenCalledTimes(2);
});

test("the route: the AI limit is 10 per minute and the general limit is not used up", async () => {
  const claude = stubClaude(200);
  // The text does not contain the fixture quotes, so the claims are dropped; the ticker and the amount remain.
  for (let i = 0; i < 10; i++) {
    expect((await from("ai-limit", `thinking about that dog coin, take ${i}`)).body)
      .toMatchObject({ kind: "post", amountUsd: 500, claims: [] });
  }
  expect((await from("ai-limit", "thinking about that dog coin, take 0")).status).toBe(200);
  expect(await from("ai-limit", "one more dog coin story")).toMatchObject({ status: 429, body: { error: { code: "RATE_LIMITED" } } });
  expect((await from("ai-limit", "$LOFI 500")).status).toBe(200);
  expect(claude).toHaveBeenCalledTimes(10);
});
