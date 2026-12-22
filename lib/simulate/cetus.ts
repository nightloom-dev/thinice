// Пулы Cetus CLMM (SPEC §6.4).
import { balanceDex } from "./balance.ts";
import { sqrtPriceLimit } from "./dex.ts";

export const cetus = balanceDex({
  name: "Cetus",
  package: "0x1eabed72c53feb3805120a081dc15963c204dc8d091542592abaf7a35689b2fb",
  config: "0xdaa46292632c3c4d8f31f23ea0f9b36a28ff3677e9684980e4438403a67a3d8f",
  limit: sqrtPriceLimit,
  flashSwap: (tx, shared, rest) => [...shared, ...rest, tx.object.clock()],
  quote: (tx, pool, a2b, byInput, amount) => tx.moveCall({
    target: `${pool.package}::pool::calculate_swap_result`,
    typeArguments: [pool.a, pool.b],
    arguments: [tx.object(pool.id), tx.pure.bool(a2b), tx.pure.bool(byInput), amount],
  }),
  getters: {
    out: "calculated_swap_result_amount_out",
    in: "calculated_swap_result_amount_in",
    fees: ["calculated_swap_result_fee_amount"],
  },
  costHasFee: false,
});
