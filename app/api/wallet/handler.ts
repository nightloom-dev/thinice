// GET /api/wallet?address= (contracts/api.md) без клиентов сети: их передаёт route.ts, в тестах — поддельные.
import { isValidSuiAddress, normalizeSuiAddress } from "@mysten/sui/utils";
import { z } from "zod";
import { cached, type Store } from "../../../lib/cache.ts";
import { entryTiming } from "../../../lib/liquidity.ts";
import { WALLET_CACHE_TTL_SEC } from "../../../lib/thresholds.ts";
import { readWallet } from "../../../lib/wallet.ts";
import type { MarketData, Quoter } from "../../../src/contracts/market.ts";
import type { SuiReader } from "../../../src/contracts/sui.ts";

export const schema = z.object({
  address: z.string().refine(isValidSuiAddress, "Expected a Sui address")
    .transform((address) => normalizeSuiAddress(address)),
});

export const walletHandler = (deps: { sui: SuiReader; quoter: Quoter; market: MarketData }) =>
  async ({ address }: z.output<typeof schema>, { store }: { store: Store }) =>
    (await cached(store, "wallet", address, WALLET_CACHE_TTL_SEC,
      () => readWallet({ ...deps, entryTiming }, address))).value;
