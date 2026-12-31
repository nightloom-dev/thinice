# Screens: print and pen

The decision is ADR-0031. What we do not do yet is in `docs/design/LATER.md`. The sources (the owner's design system and
mockup) are not in the repo. **The mockup is the look and the behaviour. All its tokens, numbers, wallets and trades are
invented**: they do not go into code, tests or captions.

## Principle

**Print is what they say. Pen is what is really there.**

- Print: Besley, black (`--ink`). The words of trackers and posts, the user's amount, buttons, links, captions.
- Pen: Nanum Pen Script, blue (`--pen`). Only what we computed or checked. Buttons, links, frames, focus and backgrounds
  are never in pen. One large line in pen per screen.
- One light theme: paper, a black line, secondary text in `--ink-soft`. No grey panels, shadows, gradients, rounded
  corners, red, yellow or green. Only the pen moves, the rules are in `docs/design/MOTION.md`.
- The gesture follows the loss, `iceState(amount, back, blocked)` from `components/ink/pen.ts`: `holds` (3% or less) is
  underlined with a tick, `cracks` is one line, `through` (15% or more) is scribbled out. A ring means "look here" or
  "selected", a cross means "gone" or "not possible".
- **A tick only with a `solid` verdict.** If the verdict is worse (minting rights, unchecked freezing), it is `blocked`:
  even with a small loss the amount is crossed out with one line, and the reason is written next to it. If there is no
  amount back, there is no gesture, only "Not checked".
- **There is no exact amount, but we know the most they will give: "under $33"** (ADR-0037). The loss is "−98% or
  worse", the break-even is "at least 60×", the amount at risk is "over $X". The gesture is never milder than one line,
  a bound never has a tick.
- The gesture shows the loss of the displayed outcome by the same thresholds as the verdict. If you sell first, they are
  3 and 15%, `lossLevel`; if others sell first, 15 and 50%, `queueLevel(amount, back, own level)`. Draw the second case
  like this: `<Struck state={iceOf(level, verdict.level !== 'solid')}>`.
- A crossed-out amount always stands next to the new one, and both are text. The strokes are `aria-hidden`. The meaning
  never rests on the gesture alone.

## Words

- English, short, in dollars: "$707 back", not "65% price impact". Say who sells how much: "linked wallets sell their
  6.66% of supply first". The main thing is the share of supply, not the number of wallets; without a share it is
  "linked wallets sell first".
- Print starts with a capital letter and has a full stop in sentences. Pen starts with a small letter, has no full stop
  and at most 5 words.
- The pen font has no `−`, `–`, `—`, `…`: text in pen goes through `penText`. Neither font has Cyrillic.
- "Linked wallets" only if there is proof of a link. It does not prove the owner: we write what links the wallets, and
  once, in small print, "A link is a transfer or shared money, not proof of one owner." Not allowed: scam, insider,
  snipers, risky, scores, percentages of risk. "Largest among analysed wallets" stays as it is.
- Loss: "If price returns to where it was before you bought" (SPEC §2). Never "right away" or "immediately".
- Someone else's wallet: "This wallet", "it bought". Your own: "Your wallet", "you bought".
- No data: "Not checked" and a "Try again" button. Not a zero, not a dash, not an empty space. If there is an upper
  bound, we write it.
- Next to the amount back is the break-even: "To break even, the price has to rise 18%". From 1000% on it is how many
  times: "rise about 100×".
- Footer, word for word: "Not an official Lofi product. Not financial advice." Next to it are Privacy and the source of
  the prices.

## Files

| What | Where |
| --- | --- |
| Tokens, `@font-face`, `print-*`, `pen-*` | `components/ink/tokens.css` |
| Parts of the system, `ti-*` classes | `components/ink/system.css` |
| Screen layout: `check`, `facts`, `slip`, `coins`, `receipt`… | `components/ink/screens.css` |
| Entry | `components/ink/ink.css`: `app/layout.tsx` imports it, pages do not |
| Strokes: `Struck`, `Pen`, `Tick`, `Over`, `Wordmark`, width measurement | `components/ink/marks.tsx` |
| Pure, works on the server too: `iceState`, `iceOf`, `lossLevel`, `queueLevel`, `usd`, `pct`, `penText`, `STROKE`, `ringAt`, `crossAt`, `curvePath` | `components/ink/pen.ts` |
| Pen animation: the `Writing` wrapper and its CSS | `components/ink/writing.tsx`, `components/ink/motion.css` |
| The wait: `Line`, `Blank`, `Boxes` | `components/ink/wait.tsx` |
| Other parts | `components/ink/<text, forms, ruler, time, chart, lists, wallets, mistake>.tsx` |

- Take the classes from the three files above. If a rule is not there, add it to the end of your screen's section in
  `screens.css`.
- Some parts have two versions: `.ti-pick` in `system.css` and `.pick` in `screens.css` (also `tabs`, `text`, `fact`,
  `log`). Parts in `components/ink/` use `ti-*`. A screen uses the version without `ti-` if the mockup has it in that
  place.
- Parts draw strokes by the measured width. The first render is on the server: a default size, no `document` or `window`
  outside effects. Every `.tsx` in `components/ink/` is `'use client'`.
- The words of the pen in a heading (`Verdict`) always fit one line. `--size` is the size they want, `--n` their width
  in em, `--used` the width of the print before them. In a column of up to 870 px they have a line of their own, and it
  stays as high when they get smaller.
- `data-room` is the longest text that can come to a place. It keeps the space there, out of sight.
- `OneLine` keeps the name of a coin in a heading on one line: a long one gets smaller letters. Its width is an
  estimate, the same on the server and in the browser, because a line that is measured first changes in front of the
  reader.
- The HTML preloads both font files. Until Besley comes, "Besley Georgia" or "Besley Noto" stands in: a font of the
  system, as wide and as high as Besley (`tokens.css`).
- Numeric constants of a drawing have lower-case names. A product threshold is only in `lib/thresholds.ts`.
- A file from `components/ink/` is imported directly, there is no shared `index`.

## Frame of all pages

The bar `components/top-bar` is one line fixed at the top: the logo, the field, the "Wallet" button with a menu. It has
no sections. It is the only thing taken from the dashboard mockup (the owner's decision of 25 December): the tabs of the
wallet page stay where they are.

- **Field** (`find.tsx`), "Paste a token, wallet, trade or X post". The `/` key puts the cursor into it, and anything
  pasted outside a field goes here. Opened empty, it shows "Checked lately" (the last three checks, `localStorage`) or
  "Sample tokens", with "You can paste" next to it; with a word, one recognised line, and Enter leads to the screen.
  Parsing is `/api/resolve` (`components/smart-input`). Until it answers, the list is closed and the pen underlines the
  question in the field.
- **After scrolling** the field names what is open on the page and the amount in pen: "LOFI for $2,000", "$19 back". The
  screen itself gives the name, `useOpened`. Someone else's wallet, a post and a trade are named at once. "LOFI for
  $5,000" is the same coin: we ask for its address, not for the ticker.
- **Menu** (`purse.tsx`). With a wallet connected: "In hand now" `/w` and the total, "How it trades" and the number of
  mistakes in 30 days, "Watching" and the news, below them "X post" `/post`, "For agents" `/agents`, the address and
  "Disconnect". The report is requested when the menu is opened, once per wallet. Without a wallet: "Connect wallet" and
  the same two pages. The current line is on a black line, `aria-current="page"`. The button has room for the address
  before it is known, so the field next to it does not get narrower.
- On a phone the button is only an icon; when the field is open the logo and the button go away, after scrolling the
  logo goes away. The hint in the field is "Search", in the server HTML too.

On `/check` the bar has no field: the page has exactly one `textbox`. The logo leads to `/`. The landing page `/` has no
bar, it has its own header.

### Footer

`components/ui/footer.tsx`, with its styles next to it. It is on `/`, `/privacy` and the card `/v/…`; the check screens,
Wallet, X post and For agents do not have it. `app/layout.tsx` always renders `<Footer />`, and the page address
decides, already in the server HTML.

- On the left "Print is what they tell you.", in pen "pen is what is true", the "Check a trade" button. On the right
  Product (Trade, Wallet, X posts) and Developers (API and MCP, Source code).
- Bottom line: "© 2026 THINICE", Privacy, "Made for CLAY Hackathon III", "Not an official Lofi product. Not financial
  advice.", "Market data by GeckoTerminal", "Back to top" (a `#top` link: no element on the pages may have this `id`).
- We do not put a link without an address: they wait in `LATER.md`, L-19.
- The screens have no captions with the source and the time of the data ("Sui GraphQL · 2026-12-26 11:24 UTC"): the
  owner removed them on 26 December (A-49). In the API responses `stamp` and `pricesAt` stay. A time is written only for
  events: a trade, the Watching list, the chart axis. The card `/v/…` and its picture have the day of the snapshot, the
  example on `/check` has the day of the data.

## While the answer is awaited

The screen is a form (ADR-0039): the page of the answer, printed in full from the first frame, with an empty line where
a number will be. The pen writes the numbers in as they come.

- **It opens at once.** The server only checks the address, so the browser draws the page itself as soon as the coin,
  the wallet or the trade is known, over the old one (`components/early`). When the server answers, the same page stays.
  An address that does not exist still ends in "not found".
- **One phrase in pen** says what is being checked now, and a line under it grows until the answer comes. It is the same
  on all screens. It gives no percent and no time.
- **Nothing moves.** The longest answer has its space from the start. A row that turns out to have nothing to compute
  stays and says why, a row that can go away is the last one. The name in the address of a coin can be another one than
  its real name, which comes with the answer: both take one line.
- **Nothing is guessed.** Only what does not depend on the answer is printed. A failed part is "Not checked", and the
  pen goes on to the next one.
- **A screen reader** gets the phrase and what comes after it. The empty lines, and sentences that have them, are hidden
  from it.
- **"Back" to a wallet** shows its last answer at once and does not ask again, so the reader is where they were. An
  answer older than `SCREEN_STALE_MS` is asked for again.

## Screens and where the data comes from

### Landing page `/`

The owner's mockup of 23 December, carried over in full. The code is in `components/landing/`, the styles too, every
rule is inside `.land`. The numbers are not from the mockup: they are a snapshot of the responses of our routes
(`components/demo/snapshot.json`), computed with the same `model()` as the token screen. The page makes no network
requests.

| Part | What it shows | Source |
| --- | --- | --- |
| Header | The logo, on the right "Code" and the black button "Check a trade" to `/check` (`nav` "Site"), without search or a wallet | Code is the repository |
| First screen | In print "Buy now", in pen "bye $1,726"; "Bad-trade detector for Sui" | the amount minus `answer.sumUsd` of Uni at $2,000; if it is a bound (`atMost`), "bye over $1,726" |
| The fall | The last stroke of "$" goes down the page and becomes the price: one dollar is always the same number of pixels, scrolling draws the line. A dot is how many wallets sell at this step ("36", "+6"), below it the line falls to what is left; the rest hangs at the end of the line and swings at every seller. Next to it are six quotes of others, and a seller crosses each one out at the start of its dump. Scrolling back runs everything in reverse: the line takes the sellers with it, the correction and the stroke are erased | the real Uni group, `queueUsd` |
| Check | "Crash-test it before you buy": an amount ruler and four coins, with a stroke by `iceState`, how much comes back in pen, the reason on the right | Uni, FUD, TURBOS, TRUTH from the snapshot: the first three lose 15% of $2,000 or more, the last one holds |
| Who builds it | A quote of @lofitheyeti from 6 December, the question is ringed, the answer is "we did" in pen and the logo | the @lofitheyeti post of 6 December |
| Last line | the "Check a trade" button | — |

- **Order of the sales** is from the smallest balance to the largest, and the caption says so: "if 59 linked wallets
  sell, smallest first". If the largest one sold first, the whole fall would be one cliff; the result does not depend on
  the order.
- **Six dots** are chosen by the code so that the steps are as equal as possible. In a group of up to six wallets a dot
  is one wallet.
- **The quotes** are other people's words, not data. There is a number only in two corrections: "HODL" → "36 of 59
  sold" and "100x" → "0.14x" (what is left to the amount), the code computes both. The first is a counter: how many
  wallets have sold by this step; without motion it is the number at its dump. The word "snipers" is not used: it is not
  proved, we write "linked wallets".
- **A quote in the way of the amount** opens from top to bottom when the amount has passed, and only then is crossed
  out. The others are visible at once.
- **Without motion** (`prefers-reduced-motion`) the whole fall is drawn at once, there are no transitions. Without a
  script, the amounts are in words in its place.
- **The coin is not named in the heading.** Uni is named in small print at the bottom, where the amount can be checked.
- **The reason in a list row** is the first one that fits: a group sells and its share of the loss is larger than your
  own – "59 linked wallets"; a creator right in "danger" – "Can mint more"; your own loss – "Thin pool"; the wallets
  are not checked – "Linked wallets not checked"; the creator has 5% of supply or more (`CRACKING_CLUSTER_SUPPLY_PCT`) –
  "Creator holds 40%"; there is a group, but it hardly matters – "3 linked wallets"; the groups are empty – "Linked
  wallets hold 0%"; otherwise "No linked wallets". A tick only with a `solid` verdict, as on all screens.

#### "Buy it anyway": `anyway.tsx`

A price limit cancels the trade. The money ($2,000 into Uni) moves to the purchase with the scroll or with the slider,
above it the price goes in pen, the line is "Your limit, 1%" (`SLIPPAGE_PCT`). Near the end the price jumps above the
limit, and the same stroke crosses out the heading; the tag goes back, in pen are "cancelled" and "you keep $2,000".

- **The 6% jump is an example**, "Example" is written next to it. There is one hand-written number here: the amount of
  the purchase.
- **The slider** is the same track as in the amount ruler (`track` in `components/ink/ruler.tsx`). An arrow key is a
  tenth of the way. If it is let go halfway, the purchase goes on to the limit by itself. On a repeat the pen writes
  "cancelled again", then "still no"; a screen reader gets one phrase, and only when a person moved the slider.
- **About the shield** in the words of the swap screen: it cancels the whole trade, only the network fee is charged. We
  do not write that it already works on Sui.
- **Without motion and without a script** the result is visible at once.

#### "You’re rich": `rich.tsx`

A real wallet, the "A wallet" example from `/check`, as one strip to scale: a coin is a segment, its width is its share
of the value.

- **The numbers** are in `components/landing/wallet.json`: a response of `/api/wallet` cut down by
  `node components/landing/record.mjs <site address>`. There is no separate formula: the first amount and the stroke are
  the same as on the "In hand now" tab.
- **"If you sell last"**: for every coin its heaviest group sells first, then this wallet: `exitOf` from
  `components/safe.ts`, computed by the same `record.mjs`. We take the smaller of the two amounts; if there is no group
  or it is empty, the first one stays. Beyond the end of the curve only a bound is known, and it is also a bound if the
  linked wallets are not fully checked. One bound makes the whole total a bound: a small "under" in pen, then the
  amount. If the source of the pools did not respond, the script does not write the file. The wallet screen does not
  have the second amount yet (`LATER.md`, L-3).
- **Hatching** on the right is what will not come back: first if you sell first, then if you sell last. If a coin holds
  (a loss up to `CRACKING_LOSS_PCT`), its segment is clean. Coins thinner than a hundredth of the strip are one segment
  "5 more" without hatching: a pen line is wider than it.
- **Motion.** Scrolling hatches, scrolling back erases. The "first" stage starts when half of the strip is on the screen
  and takes a quarter of the window; "last" starts when the amount is fully visible and takes another 0.15 of the
  window. Each takes at least 0.7 s. `Both` writes the amount below (0.97 of the window): the paper one is crossed out
  by `iceState`, in pen is how much you would get; at the second stage it goes down, and the caption goes "if you sell
  first", "later", "last". Without motion and without a script it is "last" at once.
- Up to 900 px the strip is a column with the captions on the right. A screen reader gets both amounts: the total and
  every coin.

#### "Shill us": `shill.tsx`

Someone else's post from ready words: a coin from the snapshot and four phrases, each can be changed in place. On the
right in pen is what the snapshot says about it (`answers` in `shill-model.ts`). The button of a word opens a list in
print; the pen rings the chosen word, then the list closes.

| Phrase | Answer | Line |
| --- | --- | --- |
| "Hidden gem" | "59 linked wallets hold 15.76%"; no groups – "no linked wallets", the group sold everything – "linked wallets hold 0%"; the check is incomplete but linked ones were found – "at least 2 linked wallets", without a share | a share of 5% or more (`CRACKING_CLUSTER_SUPPLY_PCT`), for an incomplete check the share of those found |
| "Based team", "No rug" | "can mint more", otherwise "creator holds 40%" from the same 5%, otherwise "can’t be checked" | something was found |
| "Doxxed dev" | always "can’t be checked": we do not check the name | no |
| "Aped $3k" | "$29 back", "under $12 back", like the row "Crash-test it" | as there, with a tick |
| "10x soon" | "0.01x if they sell first": the worst outcome where large sellers leave earlier; a bound is "under 0.015x after they sell" | always: the snapshot does not confirm growth |

- **No line** means that the snapshot does not contradict the words but does not confirm them either. If the wallet
  check is incomplete and found no holders among the linked ones, "Not checked" in print.
- **Growth since launch** is not there: the data does not have it (L-16).
- **The font size** of print is the same for all words, the pen has the largest one that fits the column (`--n`).

#### "Who’s building it?": `who.tsx`

From top to bottom: "@lofitheyeti asked", the quote in print, on the right "we did" in pen, below it the logo at full
width. The ellipsis in the quote is an omission: the full quote is in `tests/web/landing-who.test.tsx`. Three `Both`,
each with its own moment: the ring around the question (0.96 of the window), "we did" (0.97), the logo when half of it
is visible (0.96). Scrolling back erases everything. The line with the date of the snapshot and the button are not here
but in `index.tsx`, under the section.

### Start `/check`

The question "How much comes back if you buy now?" in print, a large field, examples as links, below them a snapshot of
real checks with a date (`components/demo`): the amount is crossed out, next to it in pen is how much comes back. The
block is one link, "Open this check" is underlined at the bottom. After "Check" the pen underlines the question where it
is written, nothing opens under it and the button stays black. If the answer is a page, that page opens; otherwise it is
under the field.

### Trade `/t/[coinType]?amount=`

The `.check` grid: on the left `.main` (the phrase), on the right `.outs` (the outcomes), below at full width the chart,
`.tools` (the ruler and the buttons), the facts.

| Block | What it shows | Source |
| --- | --- | --- |
| Phrase | "Buying ▾ LOFI ▾ for $2,000", in pen "$707 back"; below it the reason and the break-even. The amount can be edited in place, "2k" is understood | `model()` in `components/token-screen/model.ts`: `answer`, `verdict` |
| "Holding" | "Holding LOFI worth $…", the loss from the midpoint of the prices (A-46). "You paid" only if the purchase was made in this browser | the same |
| Outcomes | `ScenarioList`, always in this order: You sell first, "Linked wallets sell 6.66%", "All big sellers sell 8.76%" (if the creator alone sells, with a share of 5% or more, "The creator sells 54.44%"; without a share "… sell first"), "1% of supply sells", "SUI falls 10%", "Largest holder sells 2.1%"; after them "The creator mints 1%", "The creator blocks sales". With nothing to compute a row stays and has a note in print: "None found", "Already sold", "No others", "Not in this pool". Only the largest holder goes away when it is one of the sellers above; with a row of the creator under it, it says "See above" | `outcomes` from `model()`, `rights.checks` |
| Own scenario | "Before you sell": a tick for each seller and an hour; Done returns to the outcomes | `sellers()`; the order → one amount |
| Chart | candles for 2 or 7 days up to the hour of the report (in an hour without trades the price holds, before the first trade there is nothing), "now", the path in pen by the scenario, pool depth; callouts at the events: a single seller is "6.66% of supply sells", several are "linked wallets sell 6.66%", "creator sells 0.01%", groups with the same number of wallets are "group 1 sells 6.66%" (with an incomplete check "found group 1 …"), below them "price −99%". The scale has room for every outcome in the list, so it stays when another one is chosen | `liquidity.candles`, `lib/curve` |
| Amount ruler | $100–$20,000, logarithmic, hatched above `iceHoldsUsd`. One `input type=range` | `/api/curve`; no network while moving (AC-4) |
| Buttons | "Fix this trade" (if it holds, "Buy safely"; with a creator share of 5% or more, "Buy with limits", and the verdict starts with "Safe if you sell first."), "Share" | `components/swap`, the card |
| Facts | "Facts / we checked", rows expand | below |

Cannot be sold: "Sales blocked", $0 back, instead of the purchase what to do. Chart: to the right of "now" only sales
from the scenario move the price, this is written under it. The hour of an event changes the order, not the size of the
loss.

**Facts.** On the left is print (what is visible without a check), on the right is pen (what we found). The heading on
the left is "Facts": it does not present our numbers as someone else's words, "Trackers show" stands only above theirs:

| Row | Print | Pen | Inside |
| --- | --- | --- | --- |
| Holders | "476 wallets checked": the count is ours, without a line; it is not repeated inside | "390 linked wallets, 6.69%", "no links found"; it failed – "Not checked" and the reason, without a share; the check is incomplete but linked ones were found – "at least 6 linked wallets", and if those found have already sold everything – "the 6 found have sold"; on the left instead of the count "The check is not complete." and the reason | "What comes back if they sell first", the share of the group, "Worth $39,297 if sold at once" and what happened to it in a day, in the same words as on the map, what links the wallets and one small line `LINK_NOTE`, a link to the map; how we counted is in small print at the bottom, and what the check was missing is at the top |
| Pool | the reported TVL, with a small "Trackers show" above it | "about $2.6K sold drops it 20%" | a ladder of depth at 10, 20, 50% with the same rounding, the five largest pools and "Show all 19 pools", LP, volume |
| Contract | the short contract address, small and without a line: crossed out it would read as wrong | "can mint more", if a contract has the right "a contract controls minting", or "nothing dangerous" | Minting, Freezing, Upgrades with proofs and links |
| Simulation | "If linked wallets sell first, our formula says $X": the seller is always named, because the main amount of the screen may be about another one; no amount – "Not run yet, open to run it", in an expanded row "Not checked if linked wallets sell first", still computing – empty | "the network says $Y"; before the run "open to run it" in print, in an expanded row empty | the condition and the button "Check against live network state"; after pressing it, the quote, the difference and the checkpoint below it |

Under the list of outcomes, when some of them have no amount, there are the reasons without repeats, at most two, once
per screen; with three it is "Not enough data for these.". "Try again" is next to them only if a retry can help. The
space for the reasons is reserved in advance, as one reserve at the bottom of the block: the list, the reasons and the
links follow each other. Before the response the links are not visible.

If the source of a row did not respond or a check in it did not pass, there is "Try again" inside the expanded row. The
space under the button stays after it is pressed, and in the rows Holders, Pool and Contract also under the previous
answer: it is invisible and cannot be pressed while we wait for the new one, only the names of the checks and what we
wait for are visible. Holders also waits for the token response: whether the coin can be sold decides whether the row
has exit amounts. The exception is two checks of the Pool row that a retry will not help: "Liquidity concentration" when
the main pool is not Cetus, and "Pool fee" when the source does not report the fee of the main pool. They have no
button, the reason stays; the fee says "Not reported" instead of "Not checked", as in the table of pools.

Under the facts is the Explanation paragraph marked "written by rules" or "written by AI". If it did not arrive: "No
explanation.", the reason and "Try again", if a retry can help: it requests only this paragraph.

**Waiting.** In pen "reading the pool". The reason and the break-even are printed with empty lines. The verdict has an
empty line for its word, then "Preliminary: still checking linked wallets.", and three boxes under it: Pool (how much
money is in it), Your exit (what comes back if you sell first), Linked wallets (how many, or "none"). The line runs in
the first empty box. With the coin and the curve come the amount, the outcomes without sellers and the word: "Danger.
Preliminary: still checking linked wallets." (A-27). With the wallets the boxes go away and the verdict goes on in their
place. They can make the reason one line longer: that line is kept, so the break-even below it does not move. On a phone
the number of the break-even has a line of its own. If one more exact quote is awaited, there are no boxes and the line
is under the phrase.

**States.** The pool did not respond: "the pool didn’t answer", "So we can’t say how much comes back. No number is
better than a wrong one.", Try again; a request limit is "too many checks", "Try again in a minute". In both cases there
is no verdict, no chart and no ruler with buttons. No market: "no exit market", the reason and "No way out", no chart
and no ruler with buttons either, the facts are in place. The wallets are not fully checked: the outcome is "You sell
first", "Linked wallets sell" and "Big sellers sell" have "under $X" behind those found (without a share, so that the
row does not wrap on a phone; the phrase says it: "linked wallets we found sell their 6.66% of supply"); if nobody was
found, "Not checked". Older than `SCREEN_STALE_MS`: the bar "Checked 14 minutes ago" and "Check again" instead of
buying. Some of the checks failed: "Not checked" in the row.

### Order: the right column `.slip` on the token screen

The plan: the amount or the steps, what comes out, the minimum (`minOut`), the pool fee, the tolerance; "If it goes
wrong" is what the guard does. Signing only with a button. Cancellation: "not sent", "Nothing was sent, so nothing is
lost.", this much was expected, this much would have come out. The logic of `components/swap` is the same: first the
simulation, then the signature.

### Map `/t/[coinType]/map`

Wallets as circles: the area is the balance (an exception: a circle is at least 14 px so that it is visible under a
cross too, and the screen says so), from left to right is when they bought ("launch", "+2 min"; on a narrow screen at
least the last time, on the next line if it is too close to "launch"), those who were sent the coin are a clump on the
right ("got it by transfer"); the vertical position means nothing. Linked ones are ringed in pen, the caption says how
quickly they bought ("all in 40 seconds"). The scale is under the circles of the first group. The second ring has a
caption in pen in every group that has two rings: in the first one "same group, got coins by transfer", further on just
"by transfer"; "got it by transfer" is not written in that row then. Without `Cluster.members` there are circles without
a scale. Three buyers of every group are always visible, and on a phone, where there are 40 circles, their share among
the circles of a group is not smaller than in the group itself. If not all are drawn, the caption of the group has "Not
drawn: 61 buyers, 290 by transfer." under it, and the legend has the total "351 more linked wallets are not drawn.". It
opens with the largest linked group crossed out: "390 linked wallets sell first, $20 back", the same answer as on the
token screen. If the check failed, the coins of the group are sold or selling is impossible, nobody is crossed out. A
press makes a wallet sell before you or brings it back, the amount in the phrase is recomputed from the curves. The hint
"Press a wallet to make it sell before you, press a crossed-out one to undo." is right above the circles; below the map,
in a space reserved in advance, is the answer about the selected wallet. Tab stops in a group once, the arrow keys move
along the circles. "Check the trade" is right below the map, before the lists, and comes together with it: how high the
map gets is not known before. Lists: "If they sell before you", "What links N wallets" (`links[].type`), "What 390
linked wallets are doing now" (both values with captions: "On paper $330K", "If sold at once $39,348"; `netChange24h`:
"Hold 300K fewer tokens than a day ago (0.03% of supply)"; once, under the last group, in small print, "The 24-hour
change may be incomplete…" if the check said so). At the bottom: how we searched for links, without shares, is under
"How we link wallets", the reason for "Not checked" is open (if linked ones were found, "The check is not complete." and
the reason, as in the Holders row), the coin type is short. There is no "at what price" axis: the response has no
purchase price (LATER L-1). Waiting: "Checking the wallets,", in pen "looking for links between them" and, when only the
pools are missing, "counting what comes back"; under "If they sell before you" are three empty rows.

### Wallet `/w`, `/w/[address]`

Tabs: **In hand now**, **How it trades**, and your own wallet also has **Watching**. `/w` without a wallet is "needs
your wallet" and an address field. The server cannot know whether a wallet is connected, so the HTML of `/w` has both
pages. A line of script in it puts `.has-wallet` on `<html>` before the first paint, and the CSS shows the right one.

- In hand now: "Your wallet shows $X", in pen "$Y back"; the table Coin, On paper, In hand, Why; an unchecked coin is
  "Not checked", from two on they are one expandable row "8 coins not checked. No price or no exit quote right now". Why
  also has the time to sell ("Takes 45 days to sell") if it is more than a day and the position is `GRID_MIN_USD` or
  more, and the share of supply from 1%. The rule for the time is once under the table: "Days to sell: at 5% of the
  coin’s daily volume a day." (`EXIT_VOLUME_PCT`). The name of a coin and its type are together, one below the other,
  the amounts are level with the name; on a narrow screen the reason is between them. If a coin loses almost nothing, it
  is "Sells close to its paper price", not empty; if there is more than 3% more in hand than on paper, "Sells for 5%
  more than on paper". Next to "is the market" it says at once that your own sale will drop the price.
  Waiting: "Your wallet shows ____", in pen "reading the coins", five empty rows. The coins come first, with their names
  and paper amounts, in the order of the report. Then every row gets what comes back as soon as its quote is there, and
  the reason, for which it has room; if the quote fails, "Not checked" in the same row. The total is written after the
  last quote and does not wait for the trades. If they fail after it, the button "Share" cannot come: "The trades were
  not read, and the card to share needs them." and "Try again" are in its place.
- How it trades: 30 days, 7 are possible; the number of trades and, in pen, the sum of the mistakes. A mistake that was
  found is a drawing (`Mistake`), the cost "$420 lost" and its trades (in a narrow list, which has no "Lost" heading, a
  small "lost" under the amount); the others of the four are in print: the answer is a heading, below it are its
  mistakes with an explanation (`MEANS`). The total is added up from the rounded amounts of the rows. The heading and
  the mistakes are only for the selected period; whether everything in it is checked is known from its trades
  (`checked`): if not everything, "We could not fully check for:", not "None found:". The name of a found mistake is
  `print-event`, unchecked and not found ones are `print-base`. Under the list of trades is "Check a trade" to `/check`,
  below it a footnote: first about the trades of the period, then about 90 days ("In the last 30 days: 3 of 7 trades
  were not fully checked. Across all 90 days: 21 trades were only partly checked…"), right below it "Try again", if the
  prices were not already mentioned above the list. Below are all trades of the period, ten and "Show all": with a
  mistake, a ring and its cost; without mistakes and with `checked: true`, a tick, read aloud as "Clean trade"
  (ADR-0019). If not everything is checked or there is no field (old cache), no mark. If three trades or more have no
  amounts, there is one phrase above the list, "Dollar amounts are missing: no price data came.", followed by "Try
  again", and in the rows a small "No amount" (read aloud as "Amount not checked"). If no trade has an amount, the rows
  do not mention it, and the footnote does not repeat the reason. "A trade with no tick or ring…" only when the screen
  has at least one mark; if no trade has an amount there are no rings, and the phrase goes without "or ring". The
  `thin_ice` mistake is "Too big" on the screen: "Thin ice" are the words of the verdict (ADR-0031). Waiting: in pen
  "reading the trades", and one sentence about what we look for (`LOOKING_FOR`). The names of the four mistakes come
  with the answer: before it nobody knows which of them were found.
- Watching: coins from the `localStorage` of this browser, a snapshot against a new check; no wallet is needed. If there
  is nothing to compare with, "Could not compare", not "all quiet". If something changed, there is also a news line
  under the header of every page except the Watching tab itself: there it is already in the list, and "Close news" in
  the row of the coin closes it. In a narrow list, which has no headings, under the amount and under "Not checked" there
  is a small "comes back if you sell first" in print; the same in "Since you bought". In pen in the heading is the first
  that fits: "rights got worse on 1", "less comes back from 2", "more comes back from 1", "2 changed". The phrase below
  it says by how much the amount changed and all news at once, in the same order: "Rights got worse on 1, less comes
  back from 1." If neither is named, "2 coins changed." If some of the news is closed, "New: less comes back from 1." If
  there is no news or the pen has already said the same, "The list is kept only in this browser." The amounts in the
  news have "for the tokens you hold, if you sell first.", without coins in hand "for $2,000, if you sell first."; about
  rights it is "Mint rights got worse." or "… look better…", without status words; on the page of the same coin there is
  no "See it". If you bought here, we compare with the first check after the purchase: the purchase itself moves the
  price. Before it, "Not checked since you bought". Under the amount is "Only buys made on this site. Sales are not
  subtracted.", next to it the link "Forget this purchase". Waiting: "checking them now", and the line has a mark for
  every coin.

### Past trade `/w/tx/[digest]`

At the top are the tabs of the wallet of this trade. With `TradeReport.detail` there is the chart `TradeChart` (the
hours of a day before and after, the hour of the trade in a ring, with fewer than two candles there is no chart) and the
table `.log.is-receipt`: "You paid", "Your buy moved the price", "Cost of moving the price" (in pen, if "Too big" gave
an amount), "Pool fee", "24 hours later" is the same tokens at the price a day later, in pen the difference from what
was paid. Without it, the receipt "As it went". Below is "What we see": mistakes with the cost and advice (`NEXT_TIME`,
as on `/w`) and the `unchecked` items (what was missing, up to 12 words, `NEEDS`) with "Try again". How much came back
and "what if" are L-10. The heading names the most expensive mistake: "$11 lost to its size". If it is "Too big", under
the heading is "Your own buy moved the price, whatever it did later.", and the amount is not repeated there or in "What
we see". The caption of the trade on the chart is above the ring or below it: the stroke goes along the column of the
hour of the trade and does not touch other candles. At the end, for a swap, "Check your next trade" leads to `/check`.
Waiting: "Past trade for ____", in pen "reading it". The tabs are printed from the start and can be pressed once the
wallet is known. The coin is always on the first line and the amount on the second, so the pen writes where it has
waited.

### X post `/post`

The heading is the question "Is what the post says true?", after the check it is the answer: how many claims do not
match, and in the paragraph under the field how much comes back with the amount from the post (in pen, small). If
nothing is contradicted, the heading has the money and the paragraph has "Only 1 of 4 claims could be checked, and it
matches the chain.": this does not sound like approval. If the exit is bad (`broken`) or there is no amount, the count
is followed by "It says nothing about the price." The condition "If price returns…" appears once, right after the
amount: under the heading or in the paragraph; at the bottom there are only the share and the break-even: the amount
back is on the screen at most three times. If the post has no amount, there is a large amount with its condition at the
bottom. The buttons are under the text on the left, in one row. On the left is the text of the post with the wrong words
crossed out, on the right in pen is what we found. The field is for pasting text, on an empty page "Try an example" is
below it: the example goes into the field but is not sent. The statuses supported, contradicted, not checkable stay as
words, all three in pen; only "Not checked" is in print: there is no answer. If one right is named, the explanation is
the first phrase of its check, for a liquidity lock it is "We can’t confirm a lock." and where its owners can be seen. A
phrase without a claim is on its own line and has no status, an amount from the post has "$… back". Then come the
result, a link to the token screen and its chart in the same outcome, without tabs, tags and the pool column. Waiting:
the text of the post is there at once, in pen "checking the post", one phrase and one line until everything is known.
With the claims comes the end of the page, with empty lines for the amount back, the share and the break-even.

### For agents `/agents`

The request is a `curl` command, and "Copy" copies the same one; the response, notes in pen at the fields, below it the
words that the screen uses for `solid`, `cracking`, `broken`. The example is a real response of `/api/v1/check` with the
date of the snapshot.

### Card for X

`<dialog>`: a 1200×675 picture, the text of the answer, "Hide the address" for a wallet, the buttons in order: Copy
picture (the main one: an X link does not attach a picture), Post on X, Copy text, Save PNG. The card of a token saves
the link `/v/[id]` and the `next/og` picture; under the breakdown of a post is the same card, for the coin and the
amount from the post. The dialog takes a ready PNG from the server: nothing is drawn a second time in the browser. While
the page `/v/[id]` is being read, it is the same page with empty lines (`EmptySnapshot`). Other cards of the mockup are
L-15.

## Required

- Buttons and targets are 44 px or more, focus is a black frame, contrast is 4.5:1 or more. The arrow keys move
  everything that the mouse drags.
- 375 px without horizontal scrolling. On a phone the depth, the old candles and, if there is no room for them, the
  second captions are hidden, but not the money.
- Data from the network goes through `components/safe.ts` and `components/load.ts`, links lead only to checked
  addresses.
- The chart and the map have a text description with the same numbers (`aria-label`): `role="img"` for the drawing,
  `role="toolbar"` for the map, where the circles are buttons (the drawing itself is hidden with `aria-hidden`).

## Names that e2e relies on

If you change a name, change `e2e/` too. The new name must check the same thing.

- `region`: Token rights (Minting, Freezing, Upgrades; "OK", "Danger"; "The creator can still change the code, but not
  the supply or balances"), Live simulation, Explanation ("written by rules", "written by AI"), Claims in the post
  (supported, contradicted, not checkable), Mistakes
- `status` "Verdict" with the word solid, cracking or broken; `group` "You keep if price returns"; one `slider` with
  `aria-valuetext`
- Buttons: "Check against live network state", "Share", "Fix this trade", "Connect wallet"; without a wallet there is no
  "Sign…"
- Texts: "if price recovers between steps", "On paper", "In hand", "no exit market"; on `/` the phrase of the footer
- What the pen writes while it waits: "reading the pool", "reading the coins", "reading the trades", "reading it",
  "checking the post", "looking for links between them". The line under it is `.ti-progress`, `data-got="all"` when the
  answer is there. A page that the browser has drawn before the server answered is `.ti-early`, the underlined question
  is `.ti-asked`
- The slider makes no network requests; `EXACT_QUOTE_DELAY_MS` after it stops there is one `/api/stress`
- `/check` has one `textbox`; `/` has no field, it has the "Check a trade" button; 375 px has no horizontal scrolling
