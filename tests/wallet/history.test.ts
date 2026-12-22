import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { SuiReader } from "../../src/contracts/sui.ts";
import { createSuiReader } from "../../lib/sui.ts";
import { readTrades } from "../../lib/wallet/history.ts";
import { METADATA_BATCH } from "../../lib/thresholds.ts";
import recorded from "../fixtures/sui/wallet/history.json";

const NOW = Date.parse(recorded.recordedAt);
beforeEach(() => void vi.useFakeTimers({ now: NOW }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("записанная история живого адреса: 300 транзакций, из них обмены, цена по пулу Cetus с наименьшим сдвигом", async () => {
  vi.stubGlobal("fetch", async (_url: unknown, init: { body: string }) => {
    const { query, variables } = JSON.parse(init.body);
    const hit = recorded.responses.find((r) => r.query === query && JSON.stringify(r.variables) === JSON.stringify(variables));
    if (!hit) throw new Error(`not recorded: ${query.slice(0, 80)}`);
    return Response.json({ data: hit.data });
  });
  const trades = await readTrades(createSuiReader({ url: "http://sui.test" }), recorded.address);

  expect(trades).toHaveLength(105);
  expect(trades.filter((t) => t.price)).toHaveLength(99);
  expect(trades.map((t) => t.at)).toEqual(trades.map((t) => t.at).sort());

  const buy = trades.find((t) => t.digest.startsWith("BJMaov"))!;
  expect(buy).toMatchObject({ side: "buy", token: { symbol: "LOFI", decimals: 9 }, quote: { symbol: "SUI" } });
  expect(buy.price!.after / buy.price!.before - 1).toBeCloseTo(0.04514, 5);
  expect(buy.price!.before).toBeCloseTo(0.0089444, 7);
  expect(buy.price!.pool).toBe("0xd6918afa64d432b84b48088d165b0dda0b7459463a7d66365f7ff890cae22d2d");
  // Во всех измеренных сделках цена идёт за стороной: покупка поднимает, продажа опускает.
  for (const t of trades) if (t.price) expect(t.price.after > t.price.before).toBe(t.side === "buy");
});

// Синтетические границы: ответы в форме GraphQL.
const ME = "0xaa";
const SUI = `0x${"2".padStart(64, "0")}::sui::SUI`;
const TOKEN = "0x7::t::T";
const OTHER = "0x8::o::O";
const CETUS = "0x1eabed72c53feb3805120a081dc15963c204dc8d091542592abaf7a35689b2fb::pool::Pool";
const DECIMALS: Record<string, number> = { [SUI]: 9, [TOKEN]: 6, [OTHER]: 6 };
const Q64 = 2n ** 64n;

interface Tx { digest: string; ageMs?: number; balances?: [string, bigint][]; pools?: unknown[] }
const BUY: [string, bigint][] = [[SUI, -1_000_000_000n], [TOKEN, 5_000_000n]];

const pool = (a: string, b: string, before: bigint, after: bigint, pkg = CETUS, address = `${a}-${b}`) => ({
  address,
  inputState: { asMoveObject: { contents: { type: { repr: `${pkg}<${a},${b}>` }, json: { current_sqrt_price: String(before) } } } },
  outputState: { asMoveObject: { contents: { json: { current_sqrt_price: String(after) } } } },
});

/** txs — новые впереди; changesPage — сколько objectChanges нода отдаёт за раз. */
function chain(txs: Tx[], changesPage = 50) {
  const ascending = [...txs].reverse();
  const pages: number[] = [];
  const changes = (digest: string, from: number) => {
    const all = txs.find((t) => t.digest === digest)!.pools ?? [];
    const to = from + changesPage;
    return { effects: { objectChanges: { pageInfo: { hasNextPage: to < all.length, endCursor: String(to) }, nodes: all.slice(from, to) } } };
  };
  const sui: SuiReader = {
    async query<T>(document: string, variables?: Record<string, unknown>) {
      if (!variables) {
        const [, digest, after] = document.match(/digest: "([^"]+)".*after: "(\d+)"/s)!;
        return { transaction: changes(digest!, Number(after)) } as T;
      }
      const end = variables.before === null ? ascending.length : Number(variables.before);
      const start = Math.max(0, end - (variables.last as number));
      pages.push(end - start);
      return { transactions: {
        pageInfo: { hasPreviousPage: start > 0, startCursor: String(start) },
        nodes: ascending.slice(start, end).map(({ digest, ageMs = 1_000, balances = BUY }) => ({ digest, effects: {
          status: "SUCCESS", timestamp: new Date(NOW - ageMs).toISOString(),
          balanceChanges: { pageInfo: { hasNextPage: false }, nodes: balances.map(([coin, amount]) => ({
            owner: { address: ME }, coinType: { repr: coin }, amount: String(amount),
          })) },
        } })),
      } } as T;
    },
    async batch<I, T>(items: I[], fragment: (item: I) => string) {
      return items.map((item) => {
        const text = fragment(item);
        const digest = text.match(/digest: "([^"]+)"/)?.[1];
        const coin = text.match(/coinType: "([^"]+)"/)?.[1];
        return (digest ? changes(digest, 0) : { symbol: "X", decimals: DECIMALS[coin!] }) as T;
      });
    },
    simulate: () => Promise.reject(new Error("unused")),
  };
  return { sui, pages };
}

test("изменение SUI меньше 0.05 — газ, а не сторона сделки", async () => {
  const { sui } = chain([
    { digest: "tokenForToken", balances: [[SUI, -49_999_999n], [TOKEN, -10n], [OTHER, 10n]] },
    { digest: "gasOnly", balances: [[SUI, -49_999_999n], [TOKEN, 10n]] },
    { digest: "smallBuy", balances: [[SUI, -50_000_000n], [TOKEN, 10n]] },
  ]);
  const trades = await readTrades(sui, ME);
  expect(trades.map((t) => t.digest)).toEqual(["smallBuy", "tokenForToken"]);
  expect(trades[1]).toMatchObject({ side: "buy", token: { coinType: OTHER }, quote: { coinType: TOKEN, amount: 10n } });
});

test("токен второй в пуле — цена переворачивается с учётом decimals; объекты читаются постранично", async () => {
  // raw: 4 TOKEN за 1 SUI → 4000 целых TOKEN за SUI → TOKEN стоит 0.00025 SUI; после — вчетверо дороже.
  const { sui } = chain([{ digest: "d", pools: [pool(OTHER, SUI, Q64, 2n * Q64), pool(SUI, TOKEN, 2n * Q64, Q64)] }], 1);
  const [trade] = await readTrades(sui, ME);
  expect(trade!.price!.before).toBeCloseTo(0.00025, 12);
  expect(trade!.price!.after).toBeCloseTo(0.001, 12);
  expect(trade!.price!.quoteType).toBe(SUI);
  expect(trade!.price!.pool).toBe(`${SUI}-${TOKEN}`);
});

test.each([
  ["первый", (a: bigint, b: bigint) => [a, b]],
  ["вторая монета, пулы в обратном порядке", (a: bigint, b: bigint) => [b, a]],
])("несколько пулов Cetus — берём наименьший сдвиг (токен %s)", async (name, order) => {
  const flipped = name !== "первый";
  // Сдвиги цены -0.1% и -2.2%: sqrt меняется вдвое меньше; у второй монеты sqrt растёт, когда цена токена падает.
  const moved = (permille: number) => (Q64 * BigInt(Math.round(Math.sqrt(1 - permille / 1000) ** (flipped ? -1 : 1) * 1e12))) / 10n ** 12n;
  const make = (quote: string, permille: number, address: string) =>
    pool(...(flipped ? [quote, TOKEN] : [TOKEN, quote]) as [string, string], Q64, moved(permille), CETUS, address);
  const [x, y] = order(1n, 22n);
  const pools = [x, y].map((p) => (p === 1n ? make(SUI, 1, "shallow") : make(OTHER, 22, "deep")));
  const { sui } = chain([{ digest: "split", balances: [[SUI, 1_000_000_000n], [TOKEN, -5_000_000n]], pools }]);
  const [trade] = await readTrades(sui, ME);
  expect(trade!.price).toMatchObject({ pool: "shallow", quoteType: SUI });
  expect(trade!.price!.after / trade!.price!.before - 1).toBeCloseTo(-0.001, 9);
});

test("без пула Cetus цена не измерена", async () => {
  const { sui } = chain([
    { digest: "otherDex", pools: [pool(TOKEN, SUI, Q64, 2n * Q64, "0x99::pool::Pool")] },
  ]);
  const trades = await readTrades(sui, ME);
  expect(trades.map((t) => t.price)).toEqual([null]);
});

test("старше 90 дней не берём и дальше не листаем", async () => {
  const days90 = 90 * 86_400_000;
  const old = Array.from({ length: 60 }, (_, i) => ({ digest: `old${i}`, ageMs: days90 + 1 + i }));
  const { sui, pages } = chain([{ digest: "new" }, { digest: "edge", ageMs: days90 }, ...old]);
  expect((await readTrades(sui, ME)).map((t) => t.digest)).toEqual(["edge", "new"]);
  expect(pages).toEqual([50]);
});

test("не больше 300 последних транзакций", async () => {
  const { sui, pages } = chain(Array.from({ length: 320 }, (_, i) => ({ digest: `t${i}`, ageMs: 1_000 + i })));
  const trades = await readTrades(sui, ME);
  expect(trades).toHaveLength(300);
  expect([trades[0]!.digest, trades.at(-1)!.digest]).toEqual(["t299", "t0"]);
  expect(pages).toEqual([50, 50, 50, 50, 50, 50]);
});

test("coinMetadata запрашиваем пачками METADATA_BATCH: больше нода не принимает", async () => {
  const { sui } = chain([{ digest: "d" }]);
  const sizes: (number | undefined)[] = [];
  const batch: SuiReader["batch"] = (items, fragment, size) => {
    if (fragment(items[0]!).startsWith("coinMetadata")) sizes.push(size);
    return sui.batch(items, fragment, size);
  };
  await readTrades({ ...sui, batch }, ME);
  expect(sizes).toEqual([METADATA_BATCH]);
});
