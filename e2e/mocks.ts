// Route responses for e2e, so screens are tested without network or keys. The numbers come from a constant-product
// pool; the browser itself computes the verdict and the three figures. `npm run check` covers the live network.
import type { Page, Request } from "@playwright/test";
import { HOUR_MS } from "../lib/thresholds";
import type {
  ClusterReport, CurveResponse, ExplainResponse, ResolveResult, RightsReport, SimulateResponse, Stamp,
  Status, StressResponse, TokenResponse, TradeReport, WalletReport,
} from "../src/contracts/index";

export const LOFI = "0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503::LOFI::LOFI";
export const WALLET = "0x" + "a1".repeat(32);
export const CHECKPOINT = 191_234_567;
/** An ordinary coin: LOFI opens on another outcome. */
export const COIN = `0x${"a".repeat(64)}::coin::COIN`;
export const tokenUrl = (amount = 1_000, coinType = COIN) => `/t/${encodeURIComponent(coinType)}?amount=${amount}`;
export const mapUrl = (amount = 1_000) => `/t/${encodeURIComponent(LOFI)}/map?amount=${amount}`;

const CREATOR = "0x" + "c0".repeat(32);
const POOL = "0x" + "b2".repeat(32);
const at = "2026-12-22T12:00:00Z";
const stamp: Stamp = { source: "Sui GraphQL", at, checkpoint: CHECKPOINT };
const check = (id: TokenResponse["sellable"]["id"], status: Status, title: string, detail: string) =>
  ({ id, status, title, detail, source: "Sui GraphQL" });

// Pool: $60k and 60M tokens. $100 is solid, $20,000 is broken (about 40% is lost).
const USD = 60_000;
const TOKENS = 60_000_000;
const buy = (usd: number) => (TOKENS * usd) / (USD + usd);
const sell = (tokens: number) => (USD * tokens) / (TOKENS + tokens);
const grid = (from: number, to: number) => Array.from({ length: 12 }, (_, i) => from * (to / from) ** (i / 11));
// Whole coins. From 8M a $100 entry is no longer solid: the queue takes more than 15%.
const CLUSTER_TOKENS = 4_000_000;
const raw = (tokens: number) => String(BigInt(Math.round(tokens)) * 10n ** 9n);

export const curve: CurveResponse = {
  coinType: LOFI,
  buy: grid(50, 20_000).map((usd) => ({ usd, tokens: buy(usd) })),
  sell: grid(buy(50) / 2, buy(20_000) + CLUSTER_TOKENS).map((tokens) => ({ tokens, usd: sell(tokens) })),
  feePct: 0.25,
  iceHoldsUsd: 928,
  stamp,
};

const rights = (mint: Status): RightsReport => ({
  token: { coinType: LOFI, name: "Lofi", symbol: "LOFI", decimals: 9, iconUrl: null, supply: "1000000000000000000" },
  checks: [
    check("mint", mint, "Minting", mint === "ok" ? "No one can mint more" : "One address can mint more"),
    check("freeze", "ok", "Freezing", "No deny list"),
    check("upgrade", "ok", "Upgrades", "The package can be upgraded, but an upgrade cannot change the supply"),
  ],
  creator: CREATOR,
  notes: ["The creator can still change the code, but not the supply or balances."],
  stamp,
});

export const token = (mint: Status = "ok"): TokenResponse => ({
  rights: rights(mint),
  sellable: check("sellable", "ok", "Sellable", "A test sale went through"),
  liquidity: {
    pools: [{ address: POOL, dex: "cetus", pair: "LOFI / SUI", feePct: 0.25, tvlUsd: 120_000, volume24hUsd: 80_000, createdAt: at }],
    mainPool: POOL, firstPool: POOL, tvlUsd: 120_000,
    feeCheck: check("pool_fee", "ok", "Pool fee", "0.25%"),
    entry: { check: check("entry", "ok", "Entry timing", "Mid-range"), range24hPct: 50, range7dPct: 50, change4hPct: 1 },
    stamp: { source: "GeckoTerminal", at },
  },
});

const clusters: ClusterReport = {
  check: check("clusters", "ok", "Linked wallets", "0.4% of supply"),
  clusters: [{
    id: "1", kind: "linked", wallets: ["0x" + "d1".repeat(32), "0x" + "d2".repeat(32), "0x" + "d3".repeat(32)],
    links: [{ from: "0x" + "d1".repeat(32), to: "0x" + "d2".repeat(32), type: "funding" }],
    tokens: raw(CLUSTER_TOKENS), supplyPct: 0.4, netChange24h: "0", valueUsd: null,
  }],
  largestHolder: null, analysedWallets: 100, stamp,
};

export const simulation: SimulateResponse = {
  ok: true, pool: POOL, soldTokens: raw(buy(1_000)), leftSui: "967000000000", curveSui: "967040000000", checkpoint: CHECKPOINT,
  curveUsd: 967.74, leftUsd: 967.7,
};

export const wallet: WalletReport = {
  address: WALLET, paperUsd: 5_000, handUsd: 3_100,
  positions: [
    { coinType: LOFI, symbol: "LOFI", amount: "4000000", paperUsd: 4_000, handUsd: 3_100, note: null },
    { coinType: "0x2::dead::DEAD", symbol: "DEAD", amount: "1", paperUsd: 1_000, handUsd: 0, note: "no exit market" },
  ],
  unpriced: [],
  diagnoses: [{ kind: "fomo", digest: "9xYz", at, symbol: "LOFI", costUsd: 420, estimate: false }],
  mistakesUsd: 420, thinIceNotMeasured: 0, pricesMissing: 0, stamp,
};

export const TRADE_DIGEST = "Gob6GBobsjoonmPJj5ATFXZ7in9xmwqRJ3R4qTRpWKey";
/** The same wallet with no mistakes: everything is checked, the trade is clean. */
export const cleanWallet: WalletReport = {
  ...wallet, diagnoses: [], mistakesUsd: 0,
  trades: [{ digest: TRADE_DIGEST, at, symbol: "LOFI", side: "buy", usd: 10_000, checked: true }],
};
const trade: TradeReport = {
  digest: TRADE_DIGEST, sender: WALLET, at, swap: { symbol: "LOFI", side: "buy", usd: 10_000 },
  diagnoses: [{ kind: "fomo", digest: TRADE_DIGEST, at, symbol: "LOFI", costUsd: 335, estimate: false }],
  unchecked: [], stamp,
};

/** Exactly one day before the report, so "24 hours later" is available too. */
const tradeAt = "2026-12-21T12:00:00Z";
const [before, moved, after] = [USD / TOKENS, (USD + 10_000) ** 2 / (USD * TOKENS), 0.0011];
const fomo = { ...trade.diagnoses[0]!, at: tradeAt };
export const detailedTrade: TradeReport = {
  ...trade, at: tradeAt,
  diagnoses: [fomo, { ...fomo, kind: "overpaid_pool", costUsd: 75 }],
  detail: {
    tokens: buy(10_000), priceUsd: 10_000 / buy(10_000), movedPct: (moved / before - 1) * 100, poolFeePct: 1,
    // A day before the trade and a day after: flat, a spike in its hour, then the price slides.
    candles: Array.from({ length: 48 }, (_, i) => i - 23).map((hour) => {
      const price = (h: number) => (h < 0 ? before : moved + ((after - moved) * h) / 24);
      const [open, close] = [price(hour - 1), price(hour)];
      return { at: new Date(Date.parse(tradeAt) + hour * HOUR_MS).toISOString(), open, close, high: Math.max(open, close), low: Math.min(open, close) };
    }),
  },
};

export const CLAIMS = [
  { quote: "going to 10x this week", type: "price_target" },
  { quote: "no one can mint more", type: "safety" },
  { quote: "liquidity is $5M deep", type: "liquidity" },
] as const;

const explanation = (by: ExplainResponse["by"]): ExplainResponse => ({
  text: "Selling moves this pool a lot.", by, level: "solid", pricesAt: at,
  claims: [
    { quote: CLAIMS[0].quote, status: "not checkable" },
    { quote: CLAIMS[1].quote, status: "supported" },
    { quote: CLAIMS[2].quote, status: "contradicted" },
  ],
});

interface Options { mint?: Status; ai?: ExplainResponse["by"]; resolve?: ResolveResult; trade?: TradeReport; wallet?: WalletReport }

/** Mocks every route and returns the request log. */
export async function mockApi(page: Page, o: Options = {}): Promise<Request[]> {
  const requests: Request[] = [];
  const stress: StressResponse = { returnedUsd: 967.74, queueUsd: 851, stamp };
  const answers: Record<string, unknown> = {
    "/api/resolve": o.resolve ?? { kind: "token", coinType: LOFI, amountUsd: 1_000 },
    "/api/token": token(o.mint), "/api/curve": curve, "/api/clusters": clusters, "/api/stress": stress,
    "/api/simulate": simulation, "/api/wallet": o.wallet ?? wallet, "/api/trade": o.trade ?? trade, "/api/explain": explanation(o.ai ?? "ai"),
  };
  await page.route("**/api/**", (route) => {
    requests.push(route.request());
    const body = answers[new URL(route.request().url()).pathname];
    return body ? route.fulfill({ json: body }) : route.fulfill({ status: 404, json: { error: { code: "INVALID_INPUT", message: "no mock" } } });
  });
  return requests;
}
