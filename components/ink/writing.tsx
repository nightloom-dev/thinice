'use client';
// A stroke is an element with `data-ink`; motion.css draws it, and follow.ts puts the strokes of the letters over a word.
// A `<path>` needs `pathLength={1}`, and with the class `ti-stroke` also a 1:1 SVG scale: non-scaling-stroke measures
// length in screen pixels.
// Don't nest wrappers, except in one that is itself waiting (`answer={null}`).
// `data-ink-whole`: the strokes inside are one gesture; a number in it is its time in ms.
// `data-ink-on`: starts when that share (0-1) of the `line` is drawn.
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { useServed } from '../use-served';
import { follow } from './follow.ts';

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

function plan(root: HTMLElement, budgetMs: number, afterMs: number) {
  const inks = [...root.querySelectorAll<HTMLElement | SVGElement>('[data-ink]')];
  const dots = inks.filter((el) => el.dataset.ink === 'dot').length;
  const all = inks.map((el) => {
    const ink = el.dataset.ink as Ink;
    const whole = ink === 'dot' ? ink : el.closest<HTMLElement>('[data-ink-whole]');
    const own = whole === 'dot' ? 0 : Number(whole?.dataset.inkWhole);
    const ms = own || (ink === 'word' ? wordMs(el.textContent ?? '') : strokeMs[ink]);
    const parts = whole === 'dot' ? dots : whole?.querySelectorAll('[data-ink]').length ?? 1;
    return { el, ink, whole, on: el.dataset.inkOn, order: Number(el.dataset.inkOrder) || 0, at: 0, ms: ms / parts };
  });
  const marks = all.filter(({ on }) => on === undefined);
  marks.sort((a, b) => Number(b.whole === 'dot') - Number(a.whole === 'dot') || a.order - b.order);
  let total = 0;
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
  const scale = Math.min(1, budgetMs / total);
  for (const { el, ink, at, ms } of all) {
    if (ink === 'word' && ms * scale < briefMs) el.setAttribute('data-ink-brief', '');
    else el.removeAttribute('data-ink-brief');
    el.style.setProperty('--ink-at', `${Math.round(afterMs + at * scale)}ms`);
    el.style.setProperty('--ink-for', `${Math.round(ms * scale)}ms`);
  }
  return afterMs + total * scale;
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

function write(root: HTMLElement, { budgetMs, afterMs, cssMs, whenSeen, onStart, onDone }: {
  budgetMs: number; afterMs: number; cssMs?: number; whenSeen: boolean; onStart: () => void; onDone: () => void;
}) {
  const total = cssMs ?? plan(root, budgetMs, afterMs);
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
  } else start();
  leave = follow(root);
  return stop;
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

export function Writing({ as: As = 'div', answer, still = false, budgetMs = Infinity, afterMs = 0, cssMs, whenSeen = false, onDone, className, children }: {
  as?: 'div' | 'header' | 'span' | 'p' | 'section' | 'ul' | 'li' | 'tbody' | 'tr';
  /**
   * Two wrappers need different keys, otherwise the second one takes the answer
   * for already shown. null: still loading.
   */
  answer: string | null;
  still?: boolean;
  budgetMs?: number;
  /** Not part of the budget. */
  afterMs?: number;
  /** The total time when the CSS sets the stroke times, so that the server's HTML can already animate. */
  cssMs?: number;
  whenSeen?: boolean;
  onDone?: () => void;
  className?: string; children: ReactNode;
}) {
  const root = useRef<HTMLElement>(null);
  const run = useRef<{ answer: string; done: boolean }>(null);
  const live = useRef<{ kind?: string; stop?: () => void }>({});
  // Drawings inside measure their width in a layout effect and re-render, so turns are given on the next pass.
  const [measured, setMeasured] = useState(false);
  // Words from the server's HTML are already visible: rewriting them would flicker.
  const [served] = useState(useServed());
  const writes = served && cssMs !== undefined && !whenSeen;
  useLayoutEffect(() => {
    const seen = () => !whenSeen || root.current!.getBoundingClientRect().top < window.innerHeight;
    if (served && answer !== null && !writes && seen()) shown.add(answer);
    setMeasured(true);
  }, []);
  // A layout effect: a ready answer must not flash before it is written.
  useLayoutEffect(() => {
    // After the wait an answer already shown is not written again.
    if (!measured || answer === null) return void (run.current = null);
    const before = run.current;
    // Fast Refresh removes and re-adds the effect midway, so an unfinished answer is written again.
    const fresh = before ? before.answer !== answer || !before.done : !shown.has(answer);
    const instant = still || reducedMotion() || (whenSeen && typeof IntersectionObserver === 'undefined') || !root.current!.querySelector('[data-ink]');
    const now = run.current = { answer, done: !fresh || instant };
    const finish = () => {
      now.done = true;
      onDone?.();
    };
    if (now.done) {
      shown.add(answer);
      return finish();
    }
    live.current.stop?.();
    return write(root.current!, { budgetMs, afterMs, cssMs, whenSeen, onStart: () => shown.add(answer), onDone: finish });
    // The other props are read at the start and must not trigger a rewrite.
  }, [answer, still, measured]);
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
