// GET /api/curve?type= (contracts/api.md). Отдельно от route.ts: Next не даёт ему лишних экспортов, а тесту нужны поддельные клиенты.
import { normalizeStructTag } from "@mysten/sui/utils";
import { z } from "zod";
import { cached, peek, type Store } from "../../../lib/cache.ts";
import { buildCurves, iceHoldsUsd } from "../../../lib/curve.ts";
import { ApiFailure } from "../../../lib/http.ts";
import { CURVE_CACHE_TTL_SEC } from "../../../lib/thresholds.ts";
import type { CurveResponse } from "../../../src/contracts/api.ts";
import type { ClusterReport } from "../../../src/contracts/clusters.ts";
import type { Curves } from "../../../src/contracts/curve.ts";
import type { Quoter } from "../../../src/contracts/market.ts";
import type { SuiReader } from "../../../src/contracts/sui.ts";
import { supplyOf } from "../supply.ts";

export const schema = z.object({
  type: z.string().regex(/^0x[0-9a-fA-F]{1,64}::[A-Za-z_]\w*::[A-Za-z_]\w*$/, "Expected a coin type")
    .transform((type) => normalizeStructTag(type)),
});

// Только то, что нужно кривой: readRights читает ещё права и публикацию, это секунды на холодном запросе (SPEC §9).
export const METADATA = "query($coin: String!) { coinMetadata(coinType: $coin) { decimals supply } }";

export interface Metadata { coinMetadata: { decimals: number | null; supply: string | null } | null }

export const curveHandler = ({ sui, quoter }: { sui: SuiReader; quoter: Quoter }) =>
  async ({ type }: z.output<typeof schema>, { store }: { store: Store }) => {
    const report = await peek<ClusterReport>(store, "clusters", type);
    // Все, кто может продать раньше (ADR-0027): каждая группа и крупнейший держатель, если он вне групп.
    const clusters = report?.clusters ?? [];
    const holder = report?.largestHolder;
    const outside = holder && !clusters.some((c) => c.wallets.includes(holder.address)) ? BigInt(holder.tokens) : 0n;
    const amounts = [outside, ...clusters.map((c) => BigInt(c.tokens))];
    const sellers = String(amounts.reduce((sum, tokens) => sum + tokens, 0n));
    // Их сумма — часть входа: кластеры нашлись после первого запроса — кривую считаем заново (ADR-0015, A-15).
    let incomplete = false; // источник отказал по дороге
    const { value } = await cached<CurveResponse>(store, "curve", `${type}:${sellers}`, CURVE_CACHE_TTL_SEC, async () => {
      const { coinMetadata: token } = await sui.query<Metadata>(METADATA, { coin: type });
      const decimals = token?.decimals ?? null;
      if (!token || decimals === null) throw new ApiFailure("TOKEN_NOT_FOUND", "No such coin on Sui");
      // X_max — максимум из суммы продавцов и 1% выпуска (ADR-0027, A-44).
      const supply = await supplyOf(sui, store, type, token.supply).catch(() => {
        incomplete = true;
        return null;
      });
      const xMax = (tokens: number) => Math.max(tokens, Number(supply ?? 0) / 100) / 10 ** decimals;
      const upTo = (tokens: number) => buildCurves(quoter, { type, decimals }, tokens);
      let curves = await upTo(xMax(Number(sellers)));
      if (!curves) throw new ApiFailure("NO_MARKET", "No market for this coin");
      // Столько сразу пул не купит: точка без маршрута выпала, и крупнейший продавец остался за сеткой. Тогда X_max — он один.
      const largest = xMax(Math.max(...amounts.map(Number)));
      const top = (c: Curves) => c.sell.at(-1)!.tokens;
      if (largest < xMax(Number(sellers)) && top(curves) < largest + curves.buy.at(-1)!.tokens) {
        // Первая кривая уже посчитана: отказ источника на второй весь ответ не роняет.
        const narrower = await upTo(largest).catch((error: { code?: string }) => {
          if (error.code !== "UPSTREAM_UNAVAILABLE") throw error;
          incomplete = true;
          return null;
        });
        if (narrower && top(narrower) > top(curves)) curves = narrower;
      }
      return { ...curves, iceHoldsUsd: iceHoldsUsd(curves) };
    // Кривая без выпуска или без второго захода из-за отказа источника неполная: следующий запрос считает заново.
    }, () => (incomplete ? 0 : CURVE_CACHE_TTL_SEC));
    return value;
  };
