import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { POST } from "../../app/api/resolve/route.ts";
import { resolveInput } from "../../lib/resolve.ts";
import { createSuiReader } from "../../lib/sui.ts";
import type { MarketData, TokenHit } from "../../src/contracts/market.ts";

const PACKAGE = "0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503";
const LOFI = `${PACKAGE}::LOFI::LOFI`;
const fixture = (path: string) => readFileSync(new URL(`../fixtures/${path}.json`, import.meta.url), "utf8");
const sui = JSON.parse(fixture("sui/resolve")) as Record<"package" | "coins" | "wallet" | "object", unknown>;

const hit = (symbol: string, liquidityUsd: number, n = 1): TokenHit =>
  ({ coinType: `0x${String(n).padStart(64, "0")}::t::T`, symbol, liquidityUsd, createdAt: "2025-01-01T00:00:00Z" });

/** Источники подменяются на уровне сети: ответы — записанные. */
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
  vi.useRealTimers();
});

test.each([
  ["$LOFI", "LOFI", 1_000],
  ["$LOFI 500", "LOFI", 500],
  ["lofi 2k", "lofi", 2_000],
  ["lofi 1.5K", "lofi", 1_500],
  ["lofi 1,500", "lofi", 1_500],
  ["  $lofi   $500 ", "lofi", 500],
])("тикер с суммой: %s", async (text, ticker, amountUsd) => {
  expect(await resolve(text)).toMatchObject({ kind: "token", amountUsd });
  expect(searched).toEqual([ticker]);
});

test("нулевая сумма — INVALID_INPUT", async () => {
  await expect(resolve("lofi 0")).rejects.toMatchObject({ code: "INVALID_INPUT" });
});

test("два похожих тикера — choose, не больше 5", async () => {
  const hits = [hit("LOFI", 900, 1), hit("LOFI", 100, 2)];
  expect(await resolve("lofi 2k", hits)).toEqual({ kind: "choose", options: hits, amountUsd: 2_000 });
  const many = [6, 5, 4, 3, 2, 1].map((n) => hit("LOFI", n * 100, n));
  expect(await resolve("lofi", many)).toMatchObject({ kind: "choose", options: many.slice(0, 5) });
});

test("отрыв по ликвидности в 10 раз — выбираем первый; пусто и нули — choose", async () => {
  expect(await resolve("lofi", [hit("LOFI", 1_000, 1), hit("LOFI", 100, 2)]))
    .toMatchObject({ kind: "token", coinType: hit("LOFI", 0, 1).coinType });
  expect(await resolve("lofi", [hit("LOFI", 0, 1), hit("LOFI", 0, 2)])).toMatchObject({ kind: "choose" });
  expect(await resolve("lofi", [])).toMatchObject({ kind: "choose", options: [] });
});

test("тип монеты — сразу на токен, в полной форме", async () => {
  expect(await resolve(`${LOFI} 500`)).toEqual({ kind: "token", coinType: LOFI, amountUsd: 500 });
  expect(await resolve("0x2::sui::SUI"))
    .toEqual({ kind: "token", coinType: `0x${"2".padStart(64, "0")}::sui::SUI`, amountUsd: 1_000 });
  expect(fetchMock).not.toHaveBeenCalled();
});

test("адрес: пакет — его монета, объекта нет — кошелёк, прочий объект — unclear", async () => {
  expect(await resolve(PACKAGE)).toEqual({ kind: "token", coinType: LOFI, amountUsd: 1_000 });
  const wallet = `0xdeadbeef${"0".repeat(55)}1`;
  expect(await resolve(wallet)).toEqual({ kind: "wallet", address: wallet });
  expect(await resolve(`0x${"6".padStart(64, "0")}`)).toEqual({ kind: "unclear" });
});

test.each(["https://x.com/someone/status/1864000000000000000?s=20", "twitter.com/a_b/status/1"])(
  "ссылка на X — просим текст: %s", async (text) => {
    expect(await resolve(text)).toEqual({ kind: "paste_text" });
  });

test("digest и свободный текст — unclear; свободный текст уходит в freeText", async () => {
  expect(await resolve("8sZ5Qm1rVvJ3cWq9tKx2bNfHyLpD4gAeUu7RjTnMkXoP")).toEqual({ kind: "unclear" });
  const post = "$LOFI going to 10x this week. Aping $500";
  expect(await resolve(post)).toEqual({ kind: "unclear" });
  const freeText = vi.fn(async () => ({ kind: "paste_text" }) as const);
  await resolveInput(post, { sui: createSuiReader({ url: "https://sui.test/graphql" }), market: market([]), freeText });
  expect(freeText).toHaveBeenCalledWith(post);
  expect(searched).toEqual([]);
});

const call = (text: unknown) =>
  POST(new Request("http://t/api/resolve", { method: "POST", body: JSON.stringify({ text }) }));

test("маршрут кэширует ответ на 5 минут", async () => {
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

test("пустой текст — INVALID_INPUT", async () => {
  expect((await call("   ")).status).toBe(400);
});
