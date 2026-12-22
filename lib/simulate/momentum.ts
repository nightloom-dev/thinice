// Пулы Momentum CLMM (SPEC §6.4).
import { balanceDex } from "./balance.ts";

const VERSION = "0x2375a0b1ec12010aaea3b2545acfa2ad34cfbba03ce4b59f4c39e1e25eed1b2a";

/** Шаг идёт без ограничения по цене: предел протокола CLMM, не включая сам край. */
const limit = (a2b: boolean) => (a2b ? 4295048017n : 79226673515401279992447579054n);

export const momentum = balanceDex({
  name: "Momentum",
  package: "0x70285592c97965e811e0c6f98dccc3a9c2b4ad854b3594faab9597ada267b860",
  module: "trade",
  limit,
  flashSwap: (tx, shared, rest) => [...shared, ...rest, tx.object.clock(), tx.object(VERSION)],
  repay: (tx, shared, balances, receipt) => [...shared, receipt, ...balances, tx.object(VERSION)],
  quote: (tx, pool, a2b, byInput, amount) => tx.moveCall({
    target: `${pool.package}::trade::compute_swap_result`,
    typeArguments: [pool.a, pool.b],
    arguments: [tx.object(pool.id), tx.pure.bool(a2b), tx.pure.bool(byInput), tx.pure.u128(limit(a2b)), amount],
  }),
  // amount_calculated — выход при точном входе и цена с комиссией при точном выходе.
  getters: {
    out: "get_state_amount_calculated",
    in: "get_state_amount_calculated",
    fees: ["get_state_fee_amount", "get_state_protocol_fee"],
  },
  costHasFee: true,
  nonZero: true,
});
