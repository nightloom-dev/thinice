# THINICE: technical specification

Version 1.0, 22 December 2026. How THINICE is built.

The deadline is 31 December 2026 with no time zone given, so we submit on **30 December**.

Priorities: **P0** – no demo without it. **P1** – done if P0 is ready. **P2** – after the hackathon.

**[verified]** means that the call was made on mainnet on 22 December 2026 and gave the stated result. **[not verified]** is an assumption that has to be confirmed before anything relies on it.

---

## 1. Decisions the project rests on

### 1.1. The whole stress test is computed from two curves

- `B(usd)` – how many tokens a purchase for `usd` gives.
- `S(q)` – how much USDC a sale of `q` tokens gives from the current state of the market.

Each curve is 12 router quotes on a logarithmic grid. The slider, "ice holds up to", the break-even and the exit queue are derived from them. No separate request is needed for each movement of the slider.

**[verified]** 12 quotes of `S` with 6 parallel requests: 2.0 s.

**[verified]** The queue formula was compared with a simulation of three swaps in one transaction on the Cetus LOFI/SUI pool. 1.5M LOFI is sold ahead:

| Entry | On-chain simulation | From the curve | Difference |
|---|---|---|---|
| 500 SUI | 170.722 SUI | 170.706 SUI | 0.010% |
| 2,000 SUI | 669.082 SUI | 668.838 SUI | 0.036% |

### 1.2. The exit queue is proved by a simulation on the real coins of the cluster

`simulateTransaction` with `checksEnabled: false` does not check the owner of the input objects. So one transaction can buy for the user, sell the real coins of someone else's wallet and then sell the user's position. Nothing is sent to the network and no signature is needed.

**[verified]** It works through GraphQL, 0.3–0.7 s per simulation. The SUI for the purchase comes from `GasCoin`: 2,000 SUI went through for a sender without a balance. With `checksEnabled: true` the same transaction is rejected.

The curve gives speed, the simulation gives proof. In the interface it is the "Check against live network state" button with the checkpoint number.

### 1.3. JSON-RPC is not used

**[verified]** Public nodes answer `Method not found. JSON-RPC on public fullnodes has been deprecated`. No example or SDK built on `SuiClient` / `SuiJsonRpcClient` will work. Reads and simulations go through GraphQL, transactions are sent through gRPC (`SuiGrpcClient`).

### 1.4. Code computes the numbers, AI only understands and explains

The verdict, the colour and all amounts are computed deterministically. When AI is unavailable the product works in full, only the text of the explanation changes (section 8).

### 1.5. "Could not check" never becomes green

Every check has four statuses: `ok`, `warn`, `danger`, `unknown`. `unknown` is shown explicitly, with the reason.

---

## 2. Corrections to the original concept

Five statements turned out to be inaccurate when checked. The interface and the video use the right column.

| Original statement | How it really is |
|---|---|
| "On an **immediate** exit you get $3,548 in hand (−29%)" | A truly immediate exit loses only the fees: 500 SUI → 497.53 SUI (−0.5%) **[verified]**. Your own purchase raised the price, and the sale goes down the same ladder. The large loss appears when **the price has returned to the level before the purchase**. The caption of the main figure: "If price returns to where it was before you bought" |
| "Share of the top 10 holders" and the search for the largest holder of any token | There is no public index of holders. `$LOFI` has about 400,000 `Coin` objects, a full scan would take more than an hour. The solution is in section 5.4 |
| Splitting an order saves money | Only if the price recovers between the steps. Splitting without a pause saves nothing. We show the saving with this condition |
| "Guarantee at the network level" | What is guaranteed is the minimum output, the fee ceiling and the deadline. It is not guaranteed that the token will not fall after the trade |
| Compatibility with FrostFi | The package is not published yet. The founder says the launch is "in the next week". We say "ready to connect" until we have checked it on a live pool |

---

## 3. Architecture

One Next.js app and one Move package. There is no separate backend, no queues and no indexer of our own.

```
Browser ── Next.js (UI + /api/*) ─┬─ Sui GraphQL        reads, history, simulation
   │                              ├─ Cetus Aggregator   quotes, building the swap
   │                              ├─ GeckoTerminal      pools, candles
   │                              ├─ Claude API         reading text, explanation
   │                              └─ Redis              cache, limits, cards
   └── wallet ── Sui gRPC         signing and sending (swap + thinice::guard)
```

| Layer | Choice | Comment |
|---|---|---|
| App | Next.js 16, React 19, TypeScript | hosted on Vercel, `maxDuration` 60 s for clusters and the wallet |
| Sui | `@mysten/sui` 3.2.0 | |
| Wallet | `@mysten/dapp-kit-react` 3.0.6 | the old `@mysten/dapp-kit` requires `@mysten/sui` 2.x, do not install it |
| Router | `@cetusprotocol/aggregator-sdk` 1.8.3 | pins `@mysten/sui` 3.1.2, see below |
| AI | `@anthropic-ai/sdk`, `zod` | |
| Storage | Redis (Upstash) | the only store; there is no database |
| Cards | `next/og` | already part of Next.js |
| Graph | SVG + `d3-force` | up to 100 nodes |

**Version conflict.** The aggregator needs `@mysten/sui` 3.1.2, dapp-kit requires `^3.2.0`. Two copies of the package in the build give incompatible `Transaction` classes. We set `"overrides": {"@mysten/sui": "3.2.0"}` and check on the first day that a swap can be built and signed **[not verified]**.

Repository structure:

```
app/                 pages: /, /t/[coinType], /w/[address], /v/[id]
app/api/             routes from section 9
lib/sui.ts           GraphQL client: retries, batched requests
lib/curve.ts         the B and S curves, all formulas of section 6
lib/rights.ts        token rights
lib/clusters.ts      clusters
lib/liquidity.ts     pools and LP
lib/wallet.ts        portfolio and trade breakdown
lib/verdict.ts       colour rules
lib/thresholds.ts    all thresholds in one place
lib/ai.ts            two Claude calls and the templates without AI
move/thinice/        the guard package
scripts/scan.ts      search for demo tokens
scripts/check.ts     comparison with the network (section 13)
```

Environment variables: `ANTHROPIC_API_KEY`, `REDIS_URL`, `REDIS_TOKEN`, `SUI_GRAPHQL_URL`, `SUI_GRPC_URL`, `BLOCKVISION_API_KEY` (optional), `NEXT_PUBLIC_GUARD_PACKAGE_ID`. All keys except the last one live only on the server.

---

## 4. Smart input (P0)

The type of the input is first determined by regular expressions, AI is called only for free text.

| Input | Sign | Action |
|---|---|---|
| Coin type | `0x…::module::NAME` | token screen |
| Address | `0x` + 64 hex | request `object(address)`: a package – look for a coin in it, no object – it is a wallet |
| Trade digest | base58, 43–44 characters | trade breakdown (P1) |
| Ticker, possibly with an amount | `$LOFI 500`, `lofi 2k` | search by ticker |
| Link to X | `x.com/…/status/…` | ask to paste the text: the post cannot be read without the paid API |
| Everything else | | AI parsing (section 8.1) |

**A ticker is not unique.** Anyone can fake a name and a symbol. If several coins match a ticker, we show up to 5 options with the liquidity, the age and the start of the address. The first one is chosen automatically only if its liquidity is at least 10 times that of the second. The coin address is always visible on the screen.

The default amount is $1,000. The interface is in English: the jury and the audience are from Crypto Twitter.

---

## 5. Module 1: token X-ray

### 5.1. Rights (P0)

Source: `coinMetadata(coinType)` with the fields `supply`, `supplyState`, `regulatedState`, `allowGlobalPause`, `denyCap`, and the owner of the `0x2::coin::TreasuryCap<T>` object through `objects(filter: {type})`.

| Check | ok | warn | danger | unknown |
|---|---|---|---|---|
| Minting | `supplyState` = `FIXED` or `BURN_ONLY`, or the `TreasuryCap` has the owner `Immutable` | the `TreasuryCap` belongs to an object or is shared: a contract controls the supply | the `TreasuryCap` is held by a regular address | the `TreasuryCap` was not found and `supplyState` is empty: it may be wrapped |
| Freezing | `UNREGULATED` | a regulated coin from the allow list (USDC and similar) | `REGULATED` outside the allow list; `allowGlobalPause` is noted separately | the field is empty |
| Contract upgrade | the `UpgradeCap` is destroyed or `Immutable` | the `UpgradeCap` is held by an address and the supply is not fixed | – | not found |

We look for the `UpgradeCap` in the `objectChanges` of the transaction that published the package, then check its current owner.

**Reference against false alarms, `$LOFI` [verified]:** `supplyState: FIXED`, `UNREGULATED`, the `TreasuryCap` is frozen, the `UpgradeCap` stays with the creator. The result must be green: an upgrade of the package cannot unfreeze the `TreasuryCap` or change the supply. We write this as an explanation, not as a warning.

### 5.2. Sellability (P0)

A simulation of "buy and sell at once" in one transaction. Success – `ok`, rejection by the network – `danger` with the error text, no route – `danger` "no market to sell into", API failure – `unknown`.

### 5.3. Clusters (P0)

Input: coin type. Output: groups of addresses with their current share of supply.

1. **First venue.** The oldest pool of the token by `pool_created_at`. If the token started on a launchpad, its early history is in the launchpad's curve object. Launchpad support is P1, until then such tokens get `unknown`.
2. **Early buyers.** The first 200 transactions of the pool (`transactions(filter: {affectedObject})`, 4 pages of 50). We take the senders with a positive change of the token balance, at most 100.
3. **Enrichment.** In batches of 10 addresses per request through GraphQL aliases: the current balance and the first 3 transactions. The source of money is the sender of the first incoming SUI.
4. **Heirs.** If a buyer sent tokens on directly, the recipient joins the same group. Up to two hops.
5. **Links.** Strong: a shared source of money, a direct transfer of the token. Weak: a purchase in the same checkpoint and a similar size (±10%). One strong link or two weak ones make a group. Merging through union-find.
6. **Hub filter.** A source does not count as a link if it is in the list of known exchanges and bridges or if there are more than 50 different recipients among its last 200 transactions. Without the filter all customers of one exchange would end up in one cluster.
7. **Result.** Groups of 3 addresses or more: the number of addresses, the share of supply now, the value from the `S` curve, the net change over 24 hours.

The creator and the addresses they gave tokens to are a separate group, "creator".

**[verified]** on `$LOFI`: the first 300 transactions and 146 buyers in 3.2 s. Among 60 enriched addresses there were 6 shared sources with groups of 7 to 13 addresses. These 60 addresses now hold 0.002% of supply, so the early groups have already left. This is an honest green result and it suits the end of the demo.

**[verified]** on two tokens launched on 21 December (LOOM and AOP): 62 and 59 early buyers, all with different sources and a zero balance. One hop along the source of money does not reveal such cases, so step 4 is required.

Wording in the interface: "linked wallets" and "shared funding source". We do not write "scam" or "insider" as a fact: a link through money does not prove intent.

### 5.4. Large holders

- **P0:** the largest holder among those we already know: early buyers, their heirs, the creator. Caption: "largest among analysed wallets".
- **P0:** for demo tokens, a full background scan of `objects(filter: {type: "0x2::coin::Coin<T>"})` through `scripts/scan.ts`, with the result in Redis. 2,000 objects are read in 19 s **[verified]**.
- **P1:** BlockVision `GET /v2/sui/coin/holders`. Available on the Pro plan for $199 a month, 30 trial calls on the others.

The volume is estimated in advance from the density: object IDs are distributed evenly, so `total ≈ read / (last ID / 2^256)`.

Balances include address balances too: the `totalBalance` field already covers both forms.

### 5.5. Liquidity

- **P0. Working depth.** How many dollars can be sold before the price falls by 2% and by 10%, from the `S` curve. Next to it, the TVL reported by GeckoTerminal. This is the "working depth against inflated TVL".
- **P0. Pools.** Table: DEX, pair, fee, TVL, 24h volume. `warn` if the pool fee is 1% or more.
- **P1. LP concentration.** For Cetus: the `position_manager.positions` table, a selection of positions around the current tick, owners through `multiGetObjects`. **[verified]** The LOFI/SUI pool has 144 positions, 66 of them active, their sum is exactly the liquidity of the pool, 2.7 s. For 69.8% of the liquidity the owner cannot be determined directly: the position is wrapped in another object and may be burned or locked. Until the type of the wrapper is recognised the status is `unknown`, not `danger`.
- **P1. Volume quality.** From the last 500 trades: the share of volume from addresses whose buys and sells match within 5%, and the net flow of the 10 largest sellers.

### 5.6. Entry timing (P0)

Hourly candles of the main pool from GeckoTerminal. We show where the price is in the 24h and 7d range and the change over 4h. `warn` if the price is in the top 3% of the 24h range and it grew by 25% or more over 4h.

---

## 6. Module 2: stress test

### 6.1. Building the curves

- `S`: 12 points from the equivalent of $50 to `B(20000) + X_max`, where `X_max` is the maximum of the largest cluster and 1% of supply.
- `B`: 12 points from $50 to $20,000.
- At most 6 requests at a time. The cache is 30 seconds, shared by all users of the token.
- Between the points, linear interpolation of the average price `S(q)/q` over `log q`. The average price does not rise as `q` grows; if a point breaks this, it is requested again.
- `CETUS_TIDE` is excluded from the curves: judging by the API response, these are signed quotes of a market maker and not a pool, so a simulation cannot reproduce them **[not verified]**.
- While the slider is moving we compute by interpolation. 300 ms after it stops we request exact quotes for the selected amount: the difference `S(X+Q) − S(X)` amplifies the interpolation error.

### 6.2. Formulas

`A` – the entry amount in dollars, `Q = B(A)` – the tokens bought, `X` – how much is sold before the user, `f` – the route fee for one side.

| Figure | Formula |
|---|---|
| Best case: the price held | `A · (1 − f)²` |
| **Main figure: the price returned** | `S(Q)` |
| Break-even | `A / S(Q) − 1` (approximation) |
| Ice holds up to N | the maximum `A` for which `S(B(A)) ≥ 0.97 · A`, binary search |
| **Exit queue, main figure** | `S(X + Q) − S(X)` |
| Queue, best case (`X ≥ Q`) | `S(X) − S(X − Q)` |

If even $50 loses more than 3%, we show "Ice doesn't hold" with the reason: usually it is the pool fee.

Reference for `$LOFI` on 22 December, a route through all DEXes with the router's default settings, that is, together with `CETUS_TIDE` **[verified]**. The figures may shift a little after it is excluded:

| Entry | In hand if the price returned | Loss |
|---|---|---|
| $100 | $98.43 | −1.6% |
| $500 | $484.70 | −3.1% |
| $1,000 | $954.64 | −4.5% |
| $2,000 | $1,853.72 | −7.3% |
| $5,000 | $4,257.12 | −14.9% |
| $10,000 | $7,465.69 | −25.3% |
| $20,000 | $11,765.05 | −41.2% |

The queue for an entry of $2,000: if 0.2% of supply is sold earlier, $1,394 is left (−30%), if 0.5% – $883 (−56%).

The ice for `$LOFI` holds up to about $500. In the `$LOFI` demo we show the rights, not the depth.

### 6.3. Switches

Source of `X`: a cluster that was found (the largest by default), the largest known holder, 0.2% / 0.5% / 1% of supply.

### 6.4. Check by simulation (P0)

A transaction of three steps: a purchase with SUI from `GasCoin`, a sale of the real coins of the cluster, a sale of everything bought. Each step is `flash_swap` → `repay_flash_swap`, and the amount of the last one comes from the result of the first. The outcome is read from `outputs.returnValues`.

- The version of the DEX package comes from `packageVersions(last: 1)`: the pool rejects old versions.
- We sell no more than the selected coins hold, otherwise `Insufficient coin balance`.
- P0: Cetus pools. P1: Turbos, Bluefin, Momentum.
- The simulation runs on one pool, so we show the curve for the same pool next to it. It is not compared with the "all DEXes" number.

---

## 7. Module 3: fix and protected swap

### 7.1. Plan (P0)

- Recommended amount: "ice holds up to N".
- Splitting if `A > N`: `ceil(A / N)` steps, at most 5. The saving `k · S(B(A/k)) − S(B(A))` with the caption "if price recovers between steps".

### 7.2. Building the swap (P0)

1. `findRouters` (V3) without `CETUS_TIDE`. V4 does not fit: it returns a finished transaction, and the guard cannot be inserted into it.
2. `routerSwap` returns the coin inside the same transaction.
3. Order: `guard::open` → `guard::check_fee` for each pool of the route → swap → `guard::close` → transfer to the user.
4. A simulation with `checksEnabled: true` from the user's address. If it did not pass, we do not ask for a signature and show the reason.
5. A quote older than 15 seconds – we build again.

Defaults: slippage 1%, pool fee ceiling 1%, deadline 60 seconds. THINICE takes no fee of its own.

### 7.3. The `thinice::guard` package (P0)

```move
module thinice::guard;

/// No abilities: the transaction cannot finish until the ticket is closed.
public struct Ticket<phantom Out> {
    min_out: u64,
    max_fee_ppm: u64,
    fee_checks_left: u64,
    deadline_ms: u64,
}

public struct GuardPassed has copy, drop {
    sender: address, out_type: TypeName, amount_out: u64, min_out: u64,
}

public fun open<Out>(min_out: u64, max_fee_ppm: u64, pools: u64, deadline_ms: u64): Ticket<Out>;
public fun check_fee<Out>(t: &mut Ticket<Out>, fee_ppm: u64);
public fun close<Out>(t: Ticket<Out>, out: Coin<Out>, clock: &Clock, ctx: &TxContext): Coin<Out>;
```

| Error | When |
|---|---|
| `EZeroMinOut` | `open` with `min_out = 0` |
| `EFeeTooHigh` | `check_fee`: the fee is above the ceiling |
| `EFeeNotChecked` | `close`: not all pools were checked |
| `ETooLittleOut` | `close`: less than `min_out` was received |
| `EExpired` | `close`: the deadline has passed |

The transaction itself reads the fee: it calls a public function of the DEX and passes the result to `check_fee`. So the package **does not depend on any DEX**, and a new DEX is connected without upgrading it.

| DEX | Fee function **[verified to be public]** |
|---|---|
| Cetus | `pool::fee_rate` → `u64` |
| Bluefin | `pool::get_fee_rate` → `u64` |
| Momentum | `pool::swap_fee_rate` → `u64` |
| Turbos | `pool::get_pool_fee` → `u32`, cast to `u64` |
| Full Sail (the base of FrostFi) | `pool::fee_rate` → `u64` |

For Cetus `2500` = 0.25%, that is, parts per million. For the other DEXes the units have to be verified before they are enabled. For Full Sail and FrostFi, check whether `fee_rate` includes the dynamic part **[not verified]**. Pools without such a function are excluded from the protected route.

**Limit of the protection.** The guard protects from market changes between the signature and the execution. It does not protect from a fake website: whoever builds the transaction sets the parameters. We say this in the README.

We publish to mainnet and then make the package immutable (`package::make_immutable`): the product itself warns about upgrade rights. Before that, a full run on testnet.

### 7.4. Demonstration of a cancellation (P0)

A script sends the cancelled trade in advance, with `min_out` above the quote and a fixed gas budget. This may not work through a wallet: it simulates the transaction itself and can block the sending. The video shows the digest of the cancellation and the digest of a successful trade in the explorer. A cancellation costs only gas.

---

## 8. AI

Model `claude-opus-5-6`, `effort: "low"`, structured output by a schema (`client.beta.messages.parse`), server-side `fallbacks: "default"` with the header `server-side-fallback-2026-07-01`. The model requires data to be stored for 30 days on Anthropic's side, we mention this in the privacy policy.

The price is $4 / $20 per million input and output tokens. `claude-haiku-5-5` costs $0.10 / $0.50. The model is set by one constant, the team decides whether to switch.

### 8.1. Parsing text (P0)

```ts
{ kind: "token" | "wallet" | "post" | "unclear",
  ticker: string | null, coinType: string | null, amountUsd: number | null,
  claims: { quote: string,
            type: "price_target" | "safety" | "liquidity" | "holders" | "other" }[] }
```

Every `quote` must occur in the input text word for word, otherwise it is dropped. The input is cut to 4,000 characters, and we tell the user about it.

### 8.2. Explanation (P0)

The input is a list of facts with identifiers. The model writes a text with placeholders instead of numbers:

> Your size is too big for this pool. If price returns to where it was, you keep {{exit_usd}}.

The server puts in the values. If the answer has a digit outside a placeholder or an unknown placeholder, it is dropped and a template is used. This way the rule "AI does not invent numbers" is enforced by code and not only by the prompt.

For posts, every claim gets the status `supported`, `contradicted` or `not checkable`. A price forecast is always `not checkable`.

### 8.3. Failures and security

- A `stop_reason` other than `end_turn` (`refusal`, `schema_enforcement_failed`, `max_tokens`), a timeout of 8 s or an API error – we use the template.
- The text of a post and the name and symbol of a token are untrusted: they are passed as data in a separate block. The model has no tools and does not affect the verdict or the transaction.

---

## 9. API

| Method | Purpose | Cache | p95 target |
|---|---|---|---|
| `POST /api/resolve` | input → type and target | 5 min | 1 s, with AI 5 s |
| `GET /api/token?type=` | rights, pools, entry timing | 60 s | 2 s |
| `GET /api/curve?type=` | the `B` and `S` curves, the amount N | 30 s | 4 s |
| `GET /api/clusters?type=` | clusters | 10 min | 12 s |
| `POST /api/stress` | exact figures for the amount and `X` | – | 2 s |
| `POST /api/simulate` | on-chain proof | – | 3 s |
| `POST /api/swap` | transaction with the guard | – | 3 s |
| `GET /api/wallet?address=` | portfolio and breakdown | 5 min | 15 s |
| `POST /api/verdict` | save a card, return its `id` | 90 days | 1 s |
| `POST /api/v1/check` | everything at once for agents | as above | 15 s |

The token screen requests `token`, `curve` and `clusters` in parallel and shows the blocks as they become ready. The main figure must appear within 5 seconds.

Response of `POST /api/v1/check`, input `{ coinType, amountUsd }`:

```ts
type Status = "ok" | "warn" | "danger" | "unknown";

interface CheckResult {
  verdict: "solid" | "cracking" | "broken";
  coinType: string; symbol: string; amountUsd: number;
  exit: { bestUsd: number; expectedUsd: number; breakevenPct: number };
  iceHoldsUsd: number;
  queue: { source: "cluster" | "holder" | "preset";
           supplyPct: number; leftUsd: number } | null;
  checks: { id: string; status: Status; title: string;
            detail: string; source: string }[];
  checkpoint: number;
  generatedAt: string;
}
```

Errors: `{ error: { code, message } }` with the codes `INVALID_INPUT`, `TOKEN_NOT_FOUND`, `NO_MARKET`, `RATE_LIMITED`, `UPSTREAM_UNAVAILABLE`.

An MCP server on top of `/api/v1/check` is P1.

---

## 10. Verdict rules

The strictest level that applies wins. The thresholds are initial, all of them are in `lib/thresholds.ts`.

| Level | Condition |
|---|---|
| **broken**, red | any rights check in `danger`; it cannot be sold; a loss of `S(Q)` of 15% or more; a loss in the queue behind a cluster that was found of 50% or more |
| **cracking**, amber | a loss of `S(Q)` of 3–15%; a loss behind the cluster of 15–50%; clusters hold 5% of supply or more; entry at the peak (5.6); rights or sellability in `unknown` |
| **solid**, green | everything else |

The 0.2 / 0.5 / 1% switches do not affect the colour: they are a hypothesis, not a threat that was found. Next to the verdict there is always one main reason in dollars. There is no overall score.

---

## 11. Module 4: wallet

### 11.1. "On paper" and "in hand" (P0)

- `address.balances`, up to 30 positions worth more than $1.
- On paper: balance × price. In hand: `S(balance)` with one quote per coin.
- No route – "no exit market", $0 in hand. Coins without a price are a separate list and are not part of the total.
- If selling a position moves the price by more than 50%, we show "This wallet is the market" instead of a red warning.

The "in hand" total assumes that every coin is sold separately. LP positions, staking and lending are not counted, we say this under the total.

### 11.2. Trade breakdown (P0)

History: `transactions(filter: {sentAddress})` for 90 days, at most 300 transactions. A swap is exactly one coin out and one coin in, SUI changes below 0.05 count as gas. **[verified]** 78 transactions, 17 of them look like swaps, 0.9 s.

The pool price before and after the trade comes from `objectChanges` (`inputState` and `outputState`, the `current_sqrt_price` field). **[verified]** It works for trades of November 2024 too. If `p0` and `p1` are the prices before and after, the average execution price within one liquidity range is `√(p0·p1)`. The price is the square of `current_sqrt_price`; if the token is second in the pool (`coin_b`), it has to be inverted.

| Diagnosis | Condition | Cost of the mistake |
|---|---|---|
| Thin ice | the purchase moved the price by 5% or more | `A · (1 − √(p0/p1))` |
| FOMO | top 3% of the 24h range and growth of 25% or more over 4h | `A · max(0, 1 − P(+24h)/P(entry))` |
| Tilt | a purchase within 30 minutes after closing with a loss of 10% or more and $50 or more, with a size not smaller than the previous one | the realised loss of this trade |
| Overpaid pool | the fee is higher than in the cheapest pool of the pair that has 20% of the liquidity or more | `A · fee difference`, marked as an estimate |

Profit and loss are computed from the average entry price. If a trade has several diagnoses, the total takes the most expensive one, not the sum.

In P0 the price before and after is read for Cetus CLMM pools. For the others thin ice is marked "not measured".

### 11.3. Card (P0)

- The page `/v/[id]` and a 1200×675 picture through `next/og`: token, amount, verdict, 3 figures, date, checkpoint number.
- The buttons "Post on X" (`https://x.com/intent/post`) and "Save image".
- A card is a snapshot. It has a date and a "Check again" link.
- The server takes the numbers from its own calculation. Card data from the client is not accepted, otherwise a fake verdict could be issued.

### 11.4. Checking someone else's trade by digest (P1)

The same diagnoses for one transaction.

---

## 12. Interface

The token screen from top to bottom:

1. The input field.
2. The verdict in one phrase and the main reason.
3. Three figures: "Ice holds up to", "You keep if price returns", "You keep if linked wallets exit first".
4. A slider from $100 to $20,000, logarithmic. The ice cracks as the loss grows.
5. The buttons "Fix this trade" and "Share".
6. Below: the cluster graph, rights, pools, entry timing, the explanation.

Requirements:

- Everything except sending a swap is available without a wallet.
- Colour is always backed up by a word and an icon. The slider works from the keyboard. Contrast is 4.5:1 or more. With `prefers-reduced-motion` the animation is off.
- Width from 375 px: links from X are opened on a phone.
- Every block has its own states: loading, `unknown`, source error. A failure of one source does not break the screen.
- Our own graphics. The Lofi logo and character are not used. In the footer: "Not an official Lofi product. Not financial advice."

---

## 13. Non-functional requirements and checks

**Limits.** Public Mysten nodes allow about 100 requests per 30 seconds. Hence batched requests, a cache and one shared calculation if several people opened the same token at the same time. The limits of the Cetus API and GeckoTerminal are not confirmed: on `429` we retry with a pause up to 2 times, then serve the cache with a time mark. Before submission, decide whether a paid RPC is needed.

**Security.** All inputs are validated with `zod`. The limit per IP is 30 checks and 10 AI requests per minute. Token names and icons are shown as text and through an image proxy. There are no private keys on the server.

**Automated checks:**

| What | Criterion |
|---|---|
| `lib/curve.ts` | on a constant-product pool the formulas match the analytics within 0.1% |
| `scripts/check.ts` | the curve and the simulation on a live pool differ by less than 0.5% |
| `lib/verdict.ts` | `unknown` in the rights never gives `solid`; the bounds 3% and 15% |
| `lib/clusters.ts` | an exchange hub does not join addresses; a transfer does |
| `lib/ai.ts` | an answer with a digit outside a placeholder is dropped |
| Move | success and each of the 5 errors |

**P0 acceptance:**

- [ ] `$LOFI`: all rights are green, the `UpgradeCap` is mentioned as safe
- [ ] A coin with its `TreasuryCap` at a regular address gets a red verdict
- [ ] The main figure appears within 5 seconds, clusters within 12 seconds
- [ ] The slider moves without network requests
- [ ] The queue is confirmed by a simulation, the checkpoint number is visible
- [ ] Pasting a post gives the ticker, the amount and the status of every claim
- [ ] With AI off all numbers and the verdict are the same
- [ ] Wallet: two totals and at least one diagnosis on a real address
- [ ] There is a successful swap through the guard on mainnet and a cancelled one
- [ ] Everything except the swap works on a phone without a wallet

---

## 14. Order of work

| Date | Result | Check before the next step |
|---|---|---|
| 22–23 December | skeleton, GraphQL client, curves, formulas; building a swap with `overrides` | the `$LOFI` reference matches, package versions do not conflict |
| 24 December | rights, clusters, `scripts/scan.ts` | **a demo token is found** (section 15) |
| 25 December | token screen, slider, simulation; guard on testnet | the token scenario from end to end |
| 26 December | guard on mainnet, swap, cancellation | two digests |
| 27 December | wallet, diagnoses | a demo wallet is found |
| 28 December | AI, cards, `/api/v1/check` | P0 acceptance passed |
| 29 December | README, video, logo; no new features | a 3–5 minute video on YouTube |
| 30 December | submission | the confirmation email has arrived |

If we run out of time, we cut in this order: the "overpaid pool" diagnosis, order splitting, the graph (the list of clusters stays), the "tilt" diagnosis. The curves, the exit queue, the rights, the guard and the card are not cut.

The submission checklist is in [ACCEPTANCE.md](ACCEPTANCE.md).

---

## 15. Risks and open questions

| Risk | What we do |
|---|---|
| **No demo token with a live cluster.** The early groups of `$LOFI` have left, no links are visible for two fresh tokens | On 24 December `scripts/scan.ts` goes through 100 pools by volume and sorts them by the share of clusters and the loss behind them. If none is found, the "largest holder" scenario becomes the main one. We do not adjust the numbers |
| The Cetus API is unavailable or limits us | a cache, a snapshot of the demo token, a fallback calculation through `calculate_swap_result` on the main pool |
| The market moves before the video is recorded | the figures go into the script on the day of filming |
| FrostFi does not launch before 30 December | the video shows the fee check on Cetus and says that we are ready to connect |
| A false accusation of a token or a wallet | neutral wording, a visible source; in the video the wallet has no owner name or is shown with the owner's consent |

For the team to decide:

1. **AI model:** Opus 5.6 (default) or Haiku 5.5, which is 40 times cheaper.
2. **Paid services:** BlockVision Pro and a separate RPC. P0 is planned without them.
3. **A wallet to publish the guard** and SUI for gas and test swaps.
4. **Name and domain.**

---

## 16. After the hackathon (P2)

Monitoring of clusters and LP with notifications, a Pro subscription, a widget for DEXes, a paid API, our own index of holders, LP and lending in the portfolio.

---

## Sources

- [Migration from JSON-RPC](https://docs.sui.io/develop/accessing-data/json-rpc-migration) and [GraphQL RPC](https://docs.sui.io/develop/accessing-data/graphql/query-with-graphql)
- Cetus Aggregator: [getting started](https://cetus-1.gitbook.io/cetus-developer-docs/developer/cetus-aggregator/getting-started), [V3 methods](https://cetus-1.gitbook.io/cetus-developer-docs/developer/cetus-aggregator/features-available), [V4](https://cetus-1.gitbook.io/cetus-developer-docs/developer/cetus-aggregator/features-available/swap-params-v4)
- BlockVision: [holders](https://docs.blockvision.org/reference/sui/retrieve-coin-holders), [plans](https://docs.blockvision.org/reference/rate-limits-and-compute-units)
- [Claude: models and prices](https://platform.claude.com/docs/en/models/overview)
- FrostFi: [the founder's posts](https://xitter.cf/eyezenhour), [the Full Sail story](https://www.teapawt.net/FullSailFi)
- [Yeti Scout](https://yeti-scout.vercel.app/)
