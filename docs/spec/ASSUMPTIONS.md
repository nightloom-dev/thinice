# Assumptions

Statuses: `open` (waits for a check or a demo) · `confirmed` · `rejected` (needs rework). An assumption is not a
decision of the spec: while it is `open`, it can be cancelled. Milestones M0–M9 are listed in `ACCEPTANCE.md`.

## Not verified

Marked `[not verified]` in the spec or called unconfirmed there. A-9, A-10 and A-37 have no mark in the spec, they were
found while reading it.

| ID | What | If it is not confirmed | When we check | Status |
| --- | --- | --- | --- | --- |
| A-1 | `overrides` `@mysten/sui` 3.2.0: the aggregator's swap can be built and signed (SPEC §3) `[not verified]`. The versions and the conflict were compared with npm on 22 December: aggregator 1.8.3 requires exactly 3.1.2, dapp-kit-core requires `^3.2.0` | The spec has no plan B: without this there is no module 3 | M0, the first task | confirmed 2026-12-22: only 3.2.0 is installed; swaps of 100 and 20 000 SUI to `$LOFI` were built and signed with a one-time key, the mainnet simulation gave `SUCCESS`, nothing was sent |
| A-2 | `CETUS_TIDE` is signed quotes of a market maker, a simulation cannot reproduce them (SPEC §6.1) `[not verified]` | The exclusion stays: the figures will be a little more cautious than they could be | M2, AC-12 | open |
| A-3 | Whether `fee_rate` includes the dynamic part for Full Sail and FrostFi (SPEC §7.3) `[not verified]` | These pools are not included in the protected route | when FrostFi launches | open |
| A-4 | Fee units of Bluefin, Momentum, Turbos (SPEC §7.3): verified only for Cetus | A DEX that was not verified is not included in the protected route | M3 | open |
| A-5 | The limits of the Cetus API and GeckoTerminal (SPEC §13) are not confirmed | Up to 2 retries on `429`, then the cache with a time mark; the last resort is `calculate_swap_result` on the main pool (SPEC §15). GeckoTerminal without a key allows about 5 requests per minute from one IP (CoinGecko documentation and a measurement on 2026-12-22), the wallet report lives within this limit (ADR-0019); a free CoinGecko Demo key gives 100 per minute and 10 000 per month, see question Q-11 | M0, live probes | open |
| A-6 | FrostFi launches before 30 December (SPEC §2, §15) | The video has the fee check on Cetus and the words "ready to connect" | 29 December | open |
| A-7 | What wraps 69.8% of the LP positions of LOFI/SUI (SPEC §5.5, P1) | The status is `unknown`, not `danger` | P1 | open |
| A-8 | The `$LOFI` reference was recorded together with `CETUS_TIDE`, without it the figures "may shift a little" (SPEC §6.2) | A new recording without `CETUS_TIDE` becomes the reference for the tests | M0, AC-18 | open |
| A-9 | The Claude API parameters (SPEC §8) have no mark in the spec. On 22 December the Anthropic documentation had the id `claude-opus-5-6` and the header `server-side-fallback-2026-07-01`; the rest was not compared | The explanation comes from the template, the numbers do not change | M0, live probe | confirmed 2026-12-23: the model, `effort: "low"`, the schema and `fallbacks` are accepted. Parsing takes a median of 2.3 s, 5.0 s at worst over 29 requests; an explanation 1.7–3.1 s over 37, all passed the check without the template |
| A-10 | Following transfers (SPEC §5.3, step 4) finds groups where the source of money did not reveal them | R-1 applies | M1 | open |
| A-37 | Both curves in 4 s (SPEC §9): 12 quotes were measured at 2.0 s, but there are 24 of them, and `S` waits for the point `B(20000)`. There is no margin | First we show the main figure from two exact quotes of `/api/stress`, the curve loads later | M0, AC-18; M2, AC-3 | open |

## Risks

SPEC §15.

| ID | Risk | What we do | When it is clear |
| --- | --- | --- | --- |
| R-1 | No demo token with a live cluster: the early groups of `$LOFI` have left, no links are visible for two fresh tokens | A run over 100 pools by volume, sorted by the share of clusters and the loss behind them. If none is found, the "largest holder" scenario becomes the main one. We do not adjust the numbers | 24 December |
| R-2 | The Cetus API is unavailable or limits us | A cache, a snapshot of the demo token, a fallback calculation through `calculate_swap_result` on the main pool | M0 and later |
| R-3 | The market moves before the video is recorded | The figures go into the script on the day of filming | 29 December |
| R-4 | FrostFi does not launch | See A-6 | 29 December |
| R-5 | A false accusation of a token or a wallet | Neutral wording, a visible source; the wallet in the video has no owner name or is shown with the owner's consent | M2, M4, M6 |

## Contradictions

The sources disagree with each other, or the spec disagrees with itself.

| ID | What disagrees | Assumption | Milestone | Status |
| --- | --- | --- | --- | --- |
| A-12 | The spec puts `scan.ts` and `check.ts` in `scripts/` (SPEC §3), in the repo they are in `tools/` | `tools/scan.ts` and `tools/check.ts`, run with `npm run scan` and `npm run check` | M0 | open |
| A-13 | The spec: `lib/*.ts` and `app/` (SPEC §3). The check settings: `src/modules/<module>/`. The spec does not say where the shared types are | The code follows the spec, the shared types are in `src/contracts/` | M0 | open |
| A-14 | The browser sends through gRPC, but `SUI_GRPC_URL` is a server-only variable (SPEC §3) | The browser has the public mainnet address as a constant, `SUI_GRPC_URL` is for `tools/` and the server | M3 | open |
| A-15 | The `S` grid goes up to `B(20000) + X_max`, where `X_max` depends on the largest cluster (SPEC §6.1). But the curve is needed in 4 s, while clusters take up to 12 s and are computed in parallel (SPEC §9) | At first `X_max` = 1% of supply. If a larger cluster is found, the screen requests the curve again and the server takes the cluster from the cache | M2 | open |
| A-16 | "Ice holds" while the loss is not more than 3% (SPEC §6.2), and `cracking` starts at 3% (SPEC §10): at the recommended amount N the verdict would be amber | Exactly 3% is still `solid`, `cracking` is strictly more than 3%. Exactly 15% is `broken` | M2 | open |
| A-17 | `unknown` is never green (SPEC §1.5), but in SPEC §10 only rights and sellability in `unknown` give amber: a launchpad token whose clusters are `unknown` would come out `solid` | With clusters in `unknown` or without a curve the verdict is not better than `cracking`. The P1 checks (LP, volume) do not affect the colour | M2 | open |
| A-18 | Five statements of the original concept are corrected in SPEC §2 | SPEC §2 is right. The old phrases are not used in the interface, the README or the video | all | confirmed |
| A-19 | The first video script is exactly 3:00 long and relies on a graph of snipers of a popular token. 3–5 minutes are needed, a cluster may not be found (R-1), FrostFi has not launched | Rewrite the script on 29 December: 3:30–4:30, for the token that was found, with the wording of SPEC §2 | M6 | open |
| A-20 | In the original concept but not in P0: a card for the wallet total, exit from the whole portfolio at once, a better route, LP and volume quality, breakdown by digest | As in the spec: a card only for a token, coins are sold separately, no route is suggested, the rest is P1 | — | open |

## Gaps

The spec says nothing about this.

| ID | What is missing | Assumption | Milestone | Status |
| --- | --- | --- | --- | --- |
| A-21 | The table of SPEC §9 has no route for the AI explanation and the claim statuses, although this is P0 (SPEC §8.2) | `POST /api/explain`: the server computes the facts, the client sends no numbers | M5 | open |
| A-22 | Where to look for a coin by its ticker (SPEC §4) | GeckoTerminal: of the sources in the spec only it gives pools with liquidity and age. Check with a probe | M0 | open |
| A-23 | Where the "on paper" price of a coin comes from (SPEC §11.1) | GeckoTerminal. No price: the coin goes to the "without a price" list | M4 | open |
| A-24 | Lists of known exchanges and bridges (SPEC §5.3) and of regulated coins (SPEC §5.1) | Short lists in the code, every line with a link to its source. The rule "more than 50 recipients" catches what is not listed. A coin gets into the list only by the address from the issuer's page: USDC, USDY, FDUSD. AUSD is not there: the Agora documentation does not give an address on Sui, until then it is `danger` | M1 | open |
| A-25 | Whether the "creator" group and the largest holder affect the colour: SPEC §10 only speaks of "a cluster that was found" | They do not, but they are available as a source of `X` | M2 | open |
| A-26 | What the third figure shows if there is no cluster, as for `$LOFI` | "No linked wallets found", `X` is the next source from SPEC §6.3 with a caption that it is a hypothesis | M2 | open |
| A-27 | Which verdict to show while the clusters are being computed | A preliminary one from the data that is ready, marked "checking linked wallets". It becomes green only after the clusters | M2 | open |
| A-28 | What the user pays with in the protected swap | USDC: both curves are measured in it | M3 | open |
| A-29 | How to build the sellability simulation (SPEC §5.2) if there is no Cetus pool | With the aggregator's route, also when there is a Cetus pool: it can be almost empty (ADR-0014). If it could not be built through our own fault, the status is `unknown`, not `danger` | M2 | open |
| A-30 | "The price falls by 2% and by 10%" (SPEC §5.5): the marginal price or the average one | The marginal one: the slope of `S(q)` relative to the start | M2 | open |
| A-31 | The Redis client is not named. The pair `REDIS_URL` and `REDIS_TOKEN` looks like Upstash REST access | `@upstash/redis` | M0 | open |
| A-32 | Image proxy (SPEC §13): there is no route | The built-in image optimisation of Next.js; if the hosts cannot be limited by a list, the icon is not shown | M2 | open |
| A-33 | An extra call of `check_fee` when `fee_checks_left` is already 0 (SPEC §7.3) | The transaction aborts: Move arithmetic does not go below zero. There is no separate error, cover the behaviour with a test | M2 | open |
| A-34 | The key for publishing the guard and for the cancelled trade: it is not in the list of variables (SPEC §3, §7.4) | The key store of the `sui` CLI on the developer's machine. It never gets into `.env`, the repo or the server | M3 | confirmed |
| A-35 | Contract fields that are not in the spec or contradict it | `CheckResult.iceHoldsUsd = 0`: we do not name a safe amount, because the ice does not hold or the check is not finished (then `checks` has `unknown` for rights, selling or wallets); `CheckResult.queue.leftUsd = null`: there is a seller, but the amount is not computed (ADR-0023); `clusterQueueUsd` is how much is left, not the loss; rights and liquidity have a `stamp`; `checkpoint` exists only where the network was read | M0 | open |
| A-36 | What to run e2e on: the live network changes and has limits | In CI, recorded source responses; the live network is covered by `npm run check` and a manual check | M0 | open |
| A-38 | Accuracy of the formulas (AC-11): 0.1% from the analytics alone or together with interpolation | We require 0.1% from the formulas of §6.2 where the point is on the grid or the pool is deep. The linear interpolation of §6.1 adds its own error: up to 0.7% for the main figure on a $30k pool, up to 0.31% for the queue on a $1M pool and up to 4% on a $30k pool. So after the slider stops the figures come from the exact quotes of `/api/stress` | M0 | open |
| A-39 | Volume quality (SPEC §5.5, P1): reading "the last 500 trades" from the network takes 21 s; the spec has no thresholds for LP and volume | We take the trades of 24 hours from GeckoTerminal in one request and write their number on the screen. `warn` is for 50% or more of the liquidity with one owner and for 50% or more of "mirrored" volume. They do not affect the colour (A-17) | M7 | open |
| A-40 | "Selling a position moves the price by more than 50%" (SPEC §11.1): which price, the marginal or the average one | The average one: the proceeds of one quote for the whole balance are less than half of the "on paper" value, the fee is part of the loss (exactly half is not "This wallet is the market" yet). This is not the marginal price, unlike A-30 for §5.5: for the same coin the mark appears later | M4 | open |
| A-41 | The price of a trade split over several Cetus pools (SPEC §11.2) | The pool with the smallest move: we do not overstate the mistake | M4 | open |
| A-42 | Tilt (SPEC §11.2): what counts as closing, what the size is compared with and what "the realised loss of this trade" is | Closing is any sale, a partial one too, and each one is judged separately: a position closed by two sales of −$45 each gives no diagnosis. The size is the entry price of the part that was sold. The cost of the mistake is the realised loss of the tilt purchase itself; if it is not sold, $0 | M4 | open |
| A-43 | Whether `S(q)` can decrease: on an empty market the router gives less money for a larger volume (SPEC §6.1 does not say) | No: the seller just does not sell the excess. A point with a smaller amount is raised to the previous one, interpolation is not above the right point of the segment. The loss behind the queue is never more than 100% | M0 | open |
| A-44 | SPEC §12 sets the order of the blocks on the token screen, and on 22 December the owner asked to take the structure and the design of the mockup | The order comes from the mockup (ADR-0031, `docs/design/DESIGN.md`), the other requirements of §12 and §11 stand. `X_max` of the grid (§6.1, A-15) is the maximum of the sum of all sellers and 1% of supply (ADR-0006). Without a group the first outcome is "You sell first", not the next source (A-26); the outcome "All big sellers sell first" is computed from the curve and marked `estimate`: `/api/stress` has no exact quote for the sum of the sellers. There may be no route for the sum of all sellers: the top point drops out, and if the largest single seller together with the entry is not covered, the curve is built again with `X_max` for that seller alone (and not less than 1% of supply); "All big sellers sell first" beyond the grid is unknown ("Not checked") | M8 | open |
| A-45 | By the rule of SPEC §6.1 (the average price is linear in `log q`) the amount on a long segment of a drained pool rises above its right end and then falls. After clipping there was a plateau, and the queue on it was a false $0 | On such segments `q/S(q)` is linear in `q`: for a constant-product pool this is the exact formula, the amount does not fall. On the other segments the rule of the spec stays. Using `q/S(q)` everywhere would be more accurate (the queue error on model constant-product pools is up to 0.6% of the entry amount instead of 5%), but that changes §6.1, so the team decides | M8 | open |
| A-46 | What to count the loss from for someone who already holds the coins: we do not know the entry price, and the spec has no such mode | From the midpoint between the buy price and the sell price: the geometric mean of the average prices of the first points of `B` and `S`. The price of a sale alone is not suitable: it already has the fee and the price move in it, and in a thin pool the screen would say "Safe" and −0% when it is really −13%. For $LOFI the difference is 0.5 percentage points | M8 | open |
| A-47 | SPEC §6.4 and §12 name the verdict levels by colours, and the owner's design system of 23 December has no alarm colours: one light theme, black print and a blue pen | The levels, thresholds and words are the same, only the look changes: solid is underlined with a tick, cracking is crossed out with one line, broken is scribbled out. The word of the level stays in the "Verdict" region (ADR-0031) | M9 | open |
| A-48 | The seller ahead has to sell more than the market takes, or the wallets are not fully checked: there is no exact amount, and SPEC §6.1 says not to extrapolate beyond the grid | We show a bound: "under $33 back", they will not give more (ADR-0037). It proves only bad news: we do not put "Safe" or a tick on it. If the bound cannot be computed either, "Not checked" | M9 | open |
| A-49 | SPEC §12: "Not an official Lofi product. Not financial advice." at the bottom of every screen; §11.3: a date and a checkpoint number on the card. On 25 December the owner asked to remove the footer "where it is not needed", on 26 December to remove all captions with the source and the time ("just junk on the screen") and the item about them from §12 | The footer with this phrase is on the landing page, `/privacy` and the card `/v/…`; the check screens do not have it. The source and the time of the data are not written anywhere; the card and the picture have only the day of the snapshot, without the checkpoint. The checkpoint is visible in the "Simulation" row (§6.4) | M9 | open |
| A-50 | The `B` grid starts at $50 (SPEC §6.1), but the screen can be opened for $1 too | Below $50 the coins are counted at the average price of the first point: `B(0) = 0`, a smaller purchase gets a price that is not worse, so the loss is overstated, not understated (26 December: LOFI for $20 is exactly 0.66%, the estimate is 0.95%). The exact amount comes after the quote | M9 | open |

## Questions for the team

The first four "Decision" items are from SPEC §15, the rest is needed for the start and the submission.

| ID | Question | If there is no answer | Needed by |
| --- | --- | --- | --- |
| Q-1 | **GitHub**, decided on 22 December: public `nightloom-dev/thinice` | — | closed |
| Q-2 | **Access:** Upstash Redis, Vercel, a Claude API key. The values go to `.env` and the Vercel settings | M0 goes on without Redis and the site; the AI probe waits | 23 December, the site 25 December |
| Q-3 | **`sui` CLI**, decided on 22 December: `sui` 1.86.1 (testnet), the same version as in CI | — | closed |
| Q-4 | **Decision: a wallet** to publish the guard, SUI for gas and test swaps (SPEC §15) | Closed on 26 December: the guard is published to testnet and mainnet, both swaps went through (AC-9, AC-16, AC-23) | closed |
| Q-5 | **Decision: AI model**, Opus 5.6 or Haiku 5.5, which is 40 times cheaper (SPEC §15) | Opus 5.6, one constant | 28 December |
| Q-6 | **Decision: paid services**, BlockVision Pro ($199 a month) and a separate RPC (SPEC §5.4, §13) | Without them: P0 is planned for that | 28 December |
| Q-7 | **Decision: name and domain** (SPEC §15) | THINICE and a Vercel address | 28 December |
| Q-9 | **The form:** team name, email, contact; who films the video and sends the form (there is a captcha at the end) | Submission is impossible | 29 December |
| Q-10 | **$LOFI is yellow in clusters** (6.79%), while SPEC §5.3 expects green: what do we end the demo with | We do not change the number; for $LOFI we show the rights, the ending is a token from `npm run scan` | 24 December |
| Q-11 | **A free CoinGecko Demo key** (coingecko.com/en/api/pricing, 100 requests per minute, 10 000 per month): `COINGECKO_API_KEY` in `.env` and the Vercel settings | We work without a key: about 5 requests per minute per IP, under load the screen shows earlier data and "not checked" | 25 December |
