# ADR-0024: Full holder scan of one coin, run by hand

Accepted, 2026-12-22.

## Context

The largest holder found among early buyers is not always the largest holder of the coin. A full answer needs every
`Coin<T>` object. `$LOFI` has 365,537 of them on 94,927 addresses, 22,850 with a balance. That is 45 to 55 minutes at the
node's limit of 100 requests per 30 s, too long for a route.

## Decision

- `npm run scan -- --holders <coinType>` adds up the balances by address, reads `totalBalance` again for the 20 largest,
  and writes the top 10 to `holders:<coinType>` in Redis for 60 days.
- `/api/clusters` uses it for `largestHolder` and sets `scannedAt`. Without it the largest holder is the largest among
  analysed wallets, and the text says so.
- Progress is kept in `.cache/`, and a repeated run continues.

The `objects` cursor is tied to the checkpoint of the first page. The node accepts it for 60 minutes and then answers
"outside consistent range". The scan then puts a fresh checkpoint into the cursor and continues from the same object. The
balances therefore come from different checkpoints, which is why the largest are read again at the end.

Object ids are uniform, so the total can be estimated early: `read / (last id / 2^256)`.

## Consequences

- The largest holder can be an exchange. We can't tell and don't claim anything.
- `totalBalance` already includes address balances. Don't add them again.
