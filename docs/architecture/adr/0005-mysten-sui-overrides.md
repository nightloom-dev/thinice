# ADR-0005: One version of @mysten/sui, set with overrides

Accepted, 2026-12-22.

## Context

`@cetusprotocol/aggregator-sdk` 1.8.3 pins `@mysten/sui` 3.1.2, and `@mysten/dapp-kit-react` 3.0.6 needs `^3.2.0`. Two
copies of the package have incompatible `Transaction` classes, so the wallet would not accept a swap built by the
aggregator.

## Options

1. Two copies: the swap can't be signed.
2. The old `@mysten/dapp-kit`: it needs `@mysten/sui` 2.x.
3. `overrides` to 3.2.0.

## Decision

Option 3. The direct dependency is exactly `3.2.0` too, otherwise npm refuses to install. The aggregator SDK and dapp-kit
are pinned without `^`. `tests/arch/single-sui.test.ts` checks that there is one copy.

## Consequences

The aggregator SDK runs on a version it doesn't declare. After updating any of the three packages, build and sign a
swap by hand.
