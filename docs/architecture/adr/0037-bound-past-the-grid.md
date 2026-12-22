# ADR-0037: Past the curve there is an upper bound, not "Not checked"

Accepted, 2026-12-26.

## Context

The router refuses sales larger than the pools can take. For DEEP it quotes up to 31M coins, and the creator holds 5.42B.
A retry gives the same answer. The queue past the grid was `null`, so the screen said "Not checked" about exactly the most
dangerous sellers.

## Options

1. Extrapolate the curve: a plausible number that nothing proves.
2. A constant-product model on the TVL: wrong for CLMMs and order books, with an error of unknown sign.
3. An upper bound from what was measured: "under $33 back". Coarser, but true.

## Decision

Option 3. It rests on two facts: each next coin sells for no more than the one before (`S` is concave), and pools can't pay
more than they hold. `(q₁, s₁)` is the last point of `S`, `(q₀, s₀)` the one before it.

- `soldAtMostUsd(q) = min(s₁·q/q₁, s₁ + TVL)`: a whole sale past the grid.
- `exitAtMostUsd(Q, X) = min(s₁ − S(q₁ − Q), Q·S(X)/X)`: your exit after `X`. The last `Q` coins of the grid sold for more
  than yours will, and your average price is not above that of the coins sold before you. Here `S(q₁ − Q)` is taken on
  the chord between grid points and not from `sell()`. The interpolation runs above the chord, so the subtracted value
  would be too large and the bound lower than what the pool pays.
- `priceDropAtLeastPct(q)`: the price falls at least to the smaller of the last chord's slope, `(s₁ − s₀)/(q₁ − q₀)`, and
  the average price of the sale. A slope modelled at the last point can be lower than the real one, the chord's can't.
- The exit after `X` is not larger than the exit after a smaller sale. If that amount is on the same screen, it limits
  the bound.
- If not all wallets were checked, the same amounts are bounds too, because there can only be more sellers.

How it is shown:

- An amount is "under $X", rounded up. A loss is "−98% or worse", a break-even "at least 60×".
- A bound proves only bad news. It never gives "Safe" or a tick. In `decide()` it counts only if it crosses a limit by
  itself, and the reason then says "at least".
- A bound above your own exit says nothing: "Not checked" stays.
- API fields for the amount stay `null`.

## Consequences

- Tests compare the bound with the points and chords of a full curve, not with `sell()`. The first version compared with
  `sell()` and missed a bound that was too low on a deep grid.
- A pool that neither the router nor GeckoTerminal knows is not counted, as in the curve itself.
