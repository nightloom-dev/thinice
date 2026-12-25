// GET /api/token?type= (contracts/api.md) без клиентов сети: их передаёт route.ts, в тестах — поддельные.
import type { AggregatorClient } from "@cetusprotocol/aggregator-sdk";
import type { z } from "zod";
import { cached, orPrevious, peek, sourceWatch, within, type Store } from "../../../lib/cache.ts";
import { ApiFailure } from "../../../lib/http.ts";
import { lpConcentration, readLiquidity, volumeQuality } from "../../../lib/liquidity.ts";
import { readRights } from "../../../lib/rights.ts";
import { checkSellable } from "../../../lib/simulate.ts";
import { LP_VOLUME_BUDGET_MS, STALE_TTL_SEC, TOKEN_CACHE_TTL_SEC } from "../../../lib/thresholds.ts";
import type { TokenResponse } from "../../../src/contracts/api.ts";
import type { Check } from "../../../src/contracts/common.ts";
import type { LiquidityReport } from "../../../src/contracts/liquidity.ts";
import type { MarketData, Quoter, TradeFeed } from "../../../src/contracts/market.ts";
import type { RightsReport } from "../../../src/contracts/rights.ts";
import type { SuiReader } from "../../../src/contracts/sui.ts";
import type { schema } from "../curve/handler.ts"; // вход тот же: `type` монеты
import { seenSupply, type TokenEntry } from "../supply.ts";

export interface Deps { sui: SuiReader; quoter: Quoter; aggregator: AggregatorClient; market: MarketData & TradeFeed }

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

/**
 * Проверки главного пула (ADR-0010). Не успели за бюджет или источник отказал — unknown и отметка в `failed`.
 * `poolsFailed` — пулы не прочитались: это не то же, что пулов нет.
 */
async function poolChecks(
  sui: SuiReader, feed: TradeFeed, coinType: string, { pools, mainPool }: LiquidityReport, poolsFailed: () => boolean,
) {
  const main = pools.find((pool) => pool.address === mainPool);
  const lpUnknown = (detail: string): Check =>
    ({ id: "lp", title: "Liquidity concentration", status: "unknown", detail, source: "Sui GraphQL" });
  if (!main) {
    const failed = poolsFailed();
    const volume = volumeQuality([]);
    if (!failed) return { lp: lpUnknown("No pools found"), volume, failed: { lp: false, volume: false } };
    const detail = "Could not read the pools: GeckoTerminal is unavailable";
    return { lp: lpUnknown(detail), volume: { ...volume, detail }, failed: { lp: true, volume: true } };
  }
  const lpSource = sourceWatch();
  const tradeSource = sourceWatch();
  const [lp, trades] = await Promise.all([
    within(lpConcentration(lpSource.watch(sui), main), LP_VOLUME_BUDGET_MS),
    within(feed.trades(main.address, coinType).catch(tradeSource.fail).catch(() => []), LP_VOLUME_BUDGET_MS),
  ]);
  return {
    lp: lp === "late" ? lpUnknown("Sui GraphQL did not answer in time") : lp,
    volume: volumeQuality(trades === "late" ? [] : trades),
    failed: { lp: lp === "late" || lpSource.failed(), volume: trades === "late" || tradeSource.failed() },
  };
}

/**
 * Отказ источника — прежняя проверка того же пула (SPEC §13), не старше срока просроченного ответа от её чтения.
 * `at` есть только у прочитанной: честный unknown (доли в обёртках) — тоже результат, а отказ — нет.
 * Своей отметки времени у Check нет — пишем её в detail.
 */
function keptCheck(fresh: Check, old: Check | undefined, readAt: string | undefined, failed: boolean) {
  if (!failed) return { check: fresh, at: new Date().toISOString() };
  if (!old || !readAt || Date.now() - Date.parse(readAt) >= STALE_TTL_SEC * 1000) return { check: fresh, at: undefined };
  const mark = "; as of ";
  return { check: old.detail.includes(mark) ? old : { ...old, detail: `${old.detail}${mark}${readAt.slice(0, 16).replace("T", " ")} UTC` }, at: readAt };
}

/**
 * Пулы, уже прочитанные экраном токена: повторный запрос в GeckoTerminal быстро отвечает 429 (SPEC §13).
 * Пустой список — отказ readLiquidity, такой ответ не годится.
 */
export async function seenPools(store: Store, coinType: string) {
  const pools = (await peek<TokenResponse>(store, "token", coinType))?.liquidity.pools;
  return pools?.length ? pools : null;
}

export const tokenHandler = ({ sui, quoter, aggregator, market }: Deps) =>
  async ({ type }: z.output<typeof schema>, { store }: { store: Store }) => {
    const { value } = await cached<TokenEntry>(store, "token", type, TOKEN_CACHE_TTL_SEC, async () => {
      // Какой источник отказал: по отчёту это не отличить от честного unknown (cap обёрнут, истории цены мало).
      const rightsSource = sourceWatch();
      const marketSource = sourceWatch();
      const watchedMarket: MarketData = {
        ...market,
        pools: (coinType) => market.pools(coinType).catch(marketSource.fail),
        candles: (pool, options) => market.candles(pool, options).catch(marketSource.fail),
      };
      // checkSellable и readLiquidity свой отказ сами превращают в unknown, readRights — не весь.
      const pools = readLiquidity(watchedMarket, type);
      const [rights, sellable, liquidity, checks] = await Promise.all([
        readRights(rightsSource.watch(sui), type).then(
          (report) => {
            if (!report) throw new ApiFailure("TOKEN_NOT_FOUND", "No such coin on Sui");
            return report;
          },
          (error: unknown) => {
            console.error(error);
            rightsSource.mark();
            return unknownRights(type);
          },
        ),
        checkSellable(sui, quoter, type, aggregator),
        pools,
        pools.then((report) => poolChecks(sui, market, type, report, marketSource.failed)),
      ]);
      const old = await peek<TokenEntry>(store, "token", type);
      const kept = orPrevious(rights, old?.rights, rightsSource.failed(), (part) => part.checks);
      // Отказ поиска выпуска (ADR-0022) проверки не меняет: прежний выпуск переносим отдельно.
      // Прежний выпуск — не дольше срока просроченного ответа, считая от его чтения, а не от пересчёта прав.
      const previous = seenSupply(old);
      const carried = kept !== rights || (kept.token.supply === null && rightsSource.failed());
      const supply = carried ? previous?.supply ?? rights.token.supply : kept.token.supply;
      const keptLiquidity =
        orPrevious(liquidity, old?.liquidity, marketSource.failed(), (part) => [part.feeCheck, part.entry.check]);
      // lp и volume — о главном пуле: прежние годятся, только если он тот же.
      const mainPool = liquidity.mainPool ?? keptLiquidity.mainPool;
      const samePool = old && mainPool && old.liquidity.mainPool === mainPool ? old : undefined;
      const lp = keptCheck(checks.lp, samePool?.lp, samePool?.lpAt, checks.failed.lp);
      const volume = keptCheck(checks.volume, samePool?.volume, samePool?.volumeAt, checks.failed.volume);
      return {
        rights: { ...kept, token: { ...kept.token, supply } },
        sellable,
        liquidity: keptLiquidity,
        lp: lp.check,
        volume: volume.check,
        lpAt: lp.at,
        volumeAt: volume.at,
        supplyAt: carried ? previous?.at : undefined,
      };
    });
    // Копия: тот же объект отдаётся всем, кто ждал этот расчёт.
    const response = { ...value };
    delete response.supplyAt;
    delete response.lpAt;
    delete response.volumeAt;
    return response;
  };
