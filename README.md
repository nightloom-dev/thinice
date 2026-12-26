<img src="docs/submission/logo.png" alt="" width="96" height="96">

# THINICE

**See what your trade is really worth before you make it.**

Live: https://thinice-nine.vercel.app

THINICE is a pre-trade safety check for Sui. Paste a ticker, a coin address, a wallet, a transaction digest or the text of an
X post, and it shows in dollars what comes back from *your* position size, and what is left if a group of linked wallets
sells first.
No wallet and no sign-up needed: a wallet is only used to send a swap.

## What it does

- **Token X-ray.** Mint, freeze and upgrade rights, whether the coin can be sold, groups of linked wallets, pools
  and depth, entry timing. Every check is `ok`, `warn`, `danger` or `unknown`, and `unknown` is never shown as green.
- **Stress test.** Drag a slider from $100 to $20,000. THINICE shows what you get back if the price returns to where it
  was before you bought, the size the ice still holds, and the exit queue: your result if linked wallets sell before
  you. The chart continues the real candles with that scenario, step by step.
- **Proof by simulation.** The exit queue is replayed on live chain state in one simulated transaction: buy, let the
  cluster sell its real coins, sell yours. The result comes with its checkpoint number.
- **Protected swap.** A smaller size or a split order, then a swap wrapped in the `thinice::guard` Move package.
- **Claims in a post.** Each claim is marked `supported`, `contradicted` or `not checkable` by the checks above.
- **Wallet and trade report.** What a wallet shows and what you would get right now, and what a past mistake cost.

Numbers are computed by code. AI only reads the pasted text and explains the result: without it the figures and the
verdict stay the same.

## The guard, and what it does not cover

`thinice::guard` (`move/thinice/`) opens a ticket at the start of the transaction and closes it at the end. The whole
transaction is cancelled if

- the output is below your minimum,
- the fee of any pool on the route is above your ceiling, or
- the deadline has passed.

The fee is read on-chain from the pool inside the same transaction. The package depends on no DEX. Guarded swaps
currently go through Cetus pools.

On mainnet, and immutable (the `UpgradeCap` is destroyed, nobody can change it):

- Package: [`0x561c6a0a33748f88a9477b3c932a11af2eb894d7a9f629b6e1406f1941bd4157`](https://suiscan.xyz/mainnet/object/0x561c6a0a33748f88a9477b3c932a11af2eb894d7a9f629b6e1406f1941bd4157)
- A swap that passed: [`3nQaDZBjAZ9ZaKf5cVjEtohPdUb6pgMYenau8b9aV5Lz`](https://suiscan.xyz/mainnet/tx/3nQaDZBjAZ9ZaKf5cVjEtohPdUb6pgMYenau8b9aV5Lz)
- A swap the guard cancelled, only gas was spent: [`7YqZGLL7gP8CJqgnhj8GqyF4ErGLCwowc55twcC9HdgZ`](https://suiscan.xyz/mainnet/tx/7YqZGLL7gP8CJqgnhj8GqyF4ErGLCwowc55twcC9HdgZ)

**It protects you from the market changing between your signature and execution.** It does not protect you from a fake
website: whoever builds the transaction sets its limits, so check what you sign. It does not promise that a token will
not fall afterwards.

## Run it

Node.js 24.

```bash
npm ci
cp .env.example .env   # fill in what you have
npm run dev            # http://localhost:3000
```

| Variable | Needed for |
| --- | --- |
| `REDIS_URL`, `REDIS_TOKEN` | response cache, rate limits, shared cards; without them all of this lives in process memory |
| `ANTHROPIC_API_KEY` | reading pasted posts and writing explanations; without it posts are not read and explanations use a template |
| `NEXT_PUBLIC_GUARD_PACKAGE_ID` | sending a guarded swap |
| `COINGECKO_API_KEY` | optional: a higher market data limit |
| `SUI_GRAPHQL_URL`, `SUI_GRPC_URL` | public Sui mainnet nodes by default |

```bash
npm test               # unit tests, no network
npm run check          # live check of the curves against reference values and a simulation
sui move test --path move/thinice --build-env testnet
```

## For trading agents

The same check over HTTP, no key needed. The page `/agents` lets you try it, and `/api/mcp` serves it as the MCP tool
`check_token`:

```bash
curl -X POST https://thinice-nine.vercel.app/api/v1/check \
  -H 'content-type: application/json' \
  -d '{"coinType":"0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503::LOFI::LOFI","amountUsd":1000}'
```

The answer holds the verdict (`solid`, `cracking` or `broken`), what comes back from the amount, the size the ice holds,
the exit queue, every check with its source, and the checkpoint number. `pricesAt` is the time of the prices: it can be older
than `generatedAt`, the time of the answer.

`iceHoldsUsd` is the largest amount that still brings back at least 97% if you sell first; who could sell before you is in
`queue`. `0` means that no amount is safe, or that a rights, sell or linked-wallet check is not finished: look for `unknown`
in `checks`.

`queue` is who could sell before you. `null` means that no such seller was found, unless the `clusters` check is `unknown`:
then linked wallets were not checked, and `null` is not a sign of safety. The reason is in the `detail` of that check. Ask
again a little later only if it says "still checking".
`queue.leftUsd` is `null` when the seller is known but the amount could not be calculated: do not read it as zero risk.

## How it works

One Next.js app and one Move package, no separate backend and no indexer of our own. THINICE takes 12 quotes for buying
and 12 for selling, builds two curves, and computes the slider, the safe size and the exit queue from them in the
browser. Chain data is read through Sui GraphQL, routes come from the Cetus Aggregator, prices and candles from
[GeckoTerminal](https://www.geckoterminal.com).

- `lib/`: checks, curves, simulation, swap building
- `app/`, `components/`: API routes and screens
- `move/thinice/`: the guard package and its tests
- `tools/`: command-line checks and scans
- `docs/architecture/`: architecture, contracts and decision records (in Russian)

## Limits

- We analyse early buyers and large wallets we can find, not every holder. "Linked wallets" describes transfers between
  addresses; it is not an accusation.
- Splitting an order saves money only if the price recovers between the steps.

Not an official Lofi product. Not financial advice.
