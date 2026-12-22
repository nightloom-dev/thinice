# ADR-0017: The curve next to a simulation comes from the same pool

Accepted, 2026-12-22.

## Context

The simulated amount is shown next to a calculated one. `/api/curve` covers all DEXes, so it can't be that number. The
queue formula `S(X + Q) − S(X)` doesn't fit either: in the simulation the purchase and the sales follow each other, and
the price has no time to return. Measured on LOFI/SUI, that formula is off by 3.9% at 500 SUI and 15% at 2,000 SUI.

## Options

1. Aggregator quotes for Cetus only: it still splits a trade between Cetus pools.
2. Calculate from the pool's ticks: a copy of the CLMM math in our code.
3. Ask the pool: `pool::calculate_swap_result` in the same transaction.

## Decision

Option 3. The pool state and the checkpoint are those of the simulation, and Cetus needs no extra request.

`Q` is the amount bought and `X` the amount sold ahead. For `X ≥ Q` the result is `S(X) − S(X − Q)`. For `X < Q` it is
`S(X)` plus what the first `Q − X` tokens of the purchase cost, minus the fee of the sale.

On Turbos, `compute_swap_result` returns a structure whose fields can't be used inside the transaction. There a trial
simulation of the purchase goes first, and the main one quotes the purchase again and compares. If they differ, or the
main one is refused, the pair is repeated once.

Both amounts are converted to dollars with the rate that turned the dollar amount into SUI.

## Consequences

- LOFI/SUI, 10 to 2,000 SUI, 1 to 1.5M LOFI ahead: the difference is at most 0.037%.
- The estimate ignores that the fee on the way in doesn't move the price, so the error grows with the fee and the
  amount. In an `x·y=k` model with a 2% fee and a purchase of 20% of the SUI reserve it reaches 0.6%, above the 0.5% limit.
  Only the 0.25% fee tier was tested on chain.
