// GET /api/token?type= (contracts/api.md) без клиентов сети: их передаёт route.ts, в тестах — поддельные.
import type { AggregatorClient } from "@cetusprotocol/aggregator-sdk";
import type { z } from "zod";
import { cached, peek, type Store } from "../../../lib/cache.ts";
import { ApiFailure } from "../../../lib/http.ts";
import { readLiquidity } from "../../../lib/liquidity.ts";
import { readRights } from "../../../lib/rights.ts";
import { checkSellable } from "../../../lib/simulate.ts";
import { STALE_TTL_SEC, TOKEN_CACHE_TTL_SEC } from "../../../lib/thresholds.ts";
import type { TokenResponse } from "../../../src/contracts/api.ts";
import type { Check, Stamp } from "../../../src/contracts/common.ts";
import type { MarketData, Quoter } from "../../../src/contracts/market.ts";
import type { RightsReport } from "../../../src/contracts/rights.ts";
import type { SuiReader } from "../../../src/contracts/sui.ts";
import type { schema } from "../curve/handler.ts"; // вход тот же: `type` монеты

interface Deps { sui: SuiReader; quoter: Quoter; aggregator: AggregatorClient; market: MarketData }

/** Права не прочитались: все три unknown, о монете известен только тип (ADR-0018). */
function unknownRights(coinType: string): RightsReport {
  const source = "Sui GraphQL";
  const check = (id: Check["id"], title: string): Check =>
    ({ id, title, status: "unknown", detail: `Could not read the rights: ${source} is unavailable`, source });
  return {
    token: { coinType, name: "", symbol: "", decimals: null, iconUrl: null, supply: null },
    checks: [check("mint", "Minting"), check("freeze", "Freezing"), check("upgrade", "Upgrades")],
    creator: null,
    notes: [],
    stamp: { source, at: new Date().toISOString() },
  };
}

// Строгость проверки: unknown ниже ok — любой свежий ответ важнее неизвестного.
const STRICTNESS: Record<Check["status"], number> = { unknown: 0, ok: 1, warn: 2, danger: 3 };

/**
 * Части сами превращают отказ источника в unknown, и cached() его не видит. Тогда берём прошлую часть из кэша
 * с её stamp (SPEC §13) — если в ней меньше unknown, она не старше срока просроченного ответа и ни одна свежая
 * проверка не строже прошлой.
 */
function orPrevious<T extends { stamp: Stamp }>(fresh: T, old: T | undefined, failed: boolean, checks: (part: T) => Check[]): T {
  if (!failed || !old || Date.now() - Date.parse(old.stamp.at) >= STALE_TTL_SEC * 1000) return fresh;
  const unknowns = (part: T) => checks(part).filter((check) => check.status === "unknown").length;
  const previous = new Map(checks(old).map((check) => [check.id, STRICTNESS[check.status]]));
  const stricter = checks(fresh).some((check) => STRICTNESS[check.status] > (previous.get(check.id) ?? 0));
  return !stricter && unknowns(old) < unknowns(fresh) ? old : fresh;
}

export const tokenHandler = ({ sui, quoter, aggregator, market }: Deps) =>
  async ({ type }: z.output<typeof schema>, { store }: { store: Store }) =>
    (await cached<TokenResponse>(store, "token", type, TOKEN_CACHE_TTL_SEC, async () => {
      // Какой источник отказал: по отчёту это не отличить от честного unknown (cap обёрнут, истории цены мало).
      let rightsFailed = false;
      let marketFailed = false;
      const watchedSui: SuiReader = {
        query: <T>(document: string, variables?: Record<string, unknown>) =>
          sui.query<T>(document, variables).catch((error: unknown) => {
            rightsFailed = true;
            throw error;
          }),
        batch: (items, fragment, size) => sui.batch(items, fragment, size),
        simulate: (tx, options) => sui.simulate(tx, options),
      };
      const marketFail = (error: unknown): never => {
        marketFailed = true;
        throw error;
      };
      const watchedMarket: MarketData = {
        ...market,
        pools: (coinType) => market.pools(coinType).catch(marketFail),
        candles: (pool, options) => market.candles(pool, options).catch(marketFail),
      };
      // checkSellable и readLiquidity свой отказ сами превращают в unknown, readRights — не весь.
      const [rights, sellable, liquidity] = await Promise.all([
        readRights(watchedSui, type).then(
          (report) => {
            if (!report) throw new ApiFailure("TOKEN_NOT_FOUND", "No such coin on Sui");
            return report;
          },
          (error: unknown) => {
            console.error(error);
            rightsFailed = true;
            return unknownRights(type);
          },
        ),
        checkSellable(sui, quoter, type, aggregator),
        readLiquidity(watchedMarket, type),
      ]);
      const old = await peek<TokenResponse>(store, "token", type);
      return {
        rights: orPrevious(rights, old?.rights, rightsFailed, (part) => part.checks),
        sellable,
        liquidity: orPrevious(liquidity, old?.liquidity, marketFailed, (part) => [part.feeCheck, part.entry.check]),
      };
    })).value;
