import { readFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import type { AggregatorClient } from "@cetusprotocol/aggregator-sdk";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { explainHandler, schema } from "../../app/api/explain/handler.ts";
import { memoryStore, type Store } from "../../lib/cache.ts";
import { route } from "../../lib/http.ts";
import { RATE_AI_PER_MIN } from "../../lib/thresholds.ts";
import type { ExplainResponse } from "../../src/contracts/api.ts";
import type { MarketData, Quoter, TradeFeed } from "../../src/contracts/market.ts";
import type { SuiReader } from "../../src/contracts/sui.ts";

interface Exchange { request: { query: string }; response: { data: unknown } }
const lofi = JSON.parse(readFileSync("tests/fixtures/sui/rights/lofi.json", "utf8")) as { coinType: string; exchanges: Exchange[] };
const reply = readFileSync("tests/fixtures/anthropic/explain.json", "utf8");

// Права — запись mainnet; кривой нужны только decimals и supply.
const sui = {
  async query(document: string) {
    if (/coinMetadata\(coinType: \$coin\) \{ decimals supply \}/.test(document)) {
      return { coinMetadata: { decimals: 9, supply: String(1_000_000_000n * 10n ** 9n) } };
    }
    const hit = lofi.exchanges.find((e) => e.request.query === document);
    if (!hit) throw new Error("unrecorded query");
    return hit.response.data;
  },
  async simulate() {
    return { ok: true, checkpoint: 1 };
  },
} as unknown as SuiReader;
// Пробная продажа проходит: без неё sellable — unknown, и безопасной суммы нет ни у одной монеты.
const aggregator = { routerSwap: async ({ inputCoin }: { inputCoin: unknown }) => inputCoin } as unknown as AggregatorClient;

// Пул с постоянным произведением: 1 000 000 USDC против 10 000 000 монет.
const quoter: Quoter = {
  async quote(_from, to, amountIn) {
    const [usdc, coin] = [10n ** 12n, 10n ** 16n];
    const [x, y] = to === lofi.coinType ? [usdc, coin] : [coin, usdc];
    return { amountIn, amountOut: (y * amountIn) / (x + amountIn), feePct: 0, dexes: [], router: null, at: "2026-12-22T00:00:00Z" };
  },
};
// Пулов нет — первый пул неизвестен, кластеры не ищутся.
const market = { pools: async () => [], candles: async () => [], trades: async () => [] } as unknown as MarketData & TradeFeed;

const withKey = () => new Anthropic({ apiKey: "test", fetch: async () => new Response(reply, { headers: { "content-type": "application/json" } }) });
const noKey = () => new Anthropic({ apiKey: null, authToken: null, fetch: async () => { throw new Error("no key, no request"); } });

const handle = (deps: { ai?: () => Anthropic; quoter?: Quoter } = {}, store: Store = memoryStore()) => {
  const post = route(schema, explainHandler({ sui, quoter, market, aggregator, ai: withKey, ...deps }), { store });
  return async (input: object = {}) => {
    const body = JSON.stringify({ coinType: lofi.coinType, amountUsd: 1000, ...input });
    const response = await post(new Request("http://t/api/explain", { method: "POST", body }));
    return { status: response.status, body: (await response.json()) as ExplainResponse };
  };
};

// Выход с $1,000 по сетке кривых пула выше (аналитика — около $998, разницу даёт интерполяция).
const EXIT = "$997.87";

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

test("с AI значения в метки подставляет сервер", async () => {
  const { status, body } = await handle()();
  expect(status).toBe(200);
  expect(body.by).toBe("ai");
  expect(body).toMatchObject({ level: "cracking", pricesAt: "2026-12-22T00:00:00Z" }); // время кривой, а не ответа
  expect(body.text).toContain(`you would keep ${EXIT}.`);
});

test("без ключа — шаблон с теми же числами", async () => {
  const { status, body } = await handle({ ai: noKey })();
  expect(status).toBe(200);
  expect(body.by).toBe("template");
  expect(body.text).toContain(`If price returns to where it was before you bought, you keep: ${EXIT}.`);
  expect(body.text).toContain("Your amount: $1,000.00.");
});

/** Отчёт кластеров в кэш: чистая монета или группа с долей supplyPct. */
const seedClusters = (store: Store, supplyPct = 0, status = "ok") => store.set(`cache:clusters:${lofi.coinType}`, JSON.stringify({
  value: {
    check: { id: "clusters", status, title: "Linked wallets", detail: "", source: "Sui GraphQL" },
    clusters: supplyPct ? [{ kind: "linked", tokens: String(1_000_000n * 10n ** 9n), supplyPct }] : [],
    largestHolder: null, analysedWallets: 3, stamp: { source: "Sui GraphQL", at: "2026-12-22T00:00:00Z" },
  },
  at: new Date().toISOString(),
}), 600);

test.each([
  [149.6, "Ice holds up to: $149.00."],
  [20_000, "Ice holds at every amount we check, up to: $20,000.00."],
])("чистая монета: ice_holds_usd %s — вниз до доллара, край сетки назван краем", async (ice, line) => {
  const store = memoryStore();
  await seedClusters(store);
  const post = handle({ ai: noKey }, store);
  await post();
  // Такое число из пула не получить: правим число в кривой, которую первый запрос положил в кэш.
  const key = `cache:curve:${lofi.coinType}:0`;
  const entry = JSON.parse((await store.get(key))!) as { value: { iceHoldsUsd: number } };
  entry.value.iceHoldsUsd = ice;
  await store.set(key, JSON.stringify(entry), 600);
  expect((await post()).body.text).toContain(line);
});

test.each([
  ["доля связанной группы", 10, "ok"],
  ["кластеры не проверены", 0, "unknown"],
  ["danger в проверках", 0, "danger"],
])("безопасной суммы нет (%s) — «Ice holds up to» не называем", async (_name, supplyPct, status) => {
  const store = memoryStore();
  await seedClusters(store, supplyPct, status);
  const { body } = await handle({ ai: noKey }, store)();
  expect(body.text).toContain(EXIT);
  expect(body.text).not.toContain("Ice holds up to");
});

test.each([["ok", true], ["unknown", false]])("проверка кластеров %s — доля связанных кошельков в тексте: %s", async (status, shown) => {
  const store = memoryStore();
  await seedClusters(store, 10, status);
  const { body } = await handle({ ai: noKey }, store)();
  expect(body.text.includes("Supply held by linked wallets: 10%.")).toBe(shown);
  if (!shown) expect(body.text).not.toContain("Supply held by linked wallets");
});

test.each([
  ["заметные доли", 10, 54.44, "ok", ["linked wallets: 10%", "the creator: 54.44%"]],
  ["создатель ниже порога", 10, 4.99, "ok", ["linked wallets: 10%"]],
  ["создатель на пороге", 10, 5, "ok", ["linked wallets: 10%", "the creator: 5%"]],
  ["доли округляются до нуля", 0.004, 0.001, "ok", []],
  ["проверка не закончена", 10, 54.44, "unknown", []],
])("доли в фактах (%s)", async (_name, linkedPct, creatorPct, status, shown) => {
  const store = memoryStore();
  const group = (kind: string, supplyPct: number) => ({ kind, tokens: String(1_000_000n * 10n ** 9n), supplyPct });
  await store.set(`cache:clusters:${lofi.coinType}`, JSON.stringify({
    value: {
      check: { id: "clusters", status, title: "Linked wallets", detail: "", source: "Sui GraphQL" },
      clusters: [group("linked", linkedPct), group("creator", creatorPct)],
      largestHolder: null, analysedWallets: 3, stamp: { source: "Sui GraphQL", at: "2026-12-22T00:00:00Z" },
    },
    at: new Date().toISOString(),
  }), 600);
  const { body } = await handle({ ai: noKey }, store)();
  expect([...body.text.matchAll(/Supply held by ([^:]+: [\d.]+%)/g)].map((match) => match[1])).toEqual(shown);
});

test("лимит AI исчерпан — шаблон, а не RATE_LIMITED", async () => {
  const ai = vi.fn(withKey);
  const post = handle({ ai });
  for (let i = 0; i < RATE_AI_PER_MIN; i++) await post();
  expect(await post()).toMatchObject({ status: 200, body: { by: "template", text: expect.stringContaining(EXIT) } });
  expect(ai).toHaveBeenCalledTimes(RATE_AI_PER_MIN);
});

test("кластеры из кэша: очередь в фактах, обещания сверены с проверками", async () => {
  const store = memoryStore();
  const report = {
    check: { id: "clusters", status: "danger", title: "Linked wallets", detail: "", source: "Sui GraphQL" },
    clusters: [{ kind: "linked", tokens: String(1_000_000n * 10n ** 9n), supplyPct: 12.346 }],
    largestHolder: null, analysedWallets: 3, stamp: { source: "Sui GraphQL", at: "2026-12-22T00:00:00Z" },
  };
  await store.set(`cache:clusters:${lofi.coinType}`, JSON.stringify({ value: report, at: new Date().toISOString() }), 600);
  const claims = [{ quote: "no whales", type: "holders" }, { quote: "100x", type: "price_target" }];
  const { body } = await handle({ ai: noKey }, store)({ claims });
  expect(body.text).toContain("If linked wallets sell first, you keep: $");
  expect(body.text).toContain("Supply held by linked wallets: 12.35%.");
  expect(body.claims).toEqual([
    { quote: "no whales", status: "contradicted" },
    { quote: "100x", status: "not checkable" },
  ]);
});

test("нет рынка — объяснение всё равно есть, без цифр выхода", async () => {
  const { status, body } = await handle({ ai: noKey, quoter: { quote: async () => null } })();
  expect(status).toBe(200);
  expect(body.text).toContain("No way out: ");
  expect(body.text).not.toContain("If price returns");
  expect(body.pricesAt).toBeNull();
});

test("продать нельзя — сумм выхода нет ни в шаблоне, ни в ответе AI", async () => {
  // Отказывает только обратная продажа пробы на 1 SUI: sellable=danger, а кривая остаётся.
  const probe = (await quoter.quote("0x2::sui::SUI", lofi.coinType, 10n ** 9n))!.amountOut;
  const oneWay: Quoter = { quote: async (from, to, amountIn) => (amountIn === probe ? null : quoter.quote(from, to, amountIn)) };
  const { body } = await handle({ quoter: oneWay })();
  expect(body.by).toBe("template");
  expect(body.text).toContain("No way out: ");
  expect(body.text).toContain("Your amount: $1,000.00.");
  expect(body.text).not.toMatch(/you keep|Ice holds/i);
  expect(body.pricesAt).not.toBeNull(); // кривая посчитана, суммы убраны намеренно
});

test.each([
  { coinType: "SUI" }, { amountUsd: 0 }, { amountUsd: "1000" }, { claims: [{ quote: "x", type: "vibes" }] },
])("неверный вход %j — INVALID_INPUT", async (input) => {
  expect(await handle()(input)).toMatchObject({ status: 400, body: { error: { code: "INVALID_INPUT" } } });
});
