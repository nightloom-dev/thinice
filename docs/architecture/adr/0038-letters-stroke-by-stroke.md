# ADR-0038: The pen writes letters stroke by stroke

Accepted, 2026-12-27.

## Context

Handwritten words opened from left to right behind a mask, and a scribble was the same drawing everywhere. It looked
like a curtain and not like a pen. The owner compared several ways to draw it and chose the hand, for the whole site.

A font holds the outlines of its letters and not the way of the pen. Words change with every answer, so they can't be
drawn in advance.

## Options

1. Keep the mask and only make its edge look better: cheap, still not writing.
2. A handwriting library or a video: a dependency, and a fixed text.
3. Centre lines for every letter of the font, drawn inside its outline.

## Decision

Option 3.

- `components/ink/letters.ts` holds 87 characters of Nanum Pen Script: the width, the outline and the centre lines in
  the order of writing. The lines come from the skeleton of each outline. The file is derived from the font, so it stays
  under the licence of the font, SIL OFL 1.1 (`public/fonts/OFL.txt`).
- `hand.ts` turns a text into strokes with their times. It has no DOM, so the server uses it too.
- `follow.ts` lays the strokes over the real text while `--ink-p` moves, and takes them away afterwards. The text stays
  in the page for screen readers, copying and tests.
- A letter that is not in the list makes its word open from left to right, as before.
- On every frame the script changes only the strokes that have moved. The first version computed all of them in CSS from
  the one number. On a slow processor that restyled the whole word on every frame.

## Consequences

- After a change of the pen font the lines must be taken again. `tests/web/hand.test.ts` compares the widths and the
  outlines with the font file and fails.
- Scrolling the landing page costs more than with the mask. On a processor slowed down 4 times a 4 s scroll of the whole
  page showed about 124 frames instead of 196. At full speed there was no difference.
- It needs `@property` and `color-mix`. Without `@property` the words are not written, they are in place at once. Only
  Chromium was checked.
