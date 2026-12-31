# ADR-0039: A screen opens as a form that the pen fills in

Accepted, 2026-12-31.

## Context

After "Check" nothing happened until the server had sent a page that had nothing in it but the address. Only then did
the browser ask for the reports. The phrase of the wait and the amount were written up to three times for one check, a
line stopped at a quarter of its way, and the blocks jumped when their answers came. The owner compared several ways to
wait and chose the form.

## Options

How to show the wait:

1. Grey placeholders or a spinner. They say nothing, and ADR-0031 has no grey panels.
2. The old page with a better line: cheap, but the reader waits in front of an empty page.
3. The page of the answer from the first frame, with empty lines that the pen fills in.

How to open it without the server:

- a. The router's own prediction: a static layout, `loading.tsx` and `router.prefetch`. The new screen was there after
  2.1 s, no sooner than before, and an unknown address answered 200 and not 404.
- b. Cache Components with partial prefetching. The build failed on `/w` and ran every API route, an unknown address
  answered 200, and old pages stayed alive in the background.
- c. The browser draws the page itself. These pages need only an address from the server.

## Decision

3 and c.

- Everything that does not depend on the answer is printed at once. An empty line stands for each number
  (`components/ink/wait.tsx`), and the longest answer has its space. `docs/design/DESIGN.md` describes the screens,
  `docs/design/MOTION.md` the pen.
- `components/early` draws the page of a token, a map, a wallet or a trade as soon as its address is known. The router
  goes on as usual, and the drawn page stays when it is done.
- When a page is opened by a link, its HTML names the API requests and the fonts, so they do not wait for the scripts.
- `/api/wallet?live=1` sends the report in parts (JSON lines). Only the screen uses it, the format without `live` stays.
- The HTML of `/w` has both pages, with a wallet and without one, and an inline script picks one. A cookie would let the
  server choose, but then the address of the wallet would be sent with every request.

## Consequences

- With reports that take 1.5 to 4.5 s, on an emulated phone, the layout shift (CLS) of the token screen fell from 0.042
  to 0.001 and of a wallet from 0.086 to 0.001. After "Check" the requests leave after 0.9 s and not after 2.1 s.
- Every page has 7 to 8 KB more scripts (gzip). `/check` loads the pages of the answers in advance, after its own files:
  71 KB more.
- The router writes the new address when the server has answered. "Back" before that goes one page further than the
  reader expects. If the server fails then, the router loads the page anew, and the wait starts again.
- A new text needs its longest form, or the page jumps again. The unit tests count the lines, `e2e/{coin,wallet,waits}`
  compare the places of the blocks.
- The first verdict comes before the linked wallets are known and says so: "Preliminary" (A-27).
- Only Chromium was checked, and the stream only on the app's own server.
