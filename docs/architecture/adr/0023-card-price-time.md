# ADR-0023: Time, seller and safety in cards and API answers

Accepted, 2026-12-22, extended 2026-12-24.

## Context

Cards and API answers are read without the screen around them, and they said more than was known:

- when Cetus is down, the curve can come from a cache up to a day old, and the card was dated with the current time;
- "the largest group" could be the creator's group, under the caption "linked wallets sell first": $289 instead of $812
  in one test;
- `queue: null` meant both "nobody is ahead" and "there is a seller, but the amount could not be calculated";
- the card guessed from the verdict whether any amount is safe, and was wrong in both directions.

## Options

Refusing to answer with an old curve or an unknown seller would also hide what is known. Taking the numbers from the
screen would let a client make a fake card.

## Decision

- `pricesAt` is the time of the curve, in cards, `/api/v1/check` and `/api/explain`. `createdAt` and `generatedAt` stay the
  time of the answer.
- `{ source: "cluster" }` without an id is the largest group of kind `linked`. The creator's group has to be asked for by
  id.
- A card always counts the queue behind that group. The request has no source, so nobody can make a card with a
  hypothetical sale under the caption "linked wallets".
- `CheckResult.queue` is `null` if no seller was found. If there is one without an amount, `leftUsd` is `null`.
- `CardSnapshot.safe` is `none` if no amount is safe and `unknown` if a check isn't finished. Without the field
  `iceHoldsUsd` is right. `noSafeAmount` in `components/safe.ts` decides this for the screen, the card and the API.
- `iceHoldsUsd` in `/api/v1/check` is `0` in both cases. In `/api/curve` it is `null` if even $50 loses more than 3%.
- `/api/explain` returns the level its text was written for. If the screen has another one, it says so and keeps the
  text.

## Consequences

An agent has to check `leftUsd` for `null` and must not read it as zero risk.
