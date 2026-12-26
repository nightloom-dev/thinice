import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, expect, test, vi } from 'vitest';
import { Who } from '../../components/landing/who';
import { browser, El } from './dom';
import { text } from './text';

const page = html(<Who />);
const tab = browser();
afterEach(() => vi.restoreAllMocks());

/**
 * The section in an 800 px window: the question, the answer and the logo are at their places on the page. `state`
 * is their state at this scroll position.
 */
function open() {
  const places = [{ top: 1000, height: 200 }, { top: 1220, height: 60 }, { top: 1300, height: 300 }];
  const events = new EventTarget();
  let scrollY = 0;
  const box = tab.doc.createElement('div'), root = createRoot(box as unknown as Element);
  Object.assign(window, { addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events) });
  vi.stubGlobal('requestAnimationFrame', (draw: FrameRequestCallback) => setTimeout(() => draw(performance.now()), 16));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  flushSync(() => root.render(<Who />));
  const section = box.childNodes[0]!, [figure, did, sign] = section.childNodes;
  const parts = [figure!.childNodes[1]!, did!, sign!];
  vi.spyOn(El.prototype, 'getBoundingClientRect').mockImplementation(function (this: El) {
    const { top, height } = places[parts.indexOf(this)]!;
    return { top: top - scrollY, height };
  });
  return {
    state: (to: number) => {
      scrollY = to;
      events.dispatchEvent(new Event('scroll'));
      flushSync(() => { vi.advanceTimersByTime(16); });
      return parts.map((el) => el.attrs['data-both']);
    },
    close: () => flushSync(() => root.unmount()),
  };
}

test('word order; a screen reader gets the question, the answer and the name, without strokes', () => {
  expect(text(page)).toBe('@lofitheyeti asked A bad trade detector… Who’s building it? we did thin ICE');
  expect(page.match(/<svg [^>]*>/g)!.every((svg) => svg.includes('aria-hidden="true"'))).toBe(true);
  // The logo is read as one word: its halves are hidden.
  const spoken = page.replace(/<span role="img"[^>]* aria-label="(\w+)".*?ICE<\/span><\/span>/, '$1');
  expect(text(spoken)).toBe('@lofitheyeti asked A bad trade detector… Who’s building it? we did THINICE');
});

test("the question is ringed, 'we did' is in pen, the question itself is in print", () => {
  expect(page).toMatch(/<span class="ti-struck">Who’s building it\?<svg [^>]*><path [^>]*data-ink="ring"/);
  expect([...page.matchAll(/<span class="ti-pen[^>]*data-ink="word"[^>]*>(.*?)<\/span>/g)].map(([, words]) => words)).toEqual(['we did', 'thin']);
});

test('the quote is words from the @lofitheyeti post, an omission is marked with an ellipsis', () => {
  const quote = text(page.match(/<blockquote[^>]*>(.*?)<\/blockquote>/s)![1]!).replaceAll('’', "'");
  const source = "A bad trade detector might be exactly what CT needs right now... Who's building it?";
  const [start, end] = quote.split('… ');
  expect([source.startsWith(start!), source.endsWith(end!)]).toEqual([true, true]);
});

test("scrolling down: the ring, 'we did', the logo by its middle; back they are erased in reverse order", () => {
  const who = open();
  const steps: [number, string[]][] = [
    [432, ['off', 'off', 'off']], [433, ['on', 'off', 'off']],   // the bottom of the question at 0.96 of the window
    [504, ['on', 'off', 'off']], [505, ['on', 'on', 'off']],     // the bottom of the answer at 0.97
    [682, ['on', 'on', 'off']], [683, ['on', 'on', 'on']],       // the middle of the logo at 0.96
  ];
  for (const [to, state] of [...steps, ...steps.toReversed()]) expect([to, who.state(to)]).toEqual([to, state]);
  who.close();
});

test('without a script and with prefers-reduced-motion everything is in place', () => {
  expect(page).not.toContain('data-both');
  tab.reduced = true;
  const who = open();
  for (const to of [0, 1000, 0]) expect(who.state(to)).toEqual([undefined, undefined, undefined]);
  who.close();
});
