# Acceptance scenarios

Every criterion has its source, its milestone and how it is tested.

Milestones: M0 curves and the swap build; M1 rights, clusters, demo token; M2 token screen, guard on testnet; M3 guard on
mainnet, swap; M4 wallet; M5 AI, cards, `/api/v1/check`; M6 submission; M7 P1 features; M8 and M9 screen redesigns.

Kinds of tests: **unit** is vitest in `tests/<module>/`; **Move** is `sui move test`; **e2e** is Playwright,
`e2e/ac-<n>.spec.ts`, in CI on recorded source responses (A-36); **check** is `npm run check`, a live comparison with mainnet
(the spec calls it `scripts/check.ts`, here it is `tools/check.ts`, see A-12); **network** is a digest in the explorer;
**manual**.

## P0 acceptance

SPEC §13, "P0 acceptance". All ten are closed by the end of 28 December.

### AC-1: $LOFI has green rights (M1)
- When: we check `$LOFI`, `0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503::LOFI::LOFI`.
- Then: minting, freezing and upgrades are `ok`; the creator's `UpgradeCap` is mentioned in an explanation as safe, not in a warning (SPEC §5.1).
- Tested by: unit `tests/rights/` on a recorded response; check on the live network; e2e `e2e/ac-1.spec.ts`.

### AC-2: a TreasuryCap at a regular address is a red verdict (M2)
- When: the owner of the `TreasuryCap` is a regular address.
- Then: minting is `danger`, the verdict is `broken` (SPEC §5.1, §10).
- Tested by: unit `tests/rights/` and `tests/verdict/`; e2e `e2e/ac-2.spec.ts`.

### AC-3: speed of the token screen (M2)
- When: we open a token that is not cached.
- Then: the main figure within 5 seconds, clusters within 12 seconds (SPEC §9).
- Tested by: check times the routes on the live network; manual on the site.

### AC-4: the slider makes no network requests (M2)
- When: we move the slider from $100 to $20,000.
- Then: the figures and the colour change, there are no requests; exact quotes are requested once, 300 ms after it stops (SPEC §6.1).
- Tested by: e2e `e2e/ac-4.spec.ts` counts the requests.

### AC-5: the queue is confirmed by a simulation (M2)
- When: we press "Check against live network state".
- Then: the result of the simulation, the curve for the same pool and the checkpoint number are visible (SPEC §6.4).
- Tested by: check on a live pool; e2e `e2e/ac-5.spec.ts`.

### AC-6: pasting a post (M5)
- When: we paste the text of a post with a ticker, an amount and claims.
- Then: the ticker and the amount are found, every claim has the status `supported`, `contradicted` or `not checkable`; a price forecast is always `not checkable` (SPEC §8.2).
- Tested by: unit `tests/ai/`; e2e `e2e/ac-6.spec.ts`; manual on a real post.

### AC-7: the same numbers without AI (M5)
- When: the Claude API is off.
- Then: all numbers and the verdict match the normal mode, the text comes from the template (SPEC §1.4, §8.3).
- Tested by: unit `tests/ai/`; e2e `e2e/ac-7.spec.ts`.

### AC-8: wallet (M4)
- When: we paste a real address.
- Then: two totals, "on paper" and "in hand", and at least one diagnosis (SPEC §11.1, §11.2).
- Tested by: unit `tests/wallet/` on a recorded history; e2e `e2e/ac-8.spec.ts`; manual on a live address.

### AC-9: swap and cancellation on mainnet (M3)
- Then: there is a digest of a successful swap through the guard and a digest of a cancelled one; the cancellation cost only gas (SPEC §7.4).
- Tested by: network.
- Result (2026-12-26, $1 USDC to LOFI through Cetus, `tools/abort.ts`): passed `3nQaDZBjAZ9ZaKf5cVjEtohPdUb6pgMYenau8b9aV5Lz`,
  event `GuardPassed`; aborted `7YqZGLL7gP8CJqgnhj8GqyF4ErGLCwowc55twcC9HdgZ` in `close`, code 3 `ETooLittleOut`, only
  0.0001 SUI of gas spent.

### AC-10: a phone without a wallet (M5)
- When: the width is 375 px and there is no wallet.
- Then: everything except sending a swap is available (SPEC §12).
- Tested by: e2e `e2e/ac-10.spec.ts` at 375 px; manual on a phone.

## Automated checks

SPEC §13, "Automated checks".

### AC-11: curve formulas (M0)
- Then: on a constant-product pool the formulas of §6.2 match the analytics within 0.1%.
- Tested by: unit `tests/curve/`.

### AC-12: the curve against the simulation (M2)
- Then: on a live pool the difference is less than 0.5%.
- Tested by: check.

### AC-13: verdict rules (M2)
- Then: `unknown` in the rights never gives `solid`; the bounds 3% and 15% are covered (the 3% bound is A-16).
- Tested by: unit `tests/verdict/`.

### AC-14: joining clusters (M1)
- Then: an exchange hub does not join addresses, a direct transfer does.
- Tested by: unit `tests/clusters/`.

### AC-15: AI does not invent numbers (M5)
- Then: an answer with a digit outside a placeholder or with an unknown placeholder is dropped and the template is used.
- Tested by: unit `tests/ai/`.

### AC-16: guard (M2)
- Then: success and each of the 5 errors (`EZeroMinOut`, `EFeeTooHigh`, `EFeeNotChecked`, `ETooLittleOut`, `EExpired`).
- Tested by: Move, `move/thinice/tests/`; then a full run on testnet (network).
- Result (testnet, 2026-12-26): package `0xacbfc07a5a5bd8639af613348dfef346029319a6291dad40d713102c428aca3e`, published in
  `9THQZFGXuUaHKjr7J9KUhKrB7raQdjLmmBa3AapybDKE`; passed `67mf5vLwHM4Gk9YJb6jpQhnTdUCjKtwuHHmaExvgdp7t`; aborted
  `2qXWL7ndyBntSa12xYJGf7KUCLbX16hfFWb9vFSL7Qff` in `close`, code 3 `ETooLittleOut`. No DEX in this run: the fee was the
  constant 2500. The fee of a real pool is covered by the mainnet swap in AC-9.

## Checks between milestones

SPEC §14, the column "Check before the next step".

### AC-17: the swap builds with overrides (M0)
- Then: `npm ls @mysten/sui` shows a single copy, 3.2.0; a transaction from `routerSwap` can be built and signed (SPEC §3).
- Tested by: unit `tests/swap/` for building and signing with a one-time key; manual `npm ls`.

### AC-18: the $LOFI reference (M0)
- Then: the table of §6.2 is reproduced with the router's default settings; values without `CETUS_TIDE` are recorded next to it. The price will have moved since 22 December, so we compare the loss percentages, not the dollars.
- Tested by: check; both sets are in the fixtures.

### AC-19: a demo token is found (M1)
- Then: `npm run scan` went through 100 pools, and a token with a live cluster is chosen or the decision for the "largest holder" scenario is written down (SPEC §15).
- Tested by: manual.
- Result (2026-12-22): `$LOFI`. The scan covered 100 pools and 35 coins; linked wallets held more than 1% of supply in two of
  them: `$LOFI` (6.69%, 390 wallets) and `sUSN` (42.01%, a yield stablecoin whose group holds more than the router can sell,
  so the queue loss is unknown). Full holder scan of `$LOFI` at checkpoint 358823600: 365,537 objects, the largest holder
  `0x4c54…316a` has 4.7058% of supply, the next two 2.1301% and 1.8153%. Fallback coins for the "largest holder" scenario:
  `US` (one wallet 13.50%, creator 39.85%) and `DEEP` (44.61% and 54.43%).

### AC-20: a demo wallet is found (M4)
- Then: an address with at least one diagnosis is chosen; in the video it has no owner name or is shown with the owner's consent (SPEC §15).
- Tested by: manual.
- Result (2026-12-22, owner unknown): `0x1668ad69cc4ac889ce0c317ee21d7ff7dd57a698c7d41fea966b216f6bda34c9`, $14,810 on paper,
  $11,058 in hand, five "thin ice" mistakes worth $45.59. Fallback:
  `0x7723ece8895405cfd4c79451a34deb6baf418a3bfbc3b0691b5ae43ff8cc5729`, $1,478 to $1,318, three "thin ice" mistakes worth $150;
  a repeated run without a CoinGecko key found none, because candles were missing.

## Submission checklist

Milestone M6.

### AC-21: repository (M6)
- Then: the repository is public, the README has a description, how to run it and the limit of the guard's protection (SPEC §7.3).
- Tested by: manual in a window that is not signed in to GitHub; gitleaks in CI is green.

### AC-22: live site (M6)
- Then: the site opens without a wallet.
- Tested by: manual on a phone and a computer.

### AC-23: Package ID (M3)
- Then: the guard is published, the Package ID is written down, the package is made immutable (SPEC §7.3).
- Tested by: network.
- Result (2026-12-26): package `0x561c6a0a33748f88a9477b3c932a11af2eb894d7a9f629b6e1406f1941bd4157`, published in
  `8NC4ciFNKW5xyxraa6mf8aqetGqx4qgQ7zkC49jivvmd`, source checked with `sui client verify-source`, `UpgradeCap` destroyed by
  `make_immutable` in `5fJK2FtTTcLNxSdDd81uULUv3T5UJkf1uDBQztbaBnwq`.

### AC-24: video (M6)
- Then: 3–5 minutes, on YouTube, the figures are taken on the day of filming (SPEC §15).
- Tested by: manual.

### AC-25: logo (M6)
- Then: our own graphics, 1:1, PNG or JPG, up to 5 MB.
- Tested by: manual.

### AC-26: description (M6)
- Then: 50 to 1000 characters.
- Tested by: manual, `wc -m`.

### AC-27: the form is submitted (M6)
- Then: a person submitted the form on 30 December and the confirmation email arrived; the field "How did you hear about us?" is empty.
- Tested by: manual.
