'use client';
// Without `data-both` everything is in place: that is how the server's HTML arrives and how it stays with
// prefers-reduced-motion. Don't set it inside `Writing`.
import { type ReactNode, type RefObject, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { follow } from './follow.ts';
import { reducedMotion } from './writing';

let gauge: HTMLElement | undefined;
/** On a phone innerHeight changes while the browser bar slides away, and everything based on it jumps. */
export function high() {
  if (!gauge) {
    gauge = document.createElement('i');
    gauge.className = 'ti-gauge';
    document.body.appendChild(gauge);
  }
  return gauge.offsetHeight || window.innerHeight;
}

export function useScroll(draw: (now: number) => void) {
  const last = useRef(draw), ask = useRef(() => {});
  useLayoutEffect(() => { last.current = draw; });
  // A layout effect: React runs useEffect cleanup in a separate task, and a frame could fire without the DOM.
  useLayoutEffect(() => {
    let frame = 0;
    const next = ask.current = () => {
      frame ||= requestAnimationFrame((now) => {
        frame = 0;
        last.current(now);
      });
    };
    next();
    window.addEventListener('scroll', next, { passive: true });
    window.addEventListener('resize', next);
    document.fonts?.addEventListener('loadingdone', next);
    return () => {
      ask.current = () => {};
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', next);
      window.removeEventListener('resize', next);
      document.fonts?.removeEventListener('loadingdone', next);
    };
  }, []);
  return useCallback(() => ask.current(), []);
}

/** For words that are written and erased by scrolling. */
export function useHand(ref: RefObject<HTMLElement | null>, on: boolean) {
  useLayoutEffect(() => (on && !reducedMotion() ? follow(ref.current!) : undefined), [ref, on]);
}

/** Only inside a written `data-both`. */
export function useAnew(ref: RefObject<HTMLElement | null>, says?: string | number | boolean) {
  const before = useRef(says);
  // A layout effect: the new word must not flash fully written.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || before.current === says) return;
    before.current = says;
    el.setAttribute('data-anew', '');
    // Forces a layout without the word, otherwise the transition has nothing to start from.
    void el.offsetWidth;
    el.removeAttribute('data-anew');
  }, [ref, says]);
}

export function Both({ as: As = 'div', at = 0.92, part = 1, says, className, children }: {
  as?: 'div' | 'section' | 'h2' | 'p' | 'blockquote' | 'ul' | 'li' | 'span';
  at?: number;
  part?: number;
  says?: string | number | boolean;
  className?: string; children: ReactNode;
}) {
  const root = useRef<HTMLElement>(null);
  const [state, setState] = useState<'on' | 'off'>();
  useHand(root, state !== undefined);
  useAnew(root, says);
  useScroll(() => {
    if (reducedMotion()) return;
    const { top, height } = root.current!.getBoundingClientRect(), tall = high();
    // The last line of the page stops at the window's edge, which moves with the
    // browser bar: innerHeight is right here.
    const line = at < 1 ? tall * at : window.innerHeight + 1;
    setState(top + Math.min(height * part, tall * 0.4) < line ? 'on' : 'off');
  });
  return <As ref={(el: HTMLElement | null) => { root.current = el; }} className={className} data-both={state}>{children}</As>;
}
