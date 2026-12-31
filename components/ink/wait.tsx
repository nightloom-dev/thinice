'use client';
// What a screen shows before the answer: the page of the answer itself as a form, with empty lines in place of the numbers,
// and one line of the pen under what is being checked now.
import { type CSSProperties, type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { emsOf, gesture } from './hand.ts';
import { Pen, Pieces, useAttempt } from './marks.tsx';
import { cx, inPen, penText } from './pen.ts';
import { reducedMotion, Writing } from './writing.tsx';

/** How long the pen needs for the phrase in the CSS (.ti-busy in motion.css), with its delay. */
export const phraseMs = 1_100;
/** An answer pulls the line to its mark, then the line goes away. */
const pullMs = 120, leaveMs = 140;
/**
 * How far the line gets on its way to the next mark, by the time that this answer usually takes. Every stretch is slower than
 * the one before, but the line doesn't stand still: that would look like a check that has stopped. The mark itself is only for
 * an answer. The same as @keyframes ti-wait and --creep in motion.css.
 */
const way = [[0.25, 0.36], [1, 0.66], [4, 0.85], [16, 0.95]] as const;
const creep = 'cubic-bezier(.2, .45, .6, .8)';
const clip = (share: number) => `inset(-1em ${Number((100 - share * 100).toFixed(2))}% -1em -1em)`;

export interface Awaited {
  /** Seconds that each part of the answer usually takes. The line slows down by them, it promises nothing. */
  usual: number[];
  /** Where each part ends on the line, from 0 to 1. */
  marks?: number[];
  /** How many parts have come. All of them: the line has gone. */
  got: number;
}
/** Grows for the whole wait. The first part is in the CSS, so it grows before any script runs. */
export function Line({ usual, marks = [1], got }: Awaited) {
  const ref = useRef<SVGSVGElement>(null);
  // After "Try again" the wait starts anew.
  const [round, setRound] = useState({ got, first: got, n: 0 });
  if (round.got !== got) setRound({ got, first: got < round.got ? got : round.first, n: round.n + Number(got < round.got) });
  const at = (part: number) => (part > 0 ? marks[part - 1]! : 0);
  const seen = useRef(got);
  useLayoutEffect(() => {
    const [el, before] = [ref.current!, seen.current];
    seen.current = got;
    if (got <= before || !('animate' in el) || reducedMotion()) return;
    const now = getComputedStyle(el).clipPath, [served] = el.getAnimations();
    // A quick answer: the pen hasn't started. If more is awaited, that has the whole line, and it starts when the phrase does.
    const quick = / 100% /.test(now), from = quick ? 0 : at(got), pull = quick ? 0 : pullMs;
    const next = got < marks.length ? way.map(([times, share]) => ({ ms: times * usual[got]! * 1_000, to: from + share * (at(got + 1) - from) })) : [{ ms: leaveMs, to: 0 }];
    const duration = pull + next.at(-1)!.ms, easing = got < marks.length ? creep : 'linear';
    el.animate([
      ...(quick ? [] : [{ clipPath: now }]), { clipPath: clip(from), offset: pull / duration, easing },
      ...next.map(({ ms, to }) => ({ clipPath: clip(to), offset: (pull + ms) / duration, easing })),
    ], { duration, delay: quick && served ? Number(served.effect!.getTiming().delay) - Number(served.currentTime) : 0, fill: 'both' });
  }, [got]);
  const { box, strokes } = gesture('holds', useAttempt()), { first } = round;
  // It was all there from the start.
  if (first === marks.length) return null;
  return (
    <svg key={round.n} ref={ref} className="ti-mark ti-progress" data-got={got === marks.length ? 'all' : undefined} viewBox={box} preserveAspectRatio="none" aria-hidden="true"
      style={{ '--usual': `${usual[first] ?? 0}s`, '--from': `${at(first) * 100}%`, '--to': `${at(first + 1) * 100}%` } as CSSProperties}><Pieces of={strokes} /></svg>
  );
}

/**
 * An empty line of the form. A screen reader is told what is awaited, not how many lines are empty.
 * like: a usual value. The line is as wide as that, so that the words behind it stay when the value comes.
 */
export const Blank = ({ like, pen }: { like?: string; pen?: boolean }) => (
  <span className={cx('ti-blank', pen && 'ti-blank-pen')} data-like={like} aria-hidden="true">{like ? null : '\u00a0'}</span>
);

export interface Box { name: string; value?: number | string; /** Failed: there will be no value. */ none?: ReactNode; usual: number }
/** Written at its usual size, or smaller when the box is too narrow for it. `--n` is its width in em, see system.css. */
const Found = ({ children }: { children: string }) => <Pen size="value" style={{ '--n': (emsOf(children) + 0.05).toFixed(2) } as CSSProperties}>{children}</Pen>;

/**
 * What is checked one after another. The pen writes what was found, the line runs in the first empty box. A screen reader gets
 * a box once there is something in it.
 */
export function Boxes({ items, answer, still }: { items: Box[]; answer: string; still?: boolean }) {
  const at = items.findIndex(({ value, none }) => value === undefined && none === undefined);
  const now = at < 0 ? items.length : at;
  return (
    <Writing as="dl" className="ti-boxes print-text" keep still={still} answer={`${answer} ${items.map(({ value }) => value).join()}`}>
      {items.map(({ name, value, none, usual }, i) => (
        <div key={name} aria-hidden={(value === undefined && none === undefined) || undefined}>
          <dt>{name}</dt>
          <dd>
            <span className="ti-found">{value === undefined ? none : <Found>{typeof value === 'string' ? penText(value) : inPen(value)}</Found>}</span>
            {i <= now && <Line usual={[usual]} got={Number(i < now)} />}
          </dd>
        </div>
      ))}
    </Writing>
  );
}
