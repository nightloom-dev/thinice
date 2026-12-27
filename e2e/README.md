# e2e

Playwright. `ac-<n>.spec.ts` covers scenario AC-`<n>` from `docs/spec/ACCEPTANCE.md`; `landing.spec.ts` and
`map.spec.ts` cover the landing page and the wallet map, `hand.spec.ts` the strokes of the pen.

`mocks.ts` answers the API routes, so the screens run without a network or keys. The verdict and the figures are
still computed in the browser.
