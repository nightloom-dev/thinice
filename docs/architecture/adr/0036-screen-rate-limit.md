# ADR-0036: The limit of 30 checks counts screens, not requests

Accepted, 2026-12-25.

## Context

The limit is 30 checks and 10 model requests per minute and IP. Every HTTP request spent one check, while a token screen
makes 4 to 6 requests and a post screen 5 to 7. A visitor reached the limit after 5 to 7 screens, and people behind one
address share it.

## Options

1. A third counter for the requests within a screen.
2. A limit of 200 for everything: `/api/v1/check` would get 200 too.
3. One request per screen: the screen could no longer show its parts as they arrive.

## Decision

Option 1.

- `check`, 30 per minute: `token`, `wallet`, `wallet/card`, `trade`, `verdict`, `v1/check` and the MCP tool. A token screen
  requests `token` exactly once. It may request `curve` twice.
- `screen`, 200 per minute: `curve`, `clusters`, `resolve`, `explain`, `stress`, `simulate`, `swap`.
- `ai`, 10 per minute, counts the calls of the model inside `resolve` and `explain`.

## Consequences

The requests of a screen can be made without `token`, up to 200 per minute from one address. The cache and the limit of
6 parallel quotes protect the sources.
