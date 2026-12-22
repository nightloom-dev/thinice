# ADR-0019: Wallet and trade reports say what they could not check

Accepted, 2026-12-22, extended 2026-12-24.

## Context

"FOMO" and the cost of "Too big" need GeckoTerminal candles, and without a key the source allows about 5 requests per
minute. On a wallet with 105 trades and 23 purchases the report made 27 requests, 22 of them got 429, and it took 57 s
against a target of 15 s. Purchases without candles were skipped silently, so the total cost of mistakes was too low. A
single trade said "No mistakes found" when nothing could be checked.

## Options

1. Only a "not checked" field: honest, but as slow as before.
2. The field, a time budget for candles and fewer requests.
3. A shared candle cache in Redis: helps repeated reports, not the first one.

## Decision

Option 2.

- `WalletReport.pricesMissing` counts trades for which at least one necessary check could not be made. `mistakesUsd` is
  then a lower bound, and the screen says so.
- `WalletReport.trades[].checked` is `true` only if everything that applies to the trade was checked. Without it one
  unchecked trade would remove the tick from all the others. A missing field, from an old cache, counts as `false`.
- `TradeReport.unchecked` lists the mistakes that apply to the trade but could not be checked. "No mistakes found" needs
  both this list and `diagnoses` to be empty.
- `costUsd` is `null` for tilt in a single trade. The loss is known only after later sales, and the history is read up to
  this trade. Reading further would take up to 300 more transactions.
- Candles are requested for at most 7 s (`WALLET_PRICES_BUDGET_MS`), up to 1,000 hours per request, and each window once.
  After the first 429 there are no new requests.
- The SUI rate comes from one pool for the whole report: the one with the largest min(TVL, 24 h volume). A large pool
  without trades has no candles.

## Consequences

If several mistakes apply to one trade, its cost is the most expensive one and not the sum. If no request was answered,
the route returns `UPSTREAM_UNAVAILABLE`.
