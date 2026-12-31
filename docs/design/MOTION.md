# Animation: only the pen moves

The owner's rules of 23 December (ADR-0031). Printed text, tables and candles stand still. This is how the animation
shows the work of THINICE: here is what they tell you, here is what we checked. The design system's rule "strokes are
not drawn before your eyes" is cancelled, "numbers do not run" stays.

## Rules

- **The pen writes once, when a new answer has arrived.** On returning to a check that is already open, everything is in
  place at once.
- **An answer that comes in parts is written in parts.** What is on the paper stays. In a number that has changed
  everything from the first different digit on is erased where it stands, then the new digits are written.
- **While a person drags, there is no animation.** The line and the amount follow the finger without a delay.
- **Nothing is waited for.** The buttons work at once, any action instantly finishes the rest.
- **Nothing jumps.** The page of the answer is there from the first frame, with empty lines in place of the numbers
  (ADR-0039). The space for the longest answer is reserved.
- **A hand writes, a mask does not open** (the owner chose this on 27 December, ADR-0038). Every letter is written
  stroke by stroke. The pen slows down in the bends and is lifted between strokes. No two scribbles next to each other
  are the same.
- **Speed:** crossing out 0.2 s, a ring 0.3 s, a word 0.2–0.6 s (about 60 ms per letter), the pause between strokes 0.08
  s. Rows that come onto the screen together or get their answers together start 0.13 s apart, the last one at most 0.65
  s after the first.

## First priority

| Where | What happens | Time |
| --- | --- | --- |
| A check opened | The amount is crossed out, "$… back" is written, then the line on the chart is drawn. The captions appear when the line reaches them, the hatching of the pool together with the dump. The linked wallets come last: the digits that differ are written again, the ring is drawn on their row, the line bends | 1.8 s, with the wallets once more |
| Asking | After "Check" the pen underlines the question in its field until the page opens | as long as the search takes |
| Loading | The pen writes what is being checked, "reading the pool", and a line grows. On the token screen it runs in the first empty box, on the other screens under the phrase. It slows down more and more, and only an answer takes it to its end | as long as the check takes; the phrase is written from 0.5 to 1.1 s, so that a quick answer does not cut it off |
| Choosing a scenario on the right | A ring is drawn on the new row, the line of the chart bends, the digits that differ are written again. The scale of the chart stays | 0.4 s |
| Amount ruler | Only the kind of the stroke changes when a threshold is crossed: underline, line, scribble. The only thing drawn right under the finger; the number and the line do not wait for it | 0.2 s, on the landing page 0.25–0.4 s |
| Black tags | When an own scenario is opened for the first time, a tag moves 6 px to the left and to the right once | 0.5 s |
| Sending an order | "sending", then "sent" with a tick. If a limit was hit, the order is crossed out with a cross and "not sent" is written | 0.6 s |
| News about a position | A line slides out under the header: the dot of the wallet is crossed out, the old amount too, the new one is written next to it. If a person is dragging or typing, the line waits | 0.9 s |

## Second priority

| Where | What happens | Time |
| --- | --- | --- |
| X post | The claims are crossed out in reading order, the answer is written next to them. The best shot for the video | 2 s |
| Wallet map | The circles appear in the order in which the wallets bought, then the pen rings the groups and crosses out the largest one. The amount is right at once. The only place where print moves: here the order is the information. Without a purchase time there are only rings and crosses | 1.2 s |
| "If they sell before you" | The wallets are crossed out one by one, the amount changes at the end | 0.5 s |
| Log after a purchase | The previous amount is crossed out, a ring is drawn around the new one | 0.6 s |
| Wallet table | The coins are printed as soon as they are read. With the quote of a coin the paper amount in its row is crossed out and the real one is written next to it. The total is written when all quotes are there; if everything comes at once, it begins 0.3 s before the table | 0.4 s a row |
| Trades of a month | The rings and ticks appear when the row comes onto the screen | 0.8 s |
| Past trade | What was lost is written where the pen has waited, the amount is crossed out | 0.9 s |
| "Facts" | The corrections are written on scrolling, a row expands in 0.18 s | 0.2–0.6 s |
| Tabs | The underline moves to the new tab | 0.16 s |
| Landing page | The upright of the "$" in "bye $1,980" is written last and goes on down the page as the price line. Scrolling draws it, the amount at its end is the one that the line has reached. The amount swings at every seller, the quote next to it is crossed out. Scrolling back runs everything in reverse: the line gets shorter, the correction and the stroke are erased. So these are CSS transitions and not `Writing` | led by the scroll; the first descent 0.6 s |

## Not allowed

- Running numbers: while an amount "counts up", the screen shows a wrong number. On the landing page the scroll leads
  the amount, which is not counting up.
- Blocks that fade in, flickering placeholders, spinners. An empty line is print: it stands still.
- A line that says how much is left. We do not know that, so it only shows that the check goes on.
- Bouncing cards, pulsing, transitions between pages.
- Blinking at every price change.

## How it is done

- **Words:** the text is in the page from the start, transparent until its last stroke. Over it `follow.ts` puts the
  strokes of the letters, `letters.ts` holds their lines and `hand.ts` their order and speed. The strokes exist only
  while the word is being written or erased. A word with a letter that the hand doesn't know, a word with less than 90
  ms and print inside a pen line open from left to right through `clip-path`.
- **One number, `--ink-p`,** goes from 0 (clean paper) to 1 (written). Everything is drawn from it, so writing can stop
  halfway and go back.
- **The first screen** has its strokes in the server HTML (`Hand` in `marks.tsx`): the pen doesn't wait for the scripts.
  Neither do the phrase of the wait and its line, up to the first answer.
- **The wait** is in `components/ink/wait.tsx`: `Blank` is an empty line, `Boxes` are the three of the token screen,
  `Line` is the one that grows. It gets the seconds that every part of the answer usually takes and, when there are
  several, the place where each of them ends. In the usual time it goes two thirds of the way, then slower and slower,
  but it does not stand still. An answer pulls it to its place in 0.12 s.
- **The phrase of the wait has a place of its own** in the heading and is erased there. The answer is written in its own
  place, at its own size.
- **The line of the chart and the rings on the map:** `stroke-dashoffset` with `pathLength="1"`.
- **Strokes stretched to the width of a word** (`Over`) and the tick are cut into short pieces that appear one after
  another, because with `non-scaling-stroke` the dashes are computed wrong. A slow piece is thicker than a fast one.
  There are 12 drawings of every kind.
- **The order** comes from a single wrapper, `Writing` from `components/ink/writing.tsx`: it starts when the answer
  changes (coin, amount, scenario) and is off while dragging. The screens have no timers or `@keyframes` of their own.
  `keep` is for an answer in parts: only what is new is written. `waits` marks a phrase that is no answer, so the answer
  after it is still new. `whenSeen` waits until a row is on the screen, `inTurn` puts rows that are already there one
  after another.
- **Landing page, the pen on scroll:** `Both` from `components/ink/scroll.tsx` writes on the way down and erases on the
  way back. These are CSS transitions and not `Writing`: the stroke times are `--ink-at` and `--ink-for`, erasing is
  twice as fast and has no queue.
- **The exception is the "Buy it anyway" tag on the landing page** (the owner's mockup): a cancellation returns it to
  the start, scrolling back lets it out to the line, 0.42 s each. The flight is `ti-fly` in `components/ink/motion.css`.
  If a person leads it there is no flight, the tag is under the finger at once.
- **No libraries:** CSS, `animate()` for the line of the wait and for letters that move, and one `IntersectionObserver`
  for scrolling.
- **Accessibility:** with `prefers-reduced-motion` everything is ready at once; a screen reader only gets the final
  amount.
