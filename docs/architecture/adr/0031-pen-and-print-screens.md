# ADR-0031: Print and pen

Accepted, 2026-12-23.

## Context

The screens were rebuilt on a new design system and mock-up. The mock-up has invented data, and part of it can't be
calculated from our sources.

## Options

1. Recolour the old screens: the new system has different blocks.
2. Use the compiled bundle of the design system: React with `window` globals and its own limits of 3% and 25%, which
   disagree with our verdict.
3. Port the system to TSX, take its CSS almost as it is, and build the screens on our data.

## Decision

Option 3. `docs/design/DESIGN.md` describes the screens, `docs/design/LATER.md` lists what has no data yet.

- Print is for other people's words and the user's amount. Pen is only for what we calculated or checked.
- One light theme and no alarm colour. The state is a gesture of the pen: underlined, crossed out, scribbled over. There
  is always text next to it, and the strokes are hidden from screen readers.
- The gestures use the limits of the verdict. A tick appears only with `solid`.
- Only the pen moves, once per answer. With `prefers-reduced-motion` everything is there at once.
- What isn't known is "Not checked", never a zero or a dash.
- On the chart only the sales the user placed, and a fall of SUI, move the price. The caption says that this is not a
  forecast.

## Consequences

- CSS is in `components/ink/`. The fonts, Besley and Nanum Pen Script (SIL OFL 1.1), are in `public/fonts/`, with TTF
  copies for `next/og`, which can't read woff2.
- "Watching" and "Since you bought" compare snapshots in `localStorage` while the page is open. Nothing runs in the
  background.
