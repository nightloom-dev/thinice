// Puts the strokes of the pen over a handwritten word while it is written or erased. The text itself stays in the page,
// transparent until its last stroke: screen readers, copying and the finished look are those of the text. At rest there
// are no strokes: hundreds of them would slow down scrolling.
import { type Drawn, hand, type Spot, wide, writable } from './hand.ts';

/** Baseline of the font from the top of a line of text, in em (its hhea table). */
const ascent = 0.8;
/** made: the strokes, while there are any. */
const written = new WeakMap<Element, { says: string; made: Element[] }>();

const textOf = (el: Node): Text[] => [...el.childNodes].flatMap((node) => (node.nodeType === 3 ? [node as Text] : textOf(node)));
/** The pieces of the text: "back" is smaller than the amount before it. */
export const saysOf = (el: Element) => textOf(el).map(({ data }) => data).join('|') || (el.textContent ?? '');
/** The steps between 0 and 1 of `--ink-p` need a registered property. */
const able = () => typeof CSS !== 'undefined' && 'registerProperty' in CSS;
/** How much of the word is on the paper, from 0 to 1. */
export const inkOf = (el: Element) => (able() ? Number(getComputedStyle(el).getPropertyValue('--ink-p')) : 1);

/** A word before it was changed. ink: how much of it is on the paper, size: how big it was next to what it is now. */
export interface Before { says: string; ink: number; size: number }
/** Of the word's own time, the old letters are erased until one share of it, and the new ones are written from another. */
export const rewritten = new WeakMap<Element, Before & { until: number; from: number }>();
export const sizeOf = (el: Element) => (able() ? parseFloat(getComputedStyle(el).fontSize) : 1);
/** How many letters stay: only what is different is erased and written. A word that was only half written is written again. */
const stays = ({ says, ink, size }: Before, now: string[]) => {
  const olds = says.split('|');
  return now.map((piece, i) => {
    const old = olds[i] ?? '';
    let same = 0;
    while (same < old.length && old[same] === piece[same]) same++;
    return ink < 1 || size !== 1 ? 0 : same;
  });
};
export const newIn = (before: Before, now: string) => {
  const pieces = now.split('|'), kept = stays(before, pieces);
  return pieces.map((piece, i) => piece.slice(kept[i])).join('');
};

/** The animation that writes or erases the word now. */
const penOn = (el: Element) => el.getAnimations().find((move) => move.playState === 'running'
  && ((move as CSSTransition).transitionProperty === '--ink-p' || (move as CSSAnimation).animationName === 'ti-pen'));

/** Leaves the word as it is without the strokes: visible or not. */
function lift(el: Element) {
  runs.delete(el);
  written.get(el)?.made.splice(0).forEach((piece) => piece.remove());
}
function forget(el: HTMLElement) {
  lift(el);
  written.delete(el);
  delete el.dataset.hand;
  el.querySelectorAll('[data-print]').forEach((print) => print.removeAttribute('data-print'));
}

/** Decides how each new or changed word is written. */
function mark(el: HTMLElement) {
  const all = textOf(el), says = all.map(({ data }) => data).join('|');
  if (written.get(el)?.says === says) return;
  forget(el);
  const style = able() && !el.hasAttribute('data-ink-brief') ? getComputedStyle(el).fontFamily : '';
  const pieces = all.filter((node) => {
    const own = node.parentElement!;
    if (!style || own === el || getComputedStyle(own).fontFamily === style) return node.data.trim();
    own.setAttribute('data-print', '');
    return false;
  });
  written.set(el, { says, made: [] });
  // Erased to the last letter: there is a pen at work, but no text.
  el.dataset.hand = style && (writable(pieces.map(({ data }) => data)) || (!pieces.length && rewritten.has(el))) ? 'on' : 'wipe';
}

function make(tag: string, attributes: Record<string, string | number>, ...inside: Element[]) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag) as SVGElement;
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, String(value));
  el.append(...inside);
  return el;
}
const outlines = new Map<string, string>();
let shapes: Element | undefined;
/** Outlines are kept once for the whole page: everything inside a word is restyled on every frame of it. */
function outline({ name, shape }: Drawn) {
  const found = outlines.get(name);
  if (found) return found;
  if (!shapes) {
    shapes = make('svg', { width: 0, height: 0, style: 'position:absolute', 'aria-hidden': 'true' });
    document.body.append(shapes);
  }
  shapes.append(make('clipPath', { id: `ink-${name}` }, make('path', { d: shape })));
  outlines.set(name, `url(#ink-${name})`);
  return outlines.get(name)!;
}
interface Line { path: SVGElement; at: number; for: number; full: number; drawn?: number }
/** The animation of `--ink-p` on the word (motion.css, scroll.css) keeps the time, stops: see `hand`. */
interface Run { move: Animation; delay: number; ms: number; from: number; to: number; stops: number[]; lines: Line[] }
const runs = new Map<Element, Run[]>();
let frame = 0;

const share = (value: number) => Math.min(1, Math.max(0, value));
/** Touches only the strokes that have moved: from one number for all of them the browser would restyle the whole word. */
function step({ move, delay, ms, from, to, stops, lines }: Run) {
  const now = share((Number(move.currentTime) - delay) / ms) * (stops.length - 1), i = Math.min(Math.floor(now), stops.length - 2);
  const ink = from + (to - from) * (stops[i]! + (stops[i + 1]! - stops[i]!) * (now - i));
  for (const line of lines) {
    const [drawn, filled] = [share((ink - line.at) / line.for), share((ink - line.full) / 0.08)];
    if (line.drawn === drawn + filled) continue;
    line.drawn = drawn + filled;
    line.path.style.strokeDashoffset = String(1.01 * (1 - drawn));
    line.path.style.strokeWidth = `${68 + 60 * filled}px`;
  }
}
function tick() {
  runs.forEach((own) => own.forEach(step));
  frame = runs.size ? requestAnimationFrame(tick) : 0;
}

/** The same as `Hand` in marks.tsx, where the numbers are used by motion.css. */
const strokes = (letters: Drawn[]) => letters.flatMap((letter) => letter.strokes.map((line): Line => (
  { ...line, path: make('path', { d: line.d, pathLength: 1, 'clip-path': outline(letter), transform: `translate(${letter.x} ${letter.y})` }) }
)));

/** Only for text that is not where the drawing expects it: wrapped, or on the next line. A tilted word is never wrapped. */
function spotsOf(node: Text, start: Element): Spot[] | undefined {
  const { fontSize, whiteSpace } = getComputedStyle(node.parentElement!);
  if (whiteSpace === 'nowrap') return;
  const range = document.createRange(), em = parseFloat(fontSize), at = start.getBoundingClientRect();
  range.selectNodeContents(node);
  const lines = range.getClientRects(), [first] = lines;
  if (!first || (lines.length === 1 && Math.abs(first.left - at.left) < em * 0.3 && Math.abs(first.top + ascent * em - at.bottom) < em * 0.6)) return;
  const spots: Spot[] = [];
  let top = NaN;
  for (const { index } of node.data.matchAll(/\S+/g)) {
    range.setStart(node, index);
    range.setEnd(node, index + 1);
    const rect = range.getBoundingClientRect();
    if (Math.abs(rect.top - top) < em * 0.4) continue;
    top = rect.top;
    spots.push({ from: index, x: ((rect.left - at.left) / em) * 1000, y: ((top + ascent * em - at.bottom) / em) * 1000 });
  }
  return spots;
}

/** All writing to the page comes before all measuring. */
function draw(words: { el: HTMLElement; move: Animation }[]) {
  const started = words.map(({ el, move }) => {
    const pieces = textOf(el).filter((node) => node.data.trim() && !node.parentElement!.closest('[data-print]'));
    const { made } = written.get(el)!;
    const put = (parent: Element, next: Node | null) => {
      const start = document.createElement('i');
      start.className = 'ti-hand';
      start.setAttribute('aria-hidden', 'true');
      made.push(parent.insertBefore(start, next));
    };
    for (const node of pieces) put(node.parentElement!, node);
    if (!pieces.length) put(el, el.firstChild);
    return { el, move, pieces, made };
  });
  const measured = started.map((word) => ({ ...word,
    spots: word.pieces.map((node, i) => spotsOf(node, word.made[i]!)), sizes: word.pieces.map((node) => parseFloat(getComputedStyle(node.parentElement!).fontSize)) }));
  for (const { el, move, pieces, made, spots, sizes } of measured) {
    // Chrome says nothing about --ink-p in @keyframes: ti-pen goes from 0 to 1. A transition can start and end anywhere.
    const effect = move.effect as KeyframeEffect, [first, last] = effect.getKeyframes().map((frame) => frame['--ink-p']);
    const timing = effect.getComputedTiming(), delay = timing.delay!, ms = Number(timing.duration) || 1;
    const says = pieces.map(({ data }) => data), own: Run[] = [];
    const add = (texts: string[], places: (Spot[] | undefined)[], when: Pick<Run, 'delay' | 'ms' | 'from' | 'to'>, size = 1) => {
      const { words: drawn, stops } = hand(texts, { spots: places }), parts = drawn.map(strokes);
      made.forEach((start, i) => parts[i]?.length && start.append(make('svg', { viewBox: '0 -1000 1000 1000', style: `font-size:${size}em` }, ...parts[i].map(({ path }) => path))));
      own.push({ move, stops, lines: parts.flat(), ...when });
    };
    const turn = rewritten.get(el);
    if (!turn) add(says, spots, { delay, ms, from: Number(first ?? 0), to: Number(last ?? 1) });
    else {
      const olds = turn.says.split('|').filter((piece) => piece.trim());
      const kept = stays({ ...turn, says: olds.join('|') }, says).map((same, i) => (spots[i] ? 0 : same));
      // "back" stands behind the amount, so it has another place now: how far the old one is from here, in px.
      const was = says.map((_, i) => says.slice(0, i).reduce((sum, piece, k) => sum + ((wide(olds[k] ?? '') * turn.size - wide(piece)) / 1000) * sizes[k]!, 0));
      const rest = (pieces: string[], place: (i: number) => Spot[] | undefined) => [
        pieces.map((piece, i) => piece.slice(kept[i])), pieces.map((piece, i) => (kept[i] ? [{ from: 0, x: wide(piece.slice(0, kept[i])), y: 0 }] : place(i))),
      ] as const;
      // Beyond 1 every stroke is there.
      add(says.map((piece, i) => piece.slice(0, kept[i])), [], { delay, ms, from: 2, to: 2 });
      // The letters that go are erased where they stood, and as big as they were.
      if (writable(olds)) add(...rest(olds, (i) => (was[i] ? [{ from: 0, x: (was[i] / (sizes[i]! * turn.size)) * 1000, y: 0 }] : undefined)), { delay, ms: ms * turn.until, from: turn.ink, to: 0 }, turn.size);
      add(...rest(says, (i) => spots[i]), { delay: delay + ms * turn.from, ms: ms * (1 - turn.from) || 1, from: 0, to: 1 });
      // Those that stay move over.
      made.forEach((start, i) => {
        if (kept[i] && Math.round(was[i]!)) start.animate({ transform: [`translateX(${was[i]}px)`, 'none'] }, { delay, duration: ms * turn.until, easing: 'ease-in-out', fill: 'backwards' }).currentTime = move.currentTime;
      });
    }
    runs.set(el, own);
    own.forEach(step);
    frame ||= requestAnimationFrame(tick);
  }
}

/** The words in it and the word itself. */
const wordsOf = (root: Element) => [...(root.hasAttribute('data-ink') ? [root] : []), ...root.querySelectorAll('[data-ink]')]
  .filter((el): el is HTMLElement => (el as HTMLElement).dataset.ink === 'word');
/** The words that a change is about. The amount of the fall changes on every frame of a scroll and isn't one of them. */
const about = ({ type, target, addedNodes }: MutationRecord) => {
  const own = (target instanceof Element ? target : target.parentElement)?.closest<HTMLElement>('[data-ink="word"]');
  if (own) return [own];
  return (type === 'attributes' ? [target] : [...addedNodes]).flatMap((node) => (node instanceof Element ? wordsOf(node) : []));
};

/** Keeps the strokes in step with the text and the pen until it is called off. */
export function follow(root: HTMLElement) {
  const look = (words: Iterable<HTMLElement>, turned = false) => {
    // "set": React has put the strokes into the HTML itself.
    const mine = [...words].filter((el) => el.dataset.hand !== 'set');
    mine.forEach(mark);
    if (able()) {
      const moves = mine.map((el) => ({ el, move: el.dataset.hand === 'on' ? penOn(el) : undefined }));
      if (turned) mine.forEach(lift);
      draw(moves.flatMap(({ el, move }) => (move && !written.get(el)!.made.length ? [{ el, move }] : [])));
    }
    observer?.takeRecords();
  };
  /**
   * The pen has started, turned back halfway or finished. The events come before the first frame on which the word has
   * changed, and all of them before the frame is drawn: together they are measured once.
   */
  const turned = new Set<HTMLElement>();
  let next = 0;
  const turn = ({ target }: Event) => {
    const el = target as HTMLElement;
    if (!written.has(el)) return;
    turned.add(el);
    next ||= requestAnimationFrame(() => {
      next = 0;
      look(turned, true);
      turned.clear();
    });
  };
  const observer = typeof MutationObserver === 'undefined' ? undefined : new MutationObserver((changes) => {
    const words = new Set(changes.flatMap(about));
    if (words.size) look(words);
  });
  look(wordsOf(root));
  observer?.observe(root, { subtree: true, childList: true, characterData: true, attributeFilter: ['data-writing'] });
  for (const event of events) root.addEventListener(event, turn);
  return () => {
    observer?.disconnect();
    if (next) cancelAnimationFrame(next);
    for (const event of events) root.removeEventListener(event, turn);
    for (const el of wordsOf(root)) if (written.has(el)) forget(el);
  };
}
const events = ['transitionrun', 'transitionend', 'transitioncancel', 'animationend', 'animationcancel'] as const;
