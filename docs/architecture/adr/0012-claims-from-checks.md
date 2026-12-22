# ADR-0012: Checks decide the status of a claim

Accepted, 2026-12-22, amended 2026-12-24.

## Context

Each claim in a post is `supported`, `contradicted` or `not checkable`. The model could decide this, but it explains and
doesn't judge (ADR-0007).

## Decision

Code derives the status from the checks. `safety` uses `mint`, `freeze`, `upgrade` and `sellable`, `holders` uses
`clusters`, `liquidity` uses `sellable`. Any `danger` or `warn` gives `contradicted`, all `ok` gives `supported`, any
`unknown` gives `not checkable`. `price_target` and `other` are always `not checkable`.

One exception: `ok` for `upgrade` means "not dangerous", not "can't be upgraded". A claim that names upgrades ("immutable",
"not upgradeable") is `contradicted` while the `UpgradeCap` exists. `lib/ai` learns this from the text of the check, which
then lacks "cannot be upgraded". A test in `tests/rights` ties the two texts together.

## Consequences

The wording of the `upgrade` check is part of its behaviour and can't be changed freely.
