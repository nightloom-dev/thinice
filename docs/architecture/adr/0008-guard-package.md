# ADR-0008: thinice::guard doesn't depend on any DEX

Accepted, 2026-12-22. Published on mainnet and made immutable on 2026-12-26.

## Context

The market and a pool's fee can change between the signature and the execution. The whole trade has to be cancelled then.

## Options

1. Aggregator V4: it returns a finished transaction, and the guard can't be inserted.
2. A guard that depends on every DEX: a new DEX needs an upgrade of the package.
3. Aggregator V3 (`findRouters`) and a guard that takes the fee as a number.

## Decision

Option 3.

- `Ticket` has no abilities, so the transaction can't finish until `close` consumes it.
- The order is `open`, `check_fee` for each pool, the swap (`routerSwap`), `close`, transfer to the user. `pools` in `open`
  is the number of pools on the route. With fewer checks `close` aborts.
- The transaction itself reads the fee with the DEX's public function and passes it to `check_fee` in parts per million.
  Pools without such a function, or with units that are not verified, are excluded. Only Cetus is verified.
- `deadline_ms` is absolute time in milliseconds from the shared clock `0x6`.
- The limits are inclusive: exactly `min_out`, exactly `max_fee_ppm` and exactly `deadline_ms` pass.
- Defaults: 1% slippage, 1% fee cap, 60 s. There is no fee of our own.

## Consequences

- The guard doesn't protect against a fake website, because whoever builds the transaction sets the limits.
- After `make_immutable` a bug can't be fixed, only a new package can be published.
