import { readFileSync } from 'node:fs';
import { type ComponentProps, type ReactNode, startTransition, useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Pen, Struck } from '../../components/ink/marks.tsx';
import { Both, useAnew, useScroll } from '../../components/ink/scroll.tsx';
import { browser, El } from './dom.ts';

const tab = browser();
/** The real one, as the React scheduler has it: inside a test setImmediate is already fake. */
const realImmediate = setImmediate;
/**
 * An 800 px window: with the browser bar `innerHeight` is smaller while the 100vh gauge stays. A block of height
 * `tall` lies at `y` from the top of the page.
 */
let scrollY = 0, y = 2000, tall = 100;
let events: EventTarget, fonts: EventTarget;
const opened: (() => void)[] = [];

beforeEach(() => {
  [scrollY, y, tall] = [0, 2000, 100];
  events = new EventTarget();
  fonts = new EventTarget();
  Object.assign(tab.doc, { fonts });
  Object.assign(window, { addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events) });
  vi.stubGlobal('requestAnimationFrame', (draw: FrameRequestCallback) => setTimeout(() => draw(performance.now()), 16));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  vi.spyOn(El.prototype, 'getBoundingClientRect').mockImplementation(() => ({ top: y - scrollY, height: tall }));
  Object.defineProperty(El.prototype, 'offsetHeight', { configurable: true, get: () => 800 });
});
afterEach(() => {
  for (const close of opened.splice(0)) close();
  vi.restoreAllMocks();
});

const frame = () => flushSync(() => { vi.advanceTimersByTime(16); });
const scrollTo = (to: number) => {
  scrollY = to;
  events.dispatchEvent(new Event('scroll'));
  frame();
};
function mount(first: ReactNode) {
  const box = tab.doc.createElement('div'), root = createRoot(box as unknown as Element);
  const show = (ui: ReactNode) => flushSync(() => root.render(ui));
  const close = () => flushSync(() => root.unmount());
  show(first);
  opened.push(close);
  /**
   * Like a Next transition: the commit is its own task, the useEffect cleanup is another one after the frame. This
   * waits only for the commit.
   */
  const leave = async () => {
    startTransition(() => root.render(null));
    while (box.childNodes.length) await new Promise((done) => realImmediate(done));
  };
  return { box, show, close, leave };
}
function both(props: Partial<ComponentProps<typeof Both>> = {}) {
  const { box } = mount(<Both {...props}><Struck state="cracks">$2,000</Struck> <Pen>$707 back</Pen></Both>);
  return () => box.childNodes[0]!.attrs['data-both'];
}

test('Both: server HTML without state shows everything; the tag and the class are its own', () => {
  expect(renderToStaticMarkup(<Both as="h2" className="big">You’re rich <Pen>on paper</Pen></Both>))
    .toBe('<h2 class="big">You’re rich <span class="ti-pen pen-note" data-ink="word">on paper</span></h2>');
});

test('Both: once the whole block reaches 0.92 of the window it is written, scrolling back erases it', () => {
  const state = both();
  expect(state()).toBeUndefined();
  frame();
  expect(state()).toBe('off');
  // The bottom of the block is at 2100 px of the page, the line is at 736 px of the window.
  scrollTo(2100 - 736);
  expect(state()).toBe('off');
  scrollTo(2100 - 735);
  expect(state()).toBe('on');
  scrollTo(5000);
  expect(state()).toBe('on');
  scrollTo(2100 - 736);
  expect(state()).toBe('off');
});

test('Both: at and part move the moment, 0.4 of the window is enough for a tall block', () => {
  const state = both({ at: 0.5, part: 0.5 });
  scrollTo(2050 - 400);
  expect(state()).toBe('off');
  scrollTo(2050 - 399);
  expect(state()).toBe('on');
  tall = 3000;
  scrollTo(2320 - 400);
  expect(state()).toBe('off');
  scrollTo(2320 - 399);
  expect(state()).toBe('on');
});

test('Both: at={1} is the end of the page at the bottom of the window, even with the browser bar on screen', () => {
  const state = both({ at: 1 });
  Object.assign(window, { innerHeight: 700 });
  scrollTo(2100 - 702);
  expect(state()).toBe('off');
  scrollTo(2100 - 700);
  expect(state()).toBe('on');
});

test('Both: prefers-reduced-motion, always visible', () => {
  tab.reduced = true;
  const state = both();
  for (const to of [0, 1500, 0]) {
    scrollTo(to);
    expect(state()).toBeUndefined();
  }
});

test('high: the browser bar went away, the height is the same, the page has a single gauge', async () => {
  vi.resetModules();   // the module has one gauge for its whole lifetime
  const { high } = await import('../../components/ink/scroll.tsx');
  const before = high();
  Object.assign(window, { innerHeight: 700 });
  expect([before, high(), tab.doc.body.childNodes.length]).toEqual([800, 800, 1]);
  expect(readFileSync('components/ink/scroll.css', 'utf8')).toMatch(/^\.ti-gauge \{ position: fixed;.* height: 100vh; visibility: hidden; \}$/m);
});

test('useScroll: at most once per frame, on scroll, window size, fonts and on request; it calls the latest draw', () => {
  const [first, second] = [vi.fn(), vi.fn()];
  let ask = () => {};
  const Part = ({ draw }: { draw: () => void }) => { ask = useScroll(draw); return null; };
  const page = mount(<Part draw={first} />);
  frame();
  expect(first).toHaveBeenCalledTimes(1);
  page.show(<Part draw={second} />);
  for (const wake of [() => events.dispatchEvent(new Event('scroll')), () => events.dispatchEvent(new Event('resize')), () => fonts.dispatchEvent(new Event('loadingdone')), () => ask()]) {
    second.mockClear();
    wake();
    wake();
    expect(second).not.toHaveBeenCalled();
    frame();
    frame();
    expect(second).toHaveBeenCalledTimes(1);
  }
  expect(first).toHaveBeenCalledTimes(1);
});

test('useScroll: leaving the page removes the listeners and cancels a started frame', () => {
  const added = [window, fonts].map((target) => vi.spyOn(target, 'addEventListener')), removed = [window, fonts].map((target) => vi.spyOn(target, 'removeEventListener'));
  const calls = (spies: typeof added) => spies.flatMap((spy) => spy.mock.calls.map(([type, listener]) => [type, listener]));
  const draw = vi.fn();
  let ask = () => {};
  const Part = () => { ask = useScroll(draw); return null; };
  const page = mount(<Part />);
  expect(calls(added).map(([type]) => type)).toEqual(['scroll', 'resize', 'loadingdone']);
  page.close();
  expect(calls(removed)).toEqual(calls(added));
  ask();
  vi.runAllTimers();
  expect(draw).not.toHaveBeenCalled();
});

test('useScroll: going to another page cancels the frame together with its DOM, not in the next task', async () => {
  const late = vi.fn();
  const Page = () => { useEffect(() => late, []); return <Both>You’re rich</Both>; };
  const page = mount(<Page />);
  expect(vi.getTimerCount()).toBe(1);
  await page.leave();
  // The useEffect cleanup is still ahead: a frame waiting now would run without the DOM.
  expect(late).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

test('useAnew: a changed word disappears for a moment and is written again; the same word is left alone', () => {
  const Word = ({ says }: { says: string }) => {
    const ref = useRef<HTMLElement>(null);
    useAnew(ref, says);
    return <b ref={ref}>{says}</b>;
  };
  for (const ui of [(says: string) => <Word says={says} />, (says: string) => <Both says={says}>{says}</Both>]) {
    const page = mount(ui('cancelled')), el = page.box.childNodes[0]!;
    // What the browser sees when its layout is read between "hidden" and "writing".
    const seen: [boolean, string][] = [];
    Object.defineProperty(el, 'offsetWidth', { get: () => seen.push([el.hasAttribute('data-anew'), el.textContent]) });
    page.show(ui('cancelled'));
    expect(seen).toEqual([]);
    page.show(ui('still no'));
    expect([seen, el.hasAttribute('data-anew')]).toEqual([[[true, 'still no']], false]);
  }
});

test('CSS: only off and anew hide strokes, the time comes from --ink-at and --ink-for, everything is inside no-preference', () => {
  const css = readFileSync('components/ink/scroll.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const [, media, rest] = css.match(/@media screen and \(prefers-reduced-motion: no-preference\) \{([\s\S]*?)\n\}([\s\S]*)/)!;
  expect(rest).not.toMatch(/data-|transition|clip-path/);
  const rules = [...media!.matchAll(/^\s*(\S.*?) \{ (.*) \}$/gm)].map(([, selector, body]) => ({ selector: selector!, body: body! }));
  expect(rules).toHaveLength(6);
  for (const { selector, body } of rules) {
    const hides = /inset\(-1em calc\(108%|dashoffset: 1\.01/.test(body);
    expect([selector, hides]).toEqual([selector, /="off"|data-anew/.test(selector)]);
    expect(body).toMatch(selector.includes('data-anew') ? /transition: none;/ : hides ? /calc\(var\(--ink-for, 0s\) \/ 2\) linear;/ : /var\(--ink-for, 0s\) linear var\(--ink-at, 0s\)/);
  }
  expect(readFileSync('components/ink/ink.css', 'utf8')).toContain("@import './scroll.css';");
});
