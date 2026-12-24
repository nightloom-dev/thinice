// GET /api/wallet?address= (contracts/api.md) без клиентов сети: их передаёт route.ts, в тестах — поддельные.
import { isValidSuiAddress, normalizeSuiAddress } from "@mysten/sui/utils";
import { z } from "zod";
import { cached, type Store } from "../../../lib/cache.ts";
import { entryTiming } from "../../../lib/liquidity.ts";
import { WALLET_CACHE_TTL_SEC, WALLET_PARTIAL_CACHE_TTL_SEC } from "../../../lib/thresholds.ts";
import { readWallet } from "../../../lib/wallet.ts";
import type { MarketData, Quoter } from "../../../src/contracts/market.ts";
import type { SuiReader } from "../../../src/contracts/sui.ts";
import type { WalletReport } from "../../../src/contracts/wallet.ts";

export const schema = z.object({
  address: z.string().refine(isValidSuiAddress, "Expected a Sui address")
    .transform((address) => normalizeSuiAddress(address)),
});

// Неполный отчёт (источник цен ответил не на всё) не занимает кэш на полный срок.
const ttlOf = (r: WalletReport) =>
  r.unpriced.length > 0 || r.thinIceNotMeasured > 0 || r.pricesMissing > 0 || r.trades?.some((t) => !t.checked)
    ? WALLET_PARTIAL_CACHE_TTL_SEC
    : WALLET_CACHE_TTL_SEC;

export const walletHandler = (deps: { sui: SuiReader; quoter: Quoter; market: MarketData }) =>
  async ({ address }: z.output<typeof schema>, { store }: { store: Store }) =>
    (await cached(store, "wallet", address, WALLET_CACHE_TTL_SEC,
      () => readWallet({ ...deps, entryTiming }, address), ttlOf)).value;
