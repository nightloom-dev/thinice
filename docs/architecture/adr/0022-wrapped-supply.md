# ADR-0022: Supply of a coin with a wrapped TreasuryCap is read from the wrapper

Accepted, 2026-12-22.

## Context

`coinMetadata.supply` is `null` when the `TreasuryCap` is inside another object. That is the case for 12 of the 35 most
traded coins, among them BLUE, SCA, haSUI, vSUI, BUCK, USDSUI, WBTC and LBTC. Without supply there are no shares: clusters
are `unknown` and "1% of supply sells" can't be calculated.

## Options

1. GeckoTerminal's `total_supply`, or `fdv_usd / price`. For bridged coins this is the supply on all chains: 98 times too
   high for LBTC, almost 10,000 times for Wormhole WBTC. Too high a supply makes a group's share too small and gives a
   false `ok`.
2. A list of known wrappers with field paths: exact, but code for each protocol, and a new coin has no supply.
3. Search the chain for a field of type `0x2::balance::Supply<coin>`. A coin has only one, and the network checks the type.

## Decision

Option 3, `readSupply` in `lib/rights.ts`, used only when `coinMetadata.supply` is `null`. It takes 3 to 5 queries, about
1 s.

It starts with the objects of the publish transaction that have a field shaped like `{ value }`. If such an object has
been wrapped or destroyed since, it continues with the objects of its last transaction. For each object it asks the type
of every such field with `extract(path)` and takes `Supply<coin>`. `SUPPLY_SEARCH_OBJECTS` and `SUPPLY_SEARCH_PATHS` limit
the search.

`null` means "not found". If the source fails, it throws `UPSTREAM_UNAVAILABLE`.

## Consequences

- On 2026-12-22 all 13 unknown supplies were found. Of 23 coins with a known supply the search found 22, all equal to
  `coinMetadata.supply`. hBTC was not found.
- A supply found this way says nothing about who can mint, so the `mint` check doesn't change.
