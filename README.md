<div align="center">
  <a href="https://thinice-nine.vercel.app">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/submission/wordmark-dark.svg" />
      <source media="(prefers-color-scheme: light)" srcset="public/wordmark.svg" />
      <img src="public/wordmark.svg" alt="THINICE" height="72" />
    </picture>
  </a>

  <h1>See what your trade is really worth before you make it</h1>

  <p>
    <strong>A pre-trade safety &amp; exit-liquidity check for Sui that prices your real outcome in dollars before you buy.</strong><br />
    Paste a ticker, coin, wallet, transaction, or X post — THINICE stress-tests your position size, replays the exit queue on live Sui state, and wraps your swap in an immutable Move guard.
  </p>

  <p>
    Website: <a href="https://thinice-nine.vercel.app"><strong>thinice-nine.vercel.app</strong></a> ·
    Demo video: <a href="https://youtu.be/fIJw384LdKM"><strong>youtu.be/fIJw384LdKM</strong></a>
  </p>

  <p>
    <a href="https://github.com/nightloom-dev/thinice/actions/workflows/verify.yml"><img src="https://img.shields.io/github/actions/workflow/status/nightloom-dev/thinice/verify.yml?branch=main&label=CI" alt="CI" /></a>
    <a href="https://suiscan.xyz/mainnet/object/0x561c6a0a33748f88a9477b3c932a11af2eb894d7a9f629b6e1406f1941bd4157"><img src="https://img.shields.io/badge/Sui-mainnet-4da2ff?logo=sui&logoColor=white" alt="Sui mainnet" /></a>
    <a href="https://suiscan.xyz/mainnet/object/0x561c6a0a33748f88a9477b3c932a11af2eb894d7a9f629b6e1406f1941bd4157"><img src="https://img.shields.io/badge/Move-immutable%20guard-2350d0" alt="Immutable Move guard" /></a>
    <a href="https://github.com/nightloom-dev/thinice/commits/main"><img src="https://img.shields.io/github/last-commit/nightloom-dev/thinice" alt="Last commit" /></a>
  </p>

  <p>
    <a href="#why-thinice">Why THINICE</a> ·
    <a href="#how-it-works">How it works</a> ·
    <a href="#on-chain-guard">On-chain guard</a> ·
    <a href="#for-trading-agents">Agents &amp; MCP</a> ·
    <a href="#architecture">Architecture</a> ·
    <a href="#getting-started">Getting started</a> ·
    <a href="#testing">Testing</a> ·
    <a href="#documentation">Documentation</a>
  </p>

  <a href="https://thinice-nine.vercel.app">
    <img src="docs/submission/preview.png" alt="THINICE — Buy now, bye $1,980. Bad-trade detector for Sui" width="100%" />
  </a>
</div>

---

## Why THINICE

Most token scanners check the contract and give a green badge. Traders still lose 30–99% on tokens with clean contracts — because their own trade size breaks a thin pool, or a cluster of linked early wallets exits ahead of them.

| What trackers show | What actually happens | What THINICE shows before you buy |
| --- | --- | --- |
| *"Pool has $217K liquidity"* (`$HIPPO`, recorded 26 Dec) | A $5,000 buy pushes the price up; if it returns to pre-buy level, only **$3,543** comes back (−$1,457, +41% to break even) | Two-curve stress test ($100–$20,000 slider) and **`iceHoldsUsd`** — the max size that stays safe ($307 on that pool; $298 risks $9) |
| *"Fixed supply, no freeze"* (`$LOFI`, recorded 25 Dec) | Contract is clean, but 390 linked early wallets hold 6.66% of supply — if they exit first, **$2,000 returns ~$20** | **Exit-queue replay on live Sui state** in a single simulated transaction, stamped with its checkpoint number |
| *"Clean post on X, 20x easy, aping $5k"* | Three contract claims are true, yet the position size fails the pool | Line-by-line claim audit (`supported`, `contradicted`, `not checkable`) paired with the dollar outcome of your trade |
| *"Swap signed at quoted price"* | Slippage, fee changes, or delay eat the fill between signature and execution | **`thinice::guard` Move hot-potato ticket** aborts the whole transaction on-chain if output, pool fee, or deadline breaks |

**No wallet and no sign-up needed to inspect anything.** A wallet is only used if you choose to send a guarded swap.

- **Code computes every number.** AI only parses pasted posts and explains the verdict — any raw digit outside a verified `{{placeholder}}` is automatically rejected and falls back to a deterministic template. Without `ANTHROPIC_API_KEY`, every figure and verdict stays identical.
- **`unknown` never turns green.** Every check is `ok`, `warn`, `danger`, or `unknown`. Unverified checks block a `solid` verdict and explain why.

---

## What you can check

| Surface | Route | What it delivers |
| --- | --- | --- |
| **Token X-ray & stress test** | `/t/[coinType]` | Mint/freeze/upgrade rights, simulated sellability, linked-wallet clusters, pool depth, LP concentration, entry timing, and volume quality. Drag the **$100–$20,000** slider with zero network calls; the chart extends real candles with your scenario step by step. |
| **Live chain proof** | `/t/[coinType]` | One click replays *your buy → the linked group selling its real `Coin` objects → your sell* in a single `simulateTransaction` (`checksEnabled: false`) via Sui GraphQL (0.3–0.7 s), returning the exact checkpoint. |
| **Linked-wallet map** | `/t/[coinType]/map` | Interactive cluster view of early buyers and transfer-linked addresses — toggle any group in or out of the exit queue. |
| **X post fact-check** | `/post` | Paste any post: extracts ticker, amount, and claims, marks each claim against on-chain checks (price forecasts are always `not checkable`), and prices the trade. |
| **Wallet & trade post-mortem** | `/w/[address]`, `/w/tx/[digest]` | Compares *on-paper* balance vs *in-hand* exit value across up to 30 positions, and diagnoses past losses to thin pools or tilt across up to 300 transactions (90 days). |
| **Guarded swap** | `/t/[coinType]` | Suggests a safer size (`iceHoldsUsd`) or split order, simulates with `checksEnabled: true`, and wraps the Cetus route in `thinice::guard`. |
| **Shareable cards & agents** | `/v/[id]`, `/agents`, `/api/mcp` | Server-computed verdict cards cached for 90 days with OpenGraph images, plus zero-auth HTTP and MCP endpoints for trading agents. |

---

## How it works

### Two curves, instant slider, sub-0.04% accuracy

Instead of hitting a router on every slider drag, THINICE builds two curves from **12 log-spaced buy quotes `B(usd)`** and **12 sell quotes `S(q)`** via the Cetus Aggregator (6 concurrent, ~2.0 s). From those two curves, the browser computes return on price reversion, break-even %, `iceHoldsUsd` (largest entry returning ≥ 97% if you sell first), and the exit queue `S(Q + B(usd)) − S(Q)` locally. 300 ms after the slider stops, `/api/stress` fetches exact quotes.

Measured against a live 3-swap mainnet simulation on Cetus `LOFI/SUI` (1.5M LOFI sold ahead):

| Entry | On-chain simulation | Two-curve model | Difference |
| --- | --- | --- | --- |
| 500 SUI | `170.722 SUI` | `170.706 SUI` | **0.010%** |
| 2,000 SUI | `669.082 SUI` | `668.838 SUI` | **0.036%** |

### Live exit-queue replay without touching a wallet

`simulateTransaction` with `checksEnabled: false` skips input-object ownership checks. In one dry-run Programmable Transaction Block over Sui GraphQL, THINICE buys your position, sells the linked cluster's actual on-chain `Coin` objects, and sells yours — proving the exit queue against live pool state with a verifiable checkpoint number. Nothing is signed or broadcast.

### GraphQL reads, gRPC sends — zero legacy JSON-RPC

Public Sui fullnodes deprecated JSON-RPC. THINICE batches aliased queries over **Sui GraphQL** (within the 5,000-byte body and 50-item page limits) for reads, history, and simulations, and broadcasts signed guarded swaps over **Sui gRPC** (`@mysten/sui` 3.2.0 + `@mysten/dapp-kit-react` 3.0.6).

---

## On-chain guard

[`move/thinice/sources/guard.move`](move/thinice/sources/guard.move) implements a hot-potato `Ticket<phantom Out>` with **no abilities** (`copy`, `drop`, and `store` omitted), so the Sui Move VM rejects any transaction that opens a ticket without closing it:

```text
guard::open(min_out, max_fee_ppm, pools, deadline_ms)  ──►  Ticket<Out>
  └─ Cetus swap + guard::check_fee(&mut ticket, pool_fee_ppm)  (on-chain fee per hop)
  └─ guard::close(ticket, out_coin, &clock, ctx)
       ├─ asserts fee_checks_left == 0       (EFeeNotChecked = 2)
       ├─ asserts amount_out >= min_out      (ETooLittleOut  = 3)
       ├─ asserts clock.timestamp_ms <= dl   (EExpired       = 4)
       └─ emits GuardPassed { sender, out_type, amount_out, min_out }
```

The Move package has **zero DEX dependencies**; guarded swaps currently route through verified Cetus pools (where on-chain fee units are confirmed).

### Mainnet proofs

Deployed on Sui mainnet and **immutable** (`UpgradeCap` destroyed — nobody, including us, can modify it):

| Artifact | Mainnet ID | Notes |
| --- | --- | --- |
| **Package** | [`0x561c6a0a33748f88a9477b3c932a11af2eb894d7a9f629b6e1406f1941bd4157`](https://suiscan.xyz/mainnet/object/0x561c6a0a33748f88a9477b3c932a11af2eb894d7a9f629b6e1406f1941bd4157) | Immutable (`UpgradeCap` destroyed) |
| **Guarded swap passed** | [`3nQaDZBjAZ9ZaKf5cVjEtohPdUb6pgMYenau8b9aV5Lz`](https://suiscan.xyz/mainnet/tx/3nQaDZBjAZ9ZaKf5cVjEtohPdUb6pgMYenau8b9aV5Lz) | $1 USDC → 202.5 LOFI (`min_out` 200.4), emits `GuardPassed` |
| **Guarded swap aborted** | [`7YqZGLL7gP8CJqgnhj8GqyF4ErGLCwowc55twcC9HdgZ`](https://suiscan.xyz/mainnet/tx/7YqZGLL7gP8CJqgnhj8GqyF4ErGLCwowc55twcC9HdgZ) | Aborted in `guard::close` code `3` (`ETooLittleOut`), only `0.000101822 SUI` gas spent |

### Security scope

- **What it protects:** market price movement, pool fee spikes, or stale execution between your signature and on-chain finality. Every swap is also pre-simulated with `checksEnabled: true` before requesting a wallet signature.
- **What it does not cover:** a compromised frontend (whoever constructs the transaction sets the guard parameters — always verify what you sign) or token price drops after the swap executes.

---

## For trading agents

The full pre-trade check is exposed over HTTP (no API key needed) and as a native **MCP tool** (`check_token`, read-only) at `/api/mcp`. Try it interactively at [`/agents`](https://thinice-nine.vercel.app/agents):

```bash
curl -X POST https://thinice-nine.vercel.app/api/v1/check \
  -H 'content-type: application/json' \
  -d '{"coinType":"0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503::LOFI::LOFI","amountUsd":1000}'
```

Key response fields:

- `verdict` — `"solid"`, `"cracking"`, or `"broken"`, computed strictly by code
- `exit` — `bestUsd`, `expectedUsd` (if price returns to pre-buy level), and `breakevenPct`
- `iceHoldsUsd` — largest amount returning ≥ 97% if you sell first; `0` means no amount is safe **or** a required check (`rights`, `sellable`, `clusters`) is still `unknown` — inspect `checks`
- `queue` — who could sell ahead of you (`source`, `supplyPct`, `leftUsd`); `null` means no linked seller was found *unless* the `clusters` check is `unknown` (check its `detail` — retry shortly only if it says `"still checking"`). `queue.leftUsd: null` means the seller is known but exit return could not be priced; never read `null` as zero risk
- `checks`, `checkpoint`, `pricesAt`, `generatedAt` — every check with its source, Sui checkpoint, and price timestamp

---

## Architecture

One **Next.js 16** app (React 19, TypeScript) and one **Move** package (`thinice::guard`). No separate backend, no job queue, and no custom indexer.

```text
Browser ── Next.js 16 (UI + /api/*) ─┬─ Sui GraphQL       reads, wallet history, live simulation
   │                                 ├─ Cetus Aggregator  24-point curves, exact quotes, swap route
   │                                 ├─ GeckoTerminal     pools, OHLCV candles, prices
   │                                 ├─ Claude API        free-text post parsing & explanations
   │                                 └─ Upstash Redis     cache, rate limits, 90-day verdict cards
   └── Wallet ── Sui gRPC            signed swap wrapped in thinice::guard (immutable on mainnet)
```

### Repository layout

```text
app/                 Pages (/, /check, /t/[coinType], /post, /w/[address], /v/[id], /agents) & 14 API routes
components/          "Print & Pen" UI components, interactive chart, cluster map, swap drawer
lib/                 Isolated domain modules (sui, market, curve, rights, clusters, liquidity, simulate, verdict, wallet, ai, swap)
src/contracts/       Shared TypeScript contracts & mainnet addresses
move/thinice/        thinice::guard Move package & Move unit tests
tools/               CLI live verifier (check.ts), 100-pool scanner (scan.ts), mainnet abort demo (abort.ts)
tests/               116 Vitest suites (unit + architecture invariants) on recorded fixtures
e2e/                 10 Playwright end-to-end specs (desktop + 375 px mobile)
docs/                Architecture, 19 ADRs, technical spec, acceptance criteria, design system
```

### Enforced engineering invariants

Checked automatically on every commit in [`.github/workflows/verify.yml`](.github/workflows/verify.yml):

- **Strict module isolation (`npm run arch`):** modules in `lib/` never import each other; only routes and `tools/` compose them via `src/contracts/`. Zero circular imports, zero legacy JSON-RPC.
- **Single source of thresholds ([`tests/arch/thresholds.test.ts`](tests/arch/thresholds.test.ts)):** every product limit lives in [`lib/thresholds.ts`](lib/thresholds.ts).
- **Zero-hallucination AI guardrail ([`tests/ai/no-digits.test.ts`](tests/ai/no-digits.test.ts)):** any digit in LLM prose outside a verified `{{tag}}` discards the generated text.
- **Strict client boundary ([`tests/arch/env.test.ts`](tests/arch/env.test.ts)):** `NEXT_PUBLIC_GUARD_PACKAGE_ID` is the only client-exposed env var; screens cannot read server secrets.
- **Single Sui SDK version ([`tests/arch/single-sui.test.ts`](tests/arch/single-sui.test.ts)):** pins one copy of `@mysten/sui@3.2.0` so Cetus Aggregator and `dapp-kit-react` share compatible `Transaction` classes.

---

## Getting started

Requires **Node.js 24** (and the Sui CLI only if running Move tests).

```bash
npm ci
cp .env.example .env   # optional — works out of the box with zero keys
npm run dev            # http://localhost:3000
```

| Variable | Purpose | Without it |
| --- | --- | --- |
| `REDIS_URL`, `REDIS_TOKEN` | Response cache, rate limits, 90-day shared cards | Falls back to in-process memory |
| `ANTHROPIC_API_KEY` | Parsing pasted X posts & writing explanations | Posts aren't parsed; explanations use deterministic templates |
| `NEXT_PUBLIC_GUARD_PACKAGE_ID` | Mainnet `thinice::guard` package ID for guarded swaps | Read-only checks work; guarded swap button disabled |
| `COINGECKO_API_KEY` | Higher GeckoTerminal rate limit (optional) | Public limit (~5 req/min) |
| `SUI_GRAPHQL_URL`, `SUI_GRPC_URL` | Sui mainnet endpoints | Defaults to public Sui mainnet nodes |

---

## Testing

All checks run in CI ([`verify.yml`](.github/workflows/verify.yml)):

| Layer | Command | Coverage |
| --- | --- | --- |
| **Unit & architecture** | `npm test` | **2,499 tests across 116 files**, offline on recorded mainnet fixtures |
| **End-to-end (Playwright)** | `npm run e2e` | **24 tests across 10 specs** covering AC-1…AC-10 on desktop and 375 px mobile |
| **Move smart contract** | `sui move test --path move/thinice --build-env testnet` | **9 Move tests** covering every abort code (`0`–`4`, overflow) & `GuardPassed` |
| **Build, lint & boundaries** | `npm run build && npm run lint && npm run arch` | Next.js production build, ESLint, `dependency-cruiser` module rules |
| **Hygiene & secrets** | `npx knip && npx jscpd --exit-code=1 src lib app components tools` | Dead code, unused deps, duplication, plus `gitleaks` in CI |
| **Live mainnet check** | `npm run check` | Verifies curve vs live simulation (`< 0.5%`), `$LOFI` benchmarks, and route latency |

---

## Documentation

- [`docs/architecture/ARCHITECTURE.md`](docs/architecture/ARCHITECTURE.md) — module boundaries, data flows, Redis layout, measured RPC/API limits
- [`docs/architecture/adr/`](docs/architecture/adr/) — 20 Architecture Decision Records
- [`docs/spec/SPEC.md`](docs/spec/SPEC.md) & [`docs/spec/ACCEPTANCE.md`](docs/spec/ACCEPTANCE.md) — technical specification and acceptance criteria (AC-1…AC-24)
- [`docs/design/DESIGN.md`](docs/design/DESIGN.md) — "Print & Pen" editorial design system
- [`docs/submission/video.md`](docs/submission/video.md) — 3-minute walkthrough script

### Known limits

- Linked-wallet analysis covers early buyers and discoverable large wallets, not every holder. *"Linked wallets"* describes on-chain transfers between addresses — never an accusation.
- Splitting an order only reduces price impact if the market recovers between steps.

---

<p align="center">
  <em>Not an official Lofi product. Not financial advice.</em>
</p>
