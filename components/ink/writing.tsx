'use client';
// A stroke is an element with `data-ink`; motion.css draws it, and follow.ts puts the strokes of the letters over a word.
// A `<path>` needs `pathLength={1}`, and with the class `ti-stroke` also a 1:1 SVG scale: non-scaling-stroke measures
// length in screen pixels.
// Don't nest wrappers, except in one that is itself waiting (`answer={null}`).
// `data-ink-whole`: the strokes inside are one gesture; a number in it is its time in ms.
// `data-ink-on`: starts when that share (0-1) of the `line` is drawn.
// `data-ink-once`: with `keep` the pen doesn't come back to it, a later change shows at once.
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { useServed } from '../use-served';
import { type Before, follow, inkOf, newIn, rewritten, saysOf, sizeOf } from './follow.ts';

type Ink = 'word' | 'strike' | 'ring' | 'line' | 'dot' | 'slide';

const pause = 80;
const strokeMs = { strike: 200, ring: 300, line: 1000, dot: 1000, slide: 180 };
/** A caption next to the line: it must not hold the line up. */
const noteMs = 320;
const wordMs = (text: string) => Math.min(600, Math.max(200, text.trim().length * 60));
/** In less time than this the strokes of the letters can't be seen: the word is opened from left to right. */
const briefMs = 90;
/** Rows that come onto the screen together are written one after another, but the last one doesn't wait longer than this. */
const rowMs = 130, rowsMs = 650;
/** Everything that is not true any more is erased together, right before the first new word: the place never stays empty. */
const eraseMs = 140;

type Inked = HTMLElement | SVGElement;
const inksOf = (root: HTMLElement) => [...root.querySelectorAll<Inked>('[data-ink]')];

/** old: the words that say something else now, with what was on the paper. startMs: when the pen is free. */
function plan(inks: Inked[], budgetMs: number, afterMs: number, old = new Map<Inked, Before>(), startMs = 0) {
  const dots = inks.filter((el) => el.dataset.ink === 'dot').length;
  const all = inks.map((el) => {
    const ink = el.dataset.ink as Ink, was = old.get(el);
    const whole = ink === 'dot' ? ink : el.closest<HTMLElement>('[data-ink-whole]');
    const own = whole === 'dot' ? 0 : Number(whole?.dataset.inkWhole);
    const text = was ? newIn(was, saysOf(el)) : el.textContent ?? '';
    const ms = own || (ink === 'word' ? wordMs(text) : strokeMs[ink]);
    const parts = whole === 'dot' ? dots : whole?.querySelectorAll('[data-ink]').length ?? 1;
    return { el, ink, was, whole, on: el.dataset.inkOn, order: Number(el.dataset.inkOrder) || 0, at: 0, ms: was && !text.trim() ? 0 : ms / parts };
  });
  const marks = all.filter(({ on, ms }) => on === undefined && ms);
  marks.sort((a, b) => Number(b.whole === 'dot') - Number(a.whole === 'dot') || a.order - b.order);
  let total = Math.max(startMs, old.size && marks[0]?.ink === 'word' ? eraseMs : 0);
  marks.forEach((mark, i) => {
    if (i && !(mark.whole && mark.whole === marks[i - 1]!.whole)) total += pause;
    mark.at = total;
    total += mark.ms;
  });
  const line = marks.find(({ ink }) => ink === 'line') ?? { at: 0, ms: 0 };
  for (const mark of all) {
    if (mark.on === undefined) continue;
    mark.at = line.at + Number(mark.on) * line.ms;
    mark.ms = mark.ink === 'word' ? noteMs : strokeMs.strike;
    total = Math.max(total, mark.at + mark.ms);
  }
  const eraseAt = Math.max(0, (marks.find(({ ink }) => ink === 'word')?.at ?? 0) - eraseMs);
  if (old.size) total = Math.max(total, eraseAt + eraseMs);
  const scale = Math.min(1, budgetMs / total);
  const turns = all.map(({ el, ink, was, at, ms }) => {
    if (ink === 'word' && ms && ms * scale < briefMs) el.setAttribute('data-ink-brief', '');
    else el.removeAttribute('data-ink-brief');
    // The old letters go together, the new ones wait for their turn: both are one pass of the pen.
    const from = was ? eraseAt : at, to = ms ? at + ms : eraseAt + eraseMs;
    if (was) rewritten.set(el, { ...was, until: eraseMs / (to - from), from: ms ? (at - from) / (to - from) : 1 });
    else rewritten.delete(el);
    const [start, long] = [Math.round(afterMs + from * scale), Math.round((to - from) * scale)];
    el.style.setProperty('--ink-at', `${start}ms`);
    el.style.setProperty('--ink-for', `${long}ms`);
    return { el, from: start, to: start + long };
  });
  return { total: afterMs + total * scale, turns };
}

const waiting = new Map<Element, (afterMs: number) => void>();
let observer: IntersectionObserver | undefined;
function watch(root: HTMLElement, start: (afterMs: number) => void) {
  observer ??= new IntersectionObserver((entries) => {
    const seen = entries.flatMap(({ isIntersecting, target }) => (isIntersecting && waiting.get(target)) || []);
    seen.forEach((write, i) => write(i * Math.min(rowMs, rowsMs / seen.length)));
  });
  waiting.set(root, start);
  observer.observe(root);
}
function unwatch(root: HTMLElement) {
  if (waiting.delete(root)) observer?.unobserve(root);
}

let nextAt = 0;
/** How long this row waits for the ones before it. Their answers can come together or one by one. */
function turn() {
  const now = Date.now(), lateMs = Math.min(rowsMs, Math.max(0, nextAt - now));
  nextAt = now + lateMs + rowMs;
  return lateMs;
}

function until(ms: number, done: () => void) {
  const end = () => {
    cancel();
    done();
  };
  const cancel = () => {
    clearTimeout(timer);
    document.removeEventListener('pointerdown', end, true);
    document.removeEventListener('keydown', end, true);
  };
  const timer = setTimeout(end, ms);
  document.addEventListener('pointerdown', end, true);
  document.addEventListener('keydown', end, true);
  return cancel;
}

function write(root: HTMLElement, { budgetMs, afterMs, cssMs, whenSeen, inTurn, onStart, onDone }: {
  budgetMs: number; afterMs: number; cssMs?: number; whenSeen: boolean; inTurn: boolean; onStart: () => void; onDone: () => void;
}) {
  const total = cssMs ?? plan(inksOf(root), budgetMs, afterMs).total;
  let cancel = () => {}, leave = () => {};
  const stop = () => {
    cancel();
    unwatch(root);
    root.removeAttribute('data-writing');
    leave();
  };
  const start = (lateMs = 0) => {
    unwatch(root);
    onStart();
    root.style.setProperty('--ink-row', `${Math.round(lateMs)}ms`);
    root.setAttribute('data-writing', 'on');
    // With a margin, because the animation starts on the next frame.
    cancel = until(lateMs + total + 100, () => {
      stop();
      onDone();
    });
  };
  // Forces a layout without the animation, otherwise it won't restart on the same elements.
  void root.offsetWidth;
  if (whenSeen) {
    root.setAttribute('data-writing', 'wait');
    watch(root, start);
  } else start(inTurn ? turn() : 0);
  leave = follow(root);
  return stop;
}

/** What is on the paper or on its way there: how it looks, how big it is and when the pen writes it. */
type Paper = Map<Inked, { look: string; size: number; from: number; to: number }>;
const lookOf = (el: Inked) => (el.hasAttribute('data-ink-once') ? 'once' : el.dataset.ink === 'word' ? saysOf(el) : el.getAttribute('data-how') ?? el.getAttribute('d') ?? '');
function keepAll(root: HTMLElement, paper: Paper) {
  paper.clear();
  for (const el of inksOf(root)) paper.set(el, { look: lookOf(el), size: sizeOf(el), from: 0, to: 0 });
}

/**
 * Writes only what is new on the paper. What stays is not touched, a stroke that is being drawn goes on, a word that has
 * changed is erased first. Returns undefined if there is nothing to write.
 */
function amend(root: HTMLElement, paper: Paper, { budgetMs, afterMs, cssMs }: { budgetMs: number; afterMs: number; cssMs?: number }) {
  const now = Date.now(), writing = root.hasAttribute('data-writing');
  const next: Paper = new Map(), old = new Map<Inked, Before>(), due: Inked[] = [];
  // The first screen: the server's HTML has started already.
  const started = writing && !paper.size && cssMs !== undefined;
  let busy = 0;
  for (const el of inksOf(root)) {
    const was = paper.get(el), look = lookOf(el);
    if (started) next.set(el, { look, size: sizeOf(el), from: now, to: now + cssMs });
    else if (was && was.look === look && (!writing || was.from <= now)) {
      next.set(el, was);
      if (!writing) el.setAttribute('data-ink-kept', '');
      else busy = Math.max(busy, was.to - now);
    } else {
      // Not on the paper yet, or half erased and half written: neither text is worth keeping.
      const none = !was?.look || el.dataset.ink !== 'word' || (writing && (was.from > now || (was.to > now && rewritten.has(el))));
      const ink = none ? 0 : inkOf(el), size = sizeOf(el);
      if (ink) old.set(el, { says: was!.look, ink, size: was!.size / size });
      if (look || ink) due.push(el);
      next.set(el, { look, size, from: now, to: now });
    }
  }
  paper.clear();
  next.forEach((one, el) => paper.set(el, one));
  if (!due.length) return started ? cssMs : busy || undefined;
  // Without the animation for one layout, otherwise it won't start again on the same elements.
  for (const el of due) el.setAttribute('data-ink-kept', '');
  let total = cssMs;
  if (total === undefined) {
    const planned = plan(due, budgetMs, afterMs, old, busy && busy + pause);
    for (const { el, from, to } of planned.turns) paper.set(el, { ...paper.get(el)!, from: now + from, to: now + to });
    total = planned.total;
  } else {
    for (const el of due) {
      paper.set(el, { ...paper.get(el)!, to: now + total });
      // The times are in the CSS, and the pen may have written here before.
      el.style.removeProperty('--ink-at');
      el.style.removeProperty('--ink-for');
      rewritten.delete(el);
    }
  }
  void root.offsetWidth;
  root.setAttribute('data-writing', 'on');
  for (const el of due) el.removeAttribute('data-ink-kept');
  return Math.max(total, busy);
}

/** With cssMs the stroke's time also comes from the CSS. */
function redraw(root: HTMLElement, el: HTMLElement | SVGElement, cssMs?: number) {
  el.style.setProperty('--ink-at', '0ms');
  if (cssMs === undefined) el.style.setProperty('--ink-for', `${strokeMs.strike}ms`);
  void root.offsetWidth;
  el.setAttribute('data-ink-now', '');
  const stop = () => {
    clearTimeout(timer);
    el.removeAttribute('data-ink-now');
  };
  const timer = setTimeout(stop, (cssMs ?? strokeMs.strike) + 100);
  return stop;
}

export const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const shown = new Set<string>();

export function useNudge<T extends HTMLElement>(on: boolean) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!on || !el || shown.has('nudge')) return;
    shown.add('nudge');
    if (reducedMotion()) return;
    el.setAttribute('data-nudge', '');
    until(600, () => el.removeAttribute('data-nudge'));
  }, [on]);
  return ref;
}

export function Writing({ as: As = 'div', answer, waits = false, keep = false, still = false, budgetMs = Infinity, afterMs = 0, cssMs, whenSeen = false, inTurn = false, onDone, className, children }: {
  as?: 'div' | 'header' | 'span' | 'p' | 'section' | 'ul' | 'li' | 'tbody' | 'tr' | 'dl';
  /**
   * Two wrappers need different keys, otherwise the second one takes the answer
   * for already shown. null: still loading.
   */
  answer: string | null;
  /** The pen writes what is awaited. That is no answer: it is written every time, and it doesn't make the answer after it new. */
  waits?: boolean;
  /** For an answer that comes in parts: what is on the paper stays, only the difference is written. */
  keep?: boolean;
  still?: boolean;
  budgetMs?: number;
  /** Not part of the budget. */
  afterMs?: number;
  /** The total time when the CSS sets the stroke times, so that the server's HTML can already animate. */
  cssMs?: number;
  whenSeen?: boolean;
  /** One row of a list that is on the screen: after the rows before it, wherever they are. */
  inTurn?: boolean;
  onDone?: () => void;
  className?: string; children: ReactNode;
}) {
  const root = useRef<HTMLElement>(null);
  const run = useRef<{ answer: string; waits: boolean; done: boolean }>(null);
  /** With `keep`: pause leaves the strokes as they are, for the next ones. */
  const pen = useRef<{ paper: Paper; pause?: () => void; stop?: () => void }>({ paper: new Map() });
  const live = useRef<{ kind?: string; stop?: () => void }>({});
  // Drawings inside measure their width in a layout effect and re-render, so turns are given on the next pass.
  const [measured, setMeasured] = useState(false);
  // Words from the server's HTML are already visible: rewriting them would flicker.
  const [served] = useState(useServed());
  // Only the first one: later the attribute belongs to the pen.
  const [writes] = useState(served && cssMs !== undefined && !whenSeen);
  useLayoutEffect(() => {
    const seen = () => !whenSeen || root.current!.getBoundingClientRect().top < window.innerHeight;
    if (served && answer !== null && !waits && !writes && seen()) shown.add(answer);
    setMeasured(true);
    const { current } = pen;
    return () => {
      current.stop?.();
      current.paper.clear();
    };
  }, []);
  // A layout effect: a ready answer must not flash before it is written.
  useLayoutEffect(() => {
    // After the wait an answer already shown is not written again.
    const { paper, stop } = pen.current;
    if (!measured || answer === null) {
      if (measured) stop?.();
      paper.clear();
      return void (run.current = null);
    }
    const before = run.current;
    // Fast Refresh removes and re-adds the effect midway, so an unfinished answer is written again.
    const fresh = before && before.waits === waits ? before.answer !== answer || !before.done : waits || !shown.has(answer);
    const instant = still || reducedMotion() || (whenSeen && typeof IntersectionObserver === 'undefined') || !root.current!.querySelector('[data-ink]');
    const now = run.current = { answer, waits, done: !fresh || instant };
    const finish = () => {
      now.done = true;
      onDone?.();
    };
    const start = () => { if (!waits) shown.add(answer); };
    if (now.done) {
      stop?.();
      if (keep) keepAll(root.current!, paper);
      start();
      return finish();
    }
    live.current.stop?.();
    if (!keep) return write(root.current!, { budgetMs, afterMs, cssMs, whenSeen, inTurn, onStart: start, onDone: finish });
    start();
    const el = root.current!, total = amend(el, paper, { budgetMs, afterMs, cssMs });
    if (total === undefined) return finish();
    // The strokes of a word that goes on are put back as far as it is written.
    pen.current.pause?.();
    const leave = follow(el);
    const cancel = until(total + 100, () => {
      pen.current.stop!();
      finish();
    });
    pen.current.pause = () => {
      cancel();
      leave();
    };
    pen.current.stop = () => {
      pen.current.pause?.();
      pen.current.stop = pen.current.pause = undefined;
      el.removeAttribute('data-writing');
    };
    // The other props are read at the start and must not trigger a rewrite.
  }, [answer, waits, still, measured]);
  // Without cleanup: the next move of the finger with the same stroke must not interrupt it.
  useLayoutEffect(() => {
    const el = root.current!.querySelector<SVGElement>('[data-ink-live]');
    const { kind: before, stop } = live.current;
    const kind = live.current.kind = el?.dataset.inkLive;
    if (!el || !before || kind === before) return;
    stop?.();
    if (still && !reducedMotion()) live.current.stop = redraw(root.current!, el, cssMs);
  });
  return <As ref={(el: HTMLElement | null) => { root.current = el; }} className={className} data-writing={writes ? 'on' : undefined}>{children}</As>;
}
