// Пулы Bluefin Spot CLMM (SPEC §6.4).
import { balanceDex } from "./balance.ts";

/** Bluefin не принимает сами крайние значения протокола (abort 1009): на единицу внутрь. */
const limit = (a2b: boolean) => (a2b ? 4295048017n : 79226673515401279992447579054n);

export const bluefin = balanceDex({
  name: "Bluefin",
  package: "0x3492c874c1e3b3e2984e8c41b589e642d4d0a5d6459e5a9cfc2d52fd7c89c267",
  config: "0x03db251ba509a8d5d8777b6338836082335d93eecbdd09a11e190a1cff51c352",
  limit,
  flashSwap: (tx, shared, rest) => [tx.object.clock(), ...shared, ...rest],
  quote: (tx, pool, a2b, byInput, amount) => tx.moveCall({
    target: `${pool.package}::pool::calculate_swap_results`,
    typeArguments: [pool.a, pool.b],
    arguments: [tx.object(pool.id), tx.pure.bool(a2b), tx.pure.bool(byInput), amount, tx.pure.u128(limit(a2b))],
  }),
  getters: {
    out: "get_swap_result_amount_calculated",
    in: "get_swap_result_amount_calculated",
    fees: ["get_swap_result_fee_amount", "get_swap_result_protocol_fee"],
  },
  costHasFee: true,
});
