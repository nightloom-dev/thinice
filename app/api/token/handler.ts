// GET /api/token?type= (contracts/api.md) без клиентов сети: их передаёт route.ts, в тестах — поддельные.
import type { AggregatorClient } from "@cetusprotocol/aggregator-sdk";
import type { z } from "zod";
import { cached, type Store } from "../../../lib/cache.ts";
import { ApiFailure } from "../../../lib/http.ts";
import { readLiquidity } from "../../../lib/liquidity.ts";
import { readRights } from "../../../lib/rights.ts";
import { checkSellable } from "../../../lib/simulate.ts";
import { TOKEN_CACHE_TTL_SEC } from "../../../lib/thresholds.ts";
import type { TokenResponse } from "../../../src/contracts/api.ts";
import type { Check } from "../../../src/contracts/common.ts";
import type { MarketData, Quoter } from "../../../src/contracts/market.ts";
import type { RightsReport } from "../../../src/contracts/rights.ts";
import type { SuiReader } from "../../../src/contracts/sui.ts";
import type { schema } from "../curve/handler.ts"; // вход тот же: `type` монеты

interface Deps { sui: SuiReader; quoter: Quoter; aggregator: AggregatorClient; market: MarketData }

/** Права не прочитались: все три unknown, о монете известен только тип (decimals 0 — заглушка). */
function unknownRights(coinType: string): RightsReport {
  const source = "Sui GraphQL";
  const check = (id: Check["id"], title: string): Check =>
    ({ id, title, status: "unknown", detail: `Could not read the rights: ${source} is unavailable`, source });
  return {
    token: { coinType, name: "", symbol: "", decimals: 0, iconUrl: null, supply: null },
    checks: [check("mint", "Minting"), check("freeze", "Freezing"), check("upgrade", "Upgrades")],
    creator: null,
    notes: [],
    stamp: { source, at: new Date().toISOString() },
  };
}

export const tokenHandler = ({ sui, quoter, aggregator, market }: Deps) =>
  async ({ type }: z.output<typeof schema>, { store }: { store: Store }) =>
    (await cached<TokenResponse>(store, "token", type, TOKEN_CACHE_TTL_SEC, async () => {
      // checkSellable и readLiquidity свой отказ сами превращают в unknown, readRights — не весь.
      const [rights, sellable, liquidity] = await Promise.all([
        readRights(sui, type).then(
          (report) => {
            if (!report) throw new ApiFailure("TOKEN_NOT_FOUND", "No such coin on Sui");
            return report;
          },
          (error: unknown) => {
            console.error(error);
            return unknownRights(type);
          },
        ),
        checkSellable(sui, quoter, type, aggregator),
        readLiquidity(market, type),
      ]);
      return { rights, sellable, liquidity };
    })).value;
