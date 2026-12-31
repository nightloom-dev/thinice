import { isValidSuiAddress, normalizeSuiAddress } from "@mysten/sui/utils";
import { z } from "zod";
import { cached, peek, type Store } from "../../../lib/cache.ts";
import { inParts } from "../../../lib/http.ts";
import { entryTiming } from "../../../lib/liquidity.ts";
import { STALE_TTL_SEC, WALLET_CACHE_TTL_SEC, WALLET_PARTIAL_CACHE_TTL_SEC } from "../../../lib/thresholds.ts";
import { readWallet } from "../../../lib/wallet.ts";
import type { MarketData, Quoter } from "../../../src/contracts/market.ts";
import type { SuiReader } from "../../../src/contracts/sui.ts";
import type { WalletPart, WalletReport } from "../../../src/contracts/wallet.ts";

export const schema = z.object({
  address: z.string().refine(isValidSuiAddress, "Expected a Sui address")
    .transform((address) => normalizeSuiAddress(address)),
});

const ttlOf = (r: WalletReport) =>
  r.unpriced.length > 0 || r.thinIceNotMeasured > 0 || r.pricesMissing > 0 || r.trades?.some((t) => !t.checked)
    ? WALLET_PARTIAL_CACHE_TTL_SEC
    : WALLET_CACHE_TTL_SEC;

// A new coin without a price (an airdrop) is not a source failure, so only the previous positions count.
const gaps = (r: WalletReport, positions: WalletReport["positions"]) => {
  const lost = new Set(r.unpriced.map((c) => c.coinType));
  return [positions.filter((p) => lost.has(p.coinType)).length, r.pricesMissing,
    r.trades?.filter((t) => !t.checked).length ?? 0];
};

/**
 * A partial source failure doesn't throw, so keep the previous report, with its
 * own stamp, if the new one is only worse.
 */
function fuller(fresh: WalletReport, old: WalletReport | null): WalletReport {
  if (!old || Date.now() - Date.parse(old.stamp.at) >= STALE_TTL_SEC * 1000) return fresh;
  const before = gaps(old, old.positions);
  const after = gaps(fresh, old.positions);
  if (after.some((n, i) => n < before[i]!) || !after.some((n, i) => n > before[i]!)) return fresh;
  // A coin without a price goes to unpriced, so both lists tell whether the wallet has changed. Dust is left out.
  const coin = (c: { coinType: string; amount: string }) => `${c.coinType} ${c.amount}`;
  const held = (r: WalletReport) => new Set([...r.positions, ...r.unpriced].map(coin));
  const [oldHeld, freshHeld] = [held(old), held(fresh)];
  const trades = (r: WalletReport) => (r.trades ?? []).map((t) => t.digest).join();
  const known = new Set(old.diagnoses.map((d) => `${d.kind} ${d.digest}`));
  const same = old.positions.every((p) => freshHeld.has(coin(p))) && fresh.positions.every((p) => oldHeld.has(coin(p))) &&
    trades(old) === trades(fresh) && fresh.diagnoses.every((d) => known.has(`${d.kind} ${d.digest}`));
  return same ? old : fresh;
}

export const walletHandler = (deps: { sui: SuiReader; quoter: Quoter; market: MarketData }) =>
  async ({ address }: z.output<typeof schema>, { store }: { store: Store }, hear?: (part: WalletPart) => void) =>
    (await cached<WalletReport, WalletPart>(store, "wallet", address, WALLET_CACHE_TTL_SEC,
      async (say) => fuller(await readWallet({ ...deps, entryTiming }, address, say),
        await peek<WalletReport>(store, "wallet", address)), ttlOf, hear)).value;

/** live: the screen writes the coins in one by one, so it gets them as they become known (WalletPart). */
export const liveSchema = schema.extend({ live: z.literal("1").optional() });

export const liveWalletHandler = (deps: Parameters<typeof walletHandler>[0]) => {
  const report = walletHandler(deps);
  return ({ live, ...input }: z.output<typeof liveSchema>, context: { store: Store }) =>
    (live ? inParts<WalletPart>("report", (say) => report(input, context, say)) : report(input, context));
};
