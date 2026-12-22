# ADR-0006: The stress test uses two curves, a simulation proves it

Accepted, 2026-12-22.

## Context

The slider has to react at once, and people have to believe the number for "linked wallets sell before you".

## Options

1. A quote for every move of the slider: slow, and it hits the rate limits.
2. Curves only: fast, but a calculation and not a fact.
3. Curves for speed, a simulation for proof.

## Decision

Option 3.

- `B(usd)` is how many tokens a purchase gives, `S(q)` how many dollars a sale of `q` tokens gives. Each has 12 router
  quotes on a logarithmic grid, at most 6 at a time, cached for 30 s.
- With a purchase of `A` dollars, `Q = B(A)`. You sell first: `S(Q)`. Others sell `X` first, and you bought before them:
  `S(X + Q) − S(X)`. Break-even: `A / S(Q) − 1`, an approximation.
- `CETUS_TIDE` is excluded from quotes. It looks like signed prices of a market maker, which is not confirmed.
- The proof is `simulateTransaction` with `checksEnabled: false`. The network then doesn't check who owns the input
  objects, so the real coins of the group are sold. Nothing is sent and nothing is signed. The SUI for the purchase
  comes from `GasCoin`: a sender with no balance passed with 2,000 SUI.
- The simulation runs in one pool, next to the curve of the same pool (ADR-0017). It is not compared with the number
  for all DEXes.

### Interpolation

- Between grid points the average price `S(q)/q` is interpolated over `log q`, not `S` itself. Where that line rises
  above the right end of the segment (a drained pool), `q/S(q)` is interpolated linearly over `q` instead. Otherwise the
  queue shows a false $0.
- The average price can't rise with `q`. A point that breaks this is quoted again.
- Below the first point its average price is used, so an entry under $50 loses the same share as $50.
- `S(X + Q) − S(X)` is a difference of two large numbers and amplifies the error. For the selected amount the screen
  uses exact quotes.

### Price on the chart

- The price between two grid points is the slope of the chord, placed at the middle of the segment, and linear between
  the middles.
- At the last point it is `p² / p_left`, where `p` is the slope of the last chord and `p_left` the price at its left end.
  Within one liquidity range the average price is `√(p0·p1)`, and this follows from it.
- A flat tail of `S`, more tokens for the same money, means price 0.

### The grid and the value of a group

The grid has to cover everyone who can sell first: the sum of all groups and of the largest holder outside them, but at
least 1% of supply. `/api/curve` takes them from the cached cluster report. The screen may load the curve before the
clusters, and then asks for it once more if they don't fit. For some coins the pools can't take the whole sum at once.
The grid then ends at the largest single seller.

The dollar value of a group is `S(tokens)`, calculated in the browser. The GeckoTerminal price times the amount would
overstate it: a large group can't sell at that price, which is the point of the product. `/api/clusters` can't fill it
in, because the curve depends on the clusters.

## Consequences

- Cetus LOFI/SUI pool with 1.5M LOFI sold ahead: 500 SUI gives 170.722 back, 2,000 SUI gives 669.082. The curve differs
  from the simulation by 0.010% and 0.036%. `npm run check` allows 0.5%.
- The formulas are pure functions, the same code on the server and in the browser.
- The simulation supports Cetus, Turbos, Bluefin and Momentum.
