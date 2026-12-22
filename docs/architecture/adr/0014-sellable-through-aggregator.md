# ADR-0014: Whether a coin can be sold is tested on the aggregator's route

Accepted, 2026-12-22.

## Context

The test buys a coin and sells it in one simulated transaction. The first version used the coin's Cetus pool with SUI:

- for AUSD and HOPCAT the best such pool is almost empty, 1 SUI doesn't fit, and the check said `danger`. Both coins sell
  through other DEXes;
- a coin without a Cetus/SUI pool was always `unknown`.

With the aggregator's route the test passes for LOFI, FUD, TURBOS, BLUE, USDY, FDUSD and AUSD.

## Options

1. Keep the Cetus pool and treat its refusal as `unknown`. Coins from other DEXes stay without an answer.
2. The aggregator's route, the same way a person would sell.

## Decision

Option 2. Buy for 1 SUI from `GasCoin` and sell all of it, both with `aggregator.routerSwap`. Slippage is `0.99`: the test
is about whether a sale is allowed, not about the price.

- No route is `danger`, "no market".
- A refusal by the network is `danger` with its error, but only if a second test with new quotes is refused too. A stale
  pool price can fail one test.
- A transaction that couldn't be built, or a source that didn't answer, is `unknown`.

The aggregator client is a required argument. An optional one, if forgotten, would silently turn the check into
`unknown`.
