# Architecture

One Next.js 16 app (React 19, TypeScript) on Vercel and one Move package, `thinice::guard`. There is no separate
backend, no queue and no indexer. Redis (Upstash) is the only store. Decisions that had a real alternative are in `adr/`.

## Modules

| Module | What it does | Where |
| --- | --- | --- |
| `sui` | GraphQL client: retries, batches, simulation | `lib/sui.ts`, server |
| `market` | Cetus Aggregator quotes, GeckoTerminal pools, candles, trades, prices | `lib/market.ts`, server |
| `curve` | buy and sell curves and every formula on them | `lib/curve.ts`, server and browser |
| `rights` | mint, freeze and upgrade rights, supply | `lib/rights.ts`, server |
| `clusters` | linked wallets among early buyers, largest holder | `lib/clusters.ts`, server |
| `liquidity` | pools, entry timing, LP concentration, volume quality | `lib/liquidity.ts`, server |
| `simulate` | can the coin be sold, proof of the exit queue | `lib/simulate.ts`, server |
| `verdict` | level and main reason | `lib/verdict.ts`, server and browser |
| `wallet` | portfolio, past mistakes, one trade | `lib/wallet.ts`, server |
| `ai` | reads posts, writes the explanation, templates | `lib/ai.ts`, server |
| `swap` | builds the guarded swap | `lib/swap.ts`, server |
| `api` | routes, cache, limits, input parsing, cards | `app/api/`, `lib/{cache,http,resolve,card}.ts` |
| `web` | pages and components | `app/`, `components/` |
| `tools` | command-line scans and checks | `tools/`, developer's machine |
| `guard` | Move package | `move/thinice/`, on chain |

`src/contracts/` has the shared types and the network addresses that more than one module needs. `lib/thresholds.ts` has
every limit and constant of the product.

## Import rules

`npm run arch` checks these with dependency-cruiser:

- A module in `lib/` imports only `src/contracts/`, `lib/thresholds.ts` and npm packages, never another module. The
  routes and `tools/` put modules together.
- From outside, a module is `lib/<name>.ts`. Files in `lib/<name>/` are internal.
- `components/` and pages import `curve`, `verdict` and `lib/thresholds.ts` directly and get everything else through the
  routes. The one exception is `readCard` from `lib/card.ts` on `/v/[id]`.
- JSON-RPC is not used anywhere (ADR-0004), and there are no import cycles.

Network clients are arguments (`SuiReader`, `Quoter`, `MarketData`, `AggregatorClient`, `Anthropic`), created in
`app/api/` and `tools/`. That is why tests run on recorded responses from `tests/fixtures/` with no network.
`process.env` is read only in `app/api/`, `tools/` and `lib/cache.ts`.

`app/api/` takes two files from `components/`: `safe.ts`, so that the screen and the API agree on when no amount is safe,
and `snapshot/image.tsx`, the drawing of the card.

`tools/` runs on Node 24 without a build step, so relative value imports in `lib/` and `tools/` need a file extension.

## Units

- Raw coin amounts are `bigint` in code and a decimal string in JSON: a `u64` doesn't fit into `number`.
- Tokens in curves are whole coins as `number`.
- Percents are `4.5`, not `0.045`, in fields that end with `Pct`. Dollars end with `Usd`.
- Guard fees are parts per million: `2500` is 0.25%.
- Time is ISO-8601 in UTC.
- `null` means "not known". It never stands for zero.

## Rules that tests enforce

- An `unknown` check never gives a `solid` verdict and is never shown as safe.
- All numbers come from code. A digit in the model's text outside a `{{tag}}` rejects the whole text (ADR-0007).
- Coin names, symbols and posts are untrusted: rendered as text, and passed to the model in a separate data block.
- Every route validates its input with `zod`.
- The server calculates the numbers of a card. The client sends only a coin and an amount.
- No signature is requested unless a simulation with `checksEnabled: true` has passed.
- There is one copy of `@mysten/sui` (ADR-0005), and `NEXT_PUBLIC_` is used only for `GUARD_PACKAGE_ID`.

## Data flow

### Token screen

1. `POST /api/resolve` turns the input into a coin, a wallet, a trade or a post. Regular expressions go first, and the
   model reads only free text. A ticker is chosen without asking only if it has 10 times the liquidity of the next one.
2. `GET /api/token`, `/api/curve` and `/api/clusters` run in parallel, and every part of the answer is written into the
   page as it arrives. If a source is down, its part comes from an older cache entry with that entry's time, or is
   `unknown`.
3. The browser calculates every outcome and the chart from the curves. The slider makes no requests. The user's own
   scenario is kept in the URL (`?own=`).
4. 300 ms after the slider stops, `POST /api/stress` gets exact quotes for the selected outcome and for the verdict.
   "All big sellers" has no exact quote and stays an estimate from the curve.
5. On a button press, `POST /api/simulate` replays the exit queue on chain state in one pool (ADR-0006, ADR-0017).
6. `POST /api/explain` returns the text and the status of each claim. It calculates on its own curve, so its level can
   differ from the screen's near a limit, and the screen says so.

The level doesn't depend on the selected outcome: its queue is always the largest linked group.

### Swap

`POST /api/swap` quotes, builds the transaction with the guard, simulates it with checks on and returns the bytes. The
wallet signs, the browser sends through gRPC. A quote older than 15 s is built again. Payment is in USDC. Only Cetus
pools are used: for other DEXes the fee units are not verified.

### Wallet and trade

`GET /api/wallet` reads up to 300 transactions of the last 90 days, quotes up to 30 positions and prices each mistake.
With `live=1` the answer is a stream, a line of JSON for each part as soon as it is known (`WalletLine`): the coins on
paper, each quoted position in any order, the sums without the trades, and in the end the whole report or an error. A
report from the cache is the usual JSON. Whoever asks while a report is being calculated hears its parts from the start.
`GET /api/trade` does the same for one transaction. An incomplete report is cached for 30 s and doesn't replace a more
complete one. `GET /api/wallet/card` draws the picture from the same report. It is an API route and not a page, because
a page would have to call `/api/wallet` over HTTP, and then all visitors would share the rate limit of our own server.

A swap is a transaction where exactly one coin left and one arrived. A SUI change below 0.05 is gas. The price before
and after comes from `current_sqrt_price` of a Cetus pool in `objectChanges`; other pools are "not measured".

### Opening a screen

The page of a token, a map, a wallet or a trade gets nothing from the server but a checked address. So the browser can
start before the server does (ADR-0039):

- Inside the site `instrumentation-client.ts` tells `components/early` about every navigation. If the address is one of
  these pages, the browser draws it over the old page at once. The router still asks the server, and when the answer is
  there, `Sent` keeps the drawn page and leaves out the server's copy. "Not found" and errors come from the server's
  page. The router leaves those two only when the path changes: the same coin with another amount is opened from there as
  a new document.
- In a document the server names the API requests of the screen in its HTML (`app/ahead.ts`, only for `sec-fetch-dest:
  document`). The browser sends them together with the scripts, and the screen's own `fetch` takes the answers. For that
  both need exactly the same URL: they take it from `components/load.ts`.
- `/w` cannot know whether a wallet is connected. Its HTML has both pages, and an inline script picks one before the
  first paint (`components/known-wallet.ts`). A content security policy would have to allow that script by its hash.
- The layout preloads the two fonts. `next.config.ts` lets the browser keep them for a week.

### Cards and agents

`POST /api/verdict` runs the full calculation and stores a card for 90 days. `POST /api/v1/check` returns the same
calculation as JSON, and `/api/mcp` serves it as the tool `check_token`. It waits up to 10 s for clusters. If they are
late, the verdict is preliminary and the search finishes in the cache after the response. These answers use the curves
and not exact quotes, so they can differ slightly from the screen.

### Watching

Watched coins and purchases live in `localStorage`. They are checked only while the page is open, with the same three
requests as the token screen.

## Redis

| Key | Value | Lifetime |
| --- | --- | --- |
| `cache:<route>:<input>` | route response | 30 s to 10 min, kept for a day in case a source is down |
| `rate:<kind>:<ip>` | counter: `check`, `ai` or `screen` (ADR-0036) | 60 s |
| `card:<id>` | `CardSnapshot` | 90 days |
| `holders:<coinType>` | `HolderScan` from `npm run scan -- --holders` (ADR-0024) | 60 days |

Several people who open the same coin at once share one calculation. Everything except cards can be lost. Without Redis,
all of this lives in the memory of one process.

`maxDuration` is 60 s for the routes that read history or wait for clusters: `clusters`, `wallet`, `wallet/card`,
`trade`, `explain`, `simulate`, `verdict`, `v1/check`, `mcp`.

## Environment

| Name | Read by | Used for |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | routes | reading posts, explanations |
| `REDIS_URL`, `REDIS_TOKEN` | `lib/cache.ts`, `tools/` | the store above |
| `SUI_GRAPHQL_URL` | routes, `tools/` | all reads and simulations |
| `SUI_GRPC_URL` | routes, `tools/` | the aggregator's client |
| `COINGECKO_API_KEY` | routes, `tools/` | a higher GeckoTerminal limit, optional |
| `NEXT_PUBLIC_GUARD_PACKAGE_ID` | `/api/swap`, `tools/abort.ts` | the guard package |
| `CHECK_URL` | `tools/check.ts` | site for the response-time check, optional |

The browser sends a swap through `https://fullnode.mainnet.sui.io:443`, which is a constant in `components/swap/`.

## External limits, measured

- Public Sui nodes allow about 100 requests per 30 s. A GraphQL request body is limited to 5,000 bytes and a page to 50
  items. That is why `SuiReader.batch` groups requests with aliases.
- GeckoTerminal allows about 5 requests per minute without a key, returns up to 20 pools per coin and up to 1,000
  hourly candles per request.
- Cetus Aggregator: 12 quotes, 6 at a time, take 2.0 s. More than 6 at once is not tried. A sale larger than the pools can
  take is refused with code 1002, and a retry gives the same answer.
- A simulation takes 0.3-0.7 s.

## Tools

- `npm run check` compares the curve with a simulation (limit 0.5%) and the losses on `$LOFI` with reference values. With
  `CHECK_URL` it also times `token`, `curve` and `clusters` on that site: 5, 5 and 12 s.
- `npm run scan` ranks 100 pools by what linked wallets hold. It takes about 20 minutes without a CoinGecko key and
  continues where it stopped, `-- --fresh` starts over. With Redis it also fills the `/api/clusters` cache.
- `npm run scan -- --holders <coinType>` reads every holder of one coin (ADR-0024).
- `node --env-file=.env tools/abort.ts --sender 0x…` prints a swap that the guard cancels, `--ok` one that passes. The key
  stays in the `sui` CLI. The gas budget is fixed: without it the CLI simulates first and refuses to send.

Progress and results are in `.cache/`.
