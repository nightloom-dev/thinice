# ADR-0007: The model reads and explains, code counts

Accepted, 2026-12-22.

## Context

A product about money can't be trusted if a model can invent a number, and it must not fail together with the model.

## Decision

- The model does two things: it reads free text and writes the explanation. The verdict and all amounts come from code.
- In the explanation it writes tags such as `{{exit_usd}}`, and the server puts the values in. It is given the ids and
  meanings of the facts, not the amounts. A digit outside a tag or an unknown tag rejects the answer, and a template is
  used.
- The template is also used after an 8 s timeout, an API error, or a `stop_reason` other than `end_turn`, and when the
  caller has used up the limit of model requests.
- A quote that is not in the post word for word is dropped.
- The post and the coin's name and symbol are untrusted and go into a separate data block. The model has no tools.
- Model: `claude-opus-5-6`, `effort: "low"`, output by schema, server-side `fallbacks`. It is one constant in `lib/ai.ts`.

## Consequences

- Without an API key the numbers and the verdict are the same, but posts are not read. The coin and the amount then come
  from the only `$ticker` and the only `$` amount in the text.
- Anthropic keeps the data for 30 days. The privacy page says so.
