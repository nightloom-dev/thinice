# ADR-0020: The first pool and early buyers come from chain data

Accepted, 2026-12-22.

## Context

Clusters are searched among the early buyers of the oldest pool. In a live scan 17 of the first 19 top coins were
`unknown`, among them DEEP, CETUS, WAL and HAEDAL.

1. GeckoTerminal has no date for 16 of the 20 most traded Sui pools, and by ADR-0013 one pool without a date is enough
   to make the first pool unknown. The chain has the date: the first transaction that affected the pool object. For the
   same 20 pools this took two queries and 1.4 s, and every pool had a date.
2. The window was the first 200 transactions. Before trading opens, bots send purchases that the network rejects. In
   DEEP only 2 of the first 200 succeeded, and the 200th success is transaction 1,299. In hBTC it is 1,651, in TRUTH 404.

## Options

1. Dates from the chain only for pools without one: fewer queries, but GeckoTerminal can be a day late, which changes the
   order of a new coin's pools.
2. Dates from the chain for all pools, GeckoTerminal as a fallback.
3. Dates in `market.pools`: every route would pay for them, including those that don't need the first pool.

## Decision

Option 2, only for `/api/clusters` and `npm run scan`.

The 200 early transactions are those in which the coin changed owner. A transaction the node returned truncated counts
too. At most 20 pages are read (`EARLY_PAGES_MAX`), up to 10 s. If the limit is reached first there are fewer buyers, but
still the earliest ones, and the text of the check gives their number. If there are none, the check is `unknown`: WAL has
more than 5,300 rejected transactions in a row.

## Consequences

- GeckoTerminal returns up to 20 pools per coin. An older pool outside that list is not seen.
- Launchpads: MovePump is supported, and buyers are read from its curve object. TurbosPump opens a pool with the usual
  `deploy_pool` and is recognised by the coin in its configuration, with the result `unknown`. WavePump had 7,575 pools
  and no completed one on 2026-12-22, so it isn't recognised.
