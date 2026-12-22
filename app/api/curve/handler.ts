// GET /api/curve?type= (contracts/api.md). Отдельно от route.ts: Next не даёт ему лишних экспортов, а тесту нужны поддельные клиенты.
import { normalizeStructTag } from "@mysten/sui/utils";
import { z } from "zod";
import { cached, peek, type Store } from "../../../lib/cache.ts";
import { buildCurves, iceHoldsUsd } from "../../../lib/curve.ts";
import { ApiFailure } from "../../../lib/http.ts";
import { CURVE_CACHE_TTL_SEC } from "../../../lib/thresholds.ts";
import type { CurveResponse } from "../../../src/contracts/api.ts";
import type { ClusterReport } from "../../../src/contracts/clusters.ts";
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
    const cluster = report?.clusters[0]?.tokens ?? "0"; // по убыванию доли, первый — крупнейший
    // Кластер — часть входа: нашёлся после первого запроса — кривую считаем заново (A-15).
    let supplyLost = false;
    const { value } = await cached<CurveResponse>(store, "curve", `${type}:${cluster}`, CURVE_CACHE_TTL_SEC, async () => {
      const { coinMetadata: token } = await sui.query<Metadata>(METADATA, { coin: type });
      if (!token || token.decimals === null) throw new ApiFailure("TOKEN_NOT_FOUND", "No such coin on Sui");
      // X_max — максимум из крупнейшего кластера и 1% выпуска (SPEC §6.1).
      const supply = await supplyOf(sui, store, type, token.supply).catch(() => {
        supplyLost = true;
        return null;
      });
      const xMax = Math.max(Number(cluster), Number(supply ?? 0) / 100) / 10 ** token.decimals;
      const curves = await buildCurves(quoter, { type, decimals: token.decimals }, xMax);
      if (!curves) throw new ApiFailure("NO_MARKET", "No market for this coin");
      return { ...curves, iceHoldsUsd: iceHoldsUsd(curves) };
    // Кривая без выпуска из-за отказа источника неполная: следующий запрос считает заново.
    }, () => (supplyLost ? 0 : CURVE_CACHE_TTL_SEC));
    return value;
  };
