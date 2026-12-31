# e2e

Playwright. `ac-<n>.spec.ts` covers scenario AC-`<n>` from `docs/spec/ACCEPTANCE.md`. The others cover what has no
number there:

| File | What it checks |
| --- | --- |
| `landing.spec.ts`, `map.spec.ts` | the landing page and the wallet map |
| `hand.spec.ts` | the strokes of the pen |
| `open.spec.ts` | a page opens before the server has sent it, every request leaves once, and "not found" is not a dead end |
| `coin.spec.ts`, `wallet.spec.ts`, `waits.spec.ts` | nothing moves while the answers come: the token screen, a wallet, all other screens |

`mocks.ts` answers the API routes, so the screens run without a network or keys. The verdict and the figures are
still computed in the browser.
