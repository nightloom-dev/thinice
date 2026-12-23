import { z } from "zod";
import { cardPicture, walletDrawing } from "../../../../components/snapshot/image.tsx";
import type { Store } from "../../../../lib/cache.ts";
import { ApiFailure } from "../../../../lib/http.ts";
import { schema as walletSchema, walletHandler } from "../handler.ts";

// Anything else is an error, not a picture with the address the user asked to hide.
export const schema = walletSchema.extend({ hide: z.literal("1").optional() });

export const walletCardHandler = (deps: Parameters<typeof walletHandler>[0]) => {
  const report = walletHandler(deps);
  return async ({ address, hide }: z.output<typeof schema>, context: { store: Store }) => {
    const wallet = await report({ address }, context);
    if (!wallet.positions.length) throw new ApiFailure("NO_MARKET", "No coins with a price to sell in this wallet");
    // The address may be hidden later: keep the picture out of shared caches.
    return cardPicture(walletDrawing(wallet, hide === "1"), { "cache-control": "private, no-store" });
  };
};
