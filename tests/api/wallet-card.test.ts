// GET /api/wallet/card (ADR-0033): картинка кошелька по отчёту /api/wallet.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { schema, walletCardHandler } from "../../app/api/wallet/card/handler.ts";
import { memoryStore } from "../../lib/cache.ts";
import { route } from "../../lib/http.ts";
import { RATE_CHECKS_PER_MIN } from "../../lib/thresholds.ts";
import type { MarketData, Quoter } from "../../src/contracts/market.ts";
import type { SuiReader } from "../../src/contracts/sui.ts";

// Вне запроса next/headers не отвечает; адрес сайта картинка берёт из него.
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "thinice.example" }) }));

const OWNER = `0x${"ab12".repeat(16)}`;
const OTHER = `0x${"cd34".repeat(16)}`;
const LOFI = `0x${"1".repeat(64)}::lofi::LOFI`;

/** Кошелёк с одной монетой или пустой; сделок нет. */
const walletSui = (nodes = [{ coinType: { repr: LOFI }, totalBalance: "5300000000000" }]) => ({
  query: async (document: string) => document.includes("balances(")
    ? {
      checkpoint: { sequenceNumber: 7, timestamp: "2026-12-22T14:32:05Z" },
      address: { balances: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } },
    }
    : { transactions: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [] } },
  batch: async (items: unknown[]) => items.map(() => ({ symbol: "LOFI", decimals: 9, supply: null })),
}) as unknown as SuiReader;
const downSui = { query: async () => { throw new Error("down"); } } as unknown as SuiReader;

// На бумаге 5300 монет по $1, на руки — 3378 USDC.
const market = { priceUsd: async () => ({ [LOFI]: { usd: 1, volume24hUsd: null } }) } as unknown as MarketData;
const quoter = { quote: async () => ({ amountOut: 3_378_000_000n }) } as unknown as Quoter;

const handle = (sui: SuiReader) => {
  const get = route(schema, walletCardHandler({ sui, quoter, market }), { store: memoryStore() });
  return (query: string, ip = "1.1.1.1") =>
    get(new Request(`https://thinice.example/api/wallet/card?${query}`, { headers: { "x-real-ip": ip } }));
};
const png = async (response: Response) => Buffer.from(await response.arrayBuffer());
const post = (response: Response) => new URLSearchParams(response.headers.get("x-card-text")!).get("text");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T14:33:00Z") });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("PNG 1200×675 и текст поста в заголовке; числа из запроса не берём, общим кэшам не отдаём", async () => {
  const response = await handle(walletSui())(`address=${OWNER}&paperUsd=9`);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("image/png");
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(post(response)).toBe("This wallet shows $5,300. What it can take out right now: $3,378.");
  const picture = await png(response);
  expect(picture.subarray(1, 4).toString()).toBe("PNG");
  expect([picture.readUInt32BE(16), picture.readUInt32BE(20)]).toEqual([1200, 675]);
});

// Рисунок зависит от адреса, только если адрес на нём есть: два кошелька с одинаковыми монетами.
test("hide=1 — адреса нет ни в рисунке, ни в тексте", async () => {
  const get = handle(walletSui());
  const [shown, shownOther] = [await get(`address=${OWNER}`), await get(`address=${OTHER}`)];
  expect((await png(shown)).equals(await png(shownOther))).toBe(false);

  const [hidden, hiddenOther] = [await get(`address=${OWNER}&hide=1`), await get(`address=${OTHER}&hide=1`)];
  expect([...hidden.headers].join()).not.toMatch(/ab12/i);
  expect(post(hidden)).toBe(post(hiddenOther));
  expect((await png(hidden)).equals(await png(hiddenOther))).toBe(true);
});

test.each(["", "address=lofi", "address=0x2", `address=${OWNER}&hide=0`, `address=${OWNER}&hide=`])(
  "неверный вход %j — INVALID_INPUT", async (query) => {
    const response = await handle(walletSui())(query);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "INVALID_INPUT" } });
  });

test("лимит — на IP посетителя: другому картинка открывается", async () => {
  const get = handle(walletSui([]));
  for (let i = 0; i < RATE_CHECKS_PER_MIN; i++) expect((await get(`address=${OWNER}`)).status).toBe(422);
  const over = await get(`address=${OWNER}`);
  expect(over.status).toBe(429);
  expect(await over.json()).toMatchObject({ error: { code: "RATE_LIMITED" } });
  expect((await get(`address=${OWNER}`, "2.2.2.2")).status).toBe(422);
});

test("продавать нечего — NO_MARKET", async () => {
  const response = await handle(walletSui([]))(`address=${OWNER}`);
  expect(response.status).toBe(422);
  expect(await response.json()).toMatchObject({ error: { code: "NO_MARKET" } });
});

test("отказ источника — UPSTREAM_UNAVAILABLE", async () => {
  const response = await handle(downSui)(`address=${OWNER}`);
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({ error: { code: "UPSTREAM_UNAVAILABLE" } });
});
