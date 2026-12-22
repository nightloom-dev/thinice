# ADR-0011: The MCP server uses the official SDK

Accepted, 2026-12-22.

## Context

`/api/mcp` serves the check to agents. The MCP specification of 2026-07-28 has no sessions and carries the version in
every request, while older clients still start with `initialize`. Both have to work.

## Options

1. Our own JSON-RPC in the route: no dependency, but two protocols and version negotiation to write and test.
2. `@modelcontextprotocol/sdk` 1.x: brings express, hono, ajv and 14 more packages.
3. `@modelcontextprotocol/server` 2.6.0: needs `zod` 4, which is already here, `core` and `@opentelemetry/api`. It serves
   both versions of the protocol without state.

## Decision

Option 3, with one tool, `check_token`. It calls the same function as `/api/v1/check` and shares its rate limit. Only a
tool call spends the limit, not `initialize` or the tool list. The tool only reads: it doesn't sign or build transactions.
