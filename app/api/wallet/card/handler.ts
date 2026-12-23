// GET /api/wallet/card?address=&hide=1 (ADR-0033) без клиентов сети: их передаёт route.tsx, в тестах — поддельные.
import { z } from "zod";
import { cardPicture, walletDrawing } from "../../../../components/snapshot/image.tsx";
import type { Store } from "../../../../lib/cache.ts";
import { ApiFailure } from "../../../../lib/http.ts";
import { schema as walletSchema, walletHandler } from "../handler.ts";

// Не «1» — ошибка, а не картинка с адресом, который просили спрятать.
export const schema = walletSchema.extend({ hide: z.literal("1").optional() });

export const walletCardHandler = (deps: Parameters<typeof walletHandler>[0]) => {
  const report = walletHandler(deps);
  return async ({ address, hide }: z.output<typeof schema>, context: { store: Store }) => {
    const wallet = await report({ address }, context);
    if (!wallet.positions.length) throw new ApiFailure("NO_MARKET", "No coins with a price to sell in this wallet");
    // Отчёт меняется, а адрес может быть спрятан: общим кэшам не отдаём.
    return cardPicture(walletDrawing(wallet, hide === "1"), { "cache-control": "private, no-store" });
  };
};
