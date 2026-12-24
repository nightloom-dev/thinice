// GET /api/trade?digest= (ADR-0010, contracts/api.md) без клиентов сети: их передаёт route.ts, в тестах — поддельные.
import { z } from "zod";
import { cached, type Store } from "../../../lib/cache.ts";
import { ApiFailure } from "../../../lib/http.ts";
import { entryTiming } from "../../../lib/liquidity.ts";
import { DIGEST } from "../../../lib/resolve.ts";
import { WALLET_CACHE_TTL_SEC, WALLET_PARTIAL_CACHE_TTL_SEC } from "../../../lib/thresholds.ts";
import { readTrade } from "../../../lib/wallet.ts";
import type { MarketData, Quoter } from "../../../src/contracts/market.ts";
import type { SuiReader } from "../../../src/contracts/sui.ts";
import type { TradeReport } from "../../../src/contracts/wallet.ts";

export const schema = z.object({ digest: z.string().regex(DIGEST, "Expected a transaction digest") });

// Неполный и отчёт с пустым графиком: отказ свечей только ради detail в unchecked не попадает.
const ttlOf = (r: TradeReport) =>
  r.unchecked.length > 0 || (r.swap && !r.detail?.candles.length)
    ? WALLET_PARTIAL_CACHE_TTL_SEC
    : WALLET_CACHE_TTL_SEC;

export const tradeHandler = (deps: { sui: SuiReader; quoter: Quoter; market: MarketData }) =>
  async ({ digest }: z.output<typeof schema>, { store }: { store: Store }) =>
    // Своего срока в SPEC §9 нет — тот же разбор, что у кошелька.
    (await cached(store, "trade", digest, WALLET_CACHE_TTL_SEC, async () => {
      const report = await readTrade({ ...deps, entryTiming }, digest);
      // Ошибка в кэш не попадает: только что отправленная транзакция найдётся при повторе.
      if (!report) throw new ApiFailure("INVALID_INPUT", "Transaction not found");
      return report;
    }, ttlOf)).value;
