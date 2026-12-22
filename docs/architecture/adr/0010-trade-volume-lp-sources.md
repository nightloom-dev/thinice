# ADR-0010: Sources for past trades, volume quality and LP concentration

Accepted, 2026-12-22.

## Context

Volume quality needs recent trades of a pool. On LOFI/SUI, GraphQL returned 44 swaps in 150 pool transactions in 1.9 s,
so 500 swaps would take about 1,700 transactions and 21 s. GeckoTerminal's `/pools/{pool}/trades` returns the trades of
24 hours in one request (119 for this pool) with address, side and dollar amount.

## Options

1. Trades from GraphQL: exactly 500, but five times over the time budget of the screen.
2. Trades from GeckoTerminal: one request, but only 24 hours and fewer than 500.

## Decision

- Volume quality uses option 2. An address is a "mirror" if its purchases and sales are within 5% of each other. From
  50% of such volume the check is `warn`, and without trades it is `unknown`. The number of trades is in the text.
- LP concentration is a share of active liquidity. One known owner with 50% or more is `warn`. If the largest known owner
  together with all wrapped positions is below 50%, it is `ok`. Otherwise it is `unknown`, because the owner behind a
  wrapper is not known. For LOFI/SUI, 69.8% of the liquidity is wrapped. It is never `danger`.
- One past trade is analysed with the same code as the wallet, on the sender's history up to that trade.

## Consequences

Neither check changes the verdict. On a rate limit the volume check is `unknown` and the rest of the screen doesn't wait.
