# ADR-0004: Read through GraphQL, send through gRPC

Accepted, 2026-12-22.

## Context

Public Sui nodes answer `Method not found. JSON-RPC on public fullnodes has been deprecated`. Examples and SDK code
built on `SuiClient` or `SuiJsonRpcClient` don't work.

## Decision

- Reads, history and simulation use Sui GraphQL, through `lib/sui.ts`.
- Transactions are sent with gRPC, `SuiGrpcClient`.
- JSON-RPC is not used in the app, `tools/` or the tests. The `no-jsonrpc` rule of `npm run arch` checks it.

## Consequences

- Public nodes allow about 100 requests per 30 s, so queries are grouped with aliases and cached.
- An example from the internet that uses `SuiClient` has to be rewritten for GraphQL.
