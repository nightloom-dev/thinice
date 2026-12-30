import { readFileSync } from 'node:fs';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import HomePage from '../../app/page';
import { coins, fall, putUsd } from '../../components/landing/model';
import { usd } from '../../components/ui';
import { returnedUsd } from '../../lib/curve';
import { browser, El } from './dom.ts';
import { gluedText } from './text';

const { steps } = fall(coins[0]!, putUsd);
const spoken = `You put in $2,000. If ${steps.at(-1)!.sold} linked wallets sell, smallest first, this much comes back: ${steps.map((s) => usd(s.usd)).join(', ')}.`;

const tab = browser();
/** A 1280×720 window: the page is scrolled to `scrollY`, a 72 px header is above the fall. */
let scrollY = 0, heroTall = 648;
let swing: ReturnType<typeof vi.fn>;
const events = new EventTarget();
const opened: (() => void)[] = [];
const isA = (el: El, name: string) => (el.attrs.class ?? '').split(' ').includes(name);

beforeEach(() => {
  [scrollY, heroTall] = [0, 648];
  swing = vi.fn();
  Object.assign(window, {
    innerHeight: 720, addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events),
    matchMedia: (query: string) => ({ matches: tab.reduced && query.includes('reduced-motion') }),
  });
  vi.stubGlobal('requestAnimationFrame', (draw: FrameRequestCallback) => setTimeout(() => draw(performance.now()), 16));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  vi.stubGlobal('self', globalThis);   // the Next link waits for the browser to be idle through self
  const css: Record<string, string> = { '--at': '52', '--lean': '.158', '--reach': '.12', '--ink': '.061' };
  vi.stubGlobal('getComputedStyle', (el: El) => ({
    getPropertyValue: (name: string) => css[name], paddingLeft: '42px', fontSize: isA(el, 'tip-dollar') ? '359px' : '185px',
  }));
  vi.spyOn(El.prototype, 'getBoundingClientRect').mockImplementation(function (this: El) {
    const box = isA(this, 'tip-dollar') ? { left: 527, top: 418, width: 0, height: 0 } : { left: 42, top: 72, width: 1196, height: isA(this, 'hero') ? heroTall : 2600 };
    return { ...box, top: box.top - scrollY };
  });
  Object.assign(El.prototype, { animate: swing });
});
afterEach(() => {
  for (const close of opened.splice(0)) close();
  vi.restoreAllMocks();
});

function open() {
  const box = tab.doc.createElement('div'), root = createRoot(box as unknown as Element);
  flushSync(() => root.render(<HomePage />));
  opened.push(() => flushSync(() => root.unmount()));
  const one = (name: string) => box.querySelector(`.${name}`);
  return {
    one,
    sum: () => one('fall-sum')!.textContent,
    dots: () => box.querySelectorAll('.is-on').map((el) => el.textContent),
    crossed: () => box.querySelectorAll('.heard').filter((el) => isA(el, 'is-crossed')).length,
    count: () => one('count')!.textContent,
    /** Where the sellers are that the line has not reached yet. */
    riding: () => box.querySelectorAll('.seller').filter((el) => !isA(el, 'is-on')).map((el) => {
      const { attrs } = el.childNodes[0]!, [x, y] = (el.style as unknown as { translate: string }).translate.split(' ').map(parseFloat) as [number, number];
      return [Number(attrs.cx) + x, Number(attrs.cy) + y] as const;
    }),
    clips: () => box.querySelectorAll('.heard').map((el) => (el.style as unknown as { clipPath: string }).clipPath),
    /** How much of the line is drawn, px. */
    drawn: () => parseFloat((one('fall-line')!.childNodes.find((el) => el.nodeName === 'path')?.style as { strokeDasharray?: string })?.strokeDasharray ?? '0'),
  };
}
const wait = (ms: number) => vi.advanceTimersByTime(ms);
const scrollTo = (y: number) => {
  scrollY = y;
  events.dispatchEvent(new Event('scroll'));
  wait(20);
};
/**
 * The scroll position where the end of the line is at this amount: the first screen is 648 px, 200 more to the
 * first dot, the whole fall is 1500.
 */
const at = (sum: number) => 72 + 648 + 200 + ((putUsd - sum) / (putUsd - steps.at(-1)!.usd)) * 1500 - 0.52 * 720;

test('the screen reader gets one phrase with every amount of the snapshot, the last one is the same as in the heading; the drawing is hidden from it', () => {
  const page = html(<HomePage />);
  expect(steps).toHaveLength(6);
  expect(gluedText(page)).toContain(spoken);
  expect(page).toContain(`Buy now, bye ${usd(putUsd - steps.at(-1)!.usd)}`);
  expect(steps[0]!.usd).toBeLessThan(returnedUsd(coins[0]!.curve, putUsd)!);
  // The server does not know the sizes: the space is reserved but there is nothing to draw yet.
  expect(page).toMatch(/<div class="fall" aria-hidden="true"><p class="ti-pen fall-sum" style="visibility:hidden">/);
});

test('the line leaves the first screen by itself once that screen is written', () => {
  const page = open();
  wait(1500);
  expect(page.drawn()).toBe(0);
  wait(400);
  const half = page.drawn();
  expect(half).toBeGreaterThan(0);
  wait(600);
  expect(page.drawn()).toBeGreaterThan(half);
  expect([page.sum(), page.dots(), page.crossed()]).toEqual(['$2,000in', [], 0]);
});

test('scrolling takes the amount to the last step, scrolling back restores everything', () => {
  const page = open();
  wait(2500);
  const labels = steps.map(({ sold }, k) => (k ? `+${sold - steps[k - 1]!.sold}` : `${sold}`)), lengths = [page.drawn()];
  steps.forEach((step, k) => {
    // The dot is at the start of a dump: the amount is still the previous one. At the bottom of the dump it is
    // exactly the amount of the step.
    scrollTo(at(steps[k - 1]?.usd ?? putUsd) + 1);
    expect(page.dots()).toEqual(labels.slice(0, k + 1));
    expect(swing).toHaveBeenCalledTimes(k + 1);
    scrollTo(at(step.usd) - 0.01);
    expect(page.sum()).toBe(`${usd(step.usd)}back`);
    expect(page.dots()).toEqual(labels.slice(0, k + 1));
    lengths.push(page.drawn());
  });
  expect(lengths).toEqual([...lengths].sort((a, b) => a - b));
  scrollTo(at(steps.at(-1)!.usd) + 200);
  expect([page.sum(), page.crossed()]).toEqual([`${usd(steps.at(-1)!.usd)}back`, 6]);

  scrollTo(at(steps[0]!.usd) - 40);
  expect(page.dots()).toEqual(labels.slice(0, 1));
  expect(page.crossed()).toBe(1);
  expect(page.drawn()).toBeLessThan(lengths[1]!);
  scrollTo(0);
  expect([page.sum(), page.dots(), page.crossed()]).toEqual(['$2,000in', [], 0]);
});

test('down and back the page goes through the same states: amount, sellers, phrases and counter', () => {
  const page = open();
  wait(2500);
  const state = () => [page.sum(), page.dots(), page.crossed(), page.count(), page.clips(), page.drawn()];
  const stops = Array.from({ length: 45 }, (_, i) => at(putUsd) - 200 + i * 40), down = stops.map((y) => (scrollTo(y), state()));
  // Every phrase is crossed out in its own turn, not all at once.
  expect([...new Set(down.map(([, , crossed]) => crossed))]).toEqual([0, 1, 2, 3, 4, 5, 6]);
  expect(stops.toReversed().map((y) => (scrollTo(y), state()))).toEqual(down.toReversed());
});

test("the counter at 'HODL' is how many wallets have sold by this step", () => {
  const page = open();
  wait(2500);
  expect(page.count()).toBe(String(steps[0]!.sold));
  const heights = steps.map((_, k) => at(steps[k - 1]?.usd ?? putUsd));
  const down = heights.map((y) => (scrollTo(y + 1), page.count()));
  expect(down).toEqual(steps.map(({ sold }) => String(sold)));
  // Just before its seller the number is still the previous one.
  expect(heights.slice(1).toReversed().map((y) => (scrollTo(y - 1), page.count()))).toEqual(down.slice(0, -1).toReversed());
  scrollTo(0);
  expect(page.count()).toBe(String(steps[0]!.sold));
});

test('the amount swings at every seller in both directions, those who have not sold ride with the end of the line', () => {
  const page = open();
  wait(2500);
  const heights = steps.map((_, k) => at(steps[k - 1]?.usd ?? putUsd));
  const swings = (y: number) => {
    swing.mockClear();
    scrollTo(y);
    return swing.mock.calls.map(([{ rotate }]) => parseFloat(rotate[1]));
  };
  heights.forEach((y, k) => {
    expect(swings(y + 1)).toEqual([8]);
    // All of them are at one point, at the height of the end of the line.
    const ends = page.riding();
    expect(ends).toHaveLength(5 - k);
    for (const [x, tip] of ends) {
      expect(x).toBeCloseTo(ends[0]![0], 0);
      expect(tip).toBeCloseTo(scrollY + 0.52 * 720 - 72, 0);
    }
  });
  for (const y of heights.toReversed()) expect(swings(y - 1)).toEqual([-4]);
});

test('a new layout in the middle of the fall does not swing the amount, the next seller does again', () => {
  const placed: (() => void)[] = [];
  vi.stubGlobal('ResizeObserver', class { constructor(place: () => void) { placed.push(place); } observe() {} disconnect() {} });
  const page = open();
  wait(2500);
  const third = at(steps[1]!.usd) + 1;
  scrollTo(third);
  expect(page.dots()).toHaveLength(3);
  swing.mockClear();
  // The first screen got taller: the sellers moved down and the end of the line no longer reaches the third one.
  heroTall += 100;
  flushSync(() => placed.forEach((place) => place()));
  wait(20);
  expect(page.dots()).toHaveLength(2);
  expect(swing).not.toHaveBeenCalled();
  scrollTo(third + 100);
  expect(page.dots()).toHaveLength(3);
  expect(swing).toHaveBeenCalledTimes(1);
});

test('without motion everything is in place at once: the amounts at the start and the end, all dots and edits', () => {
  tab.reduced = true;
  const page = open();
  expect(page.one('fall-put')!.textContent).toBe('$2,000 in');
  expect(page.sum()).toBe(`${usd(steps.at(-1)!.usd)}back`);
  expect([page.dots().length, page.crossed(), page.count(), page.riding()]).toEqual([6, 6, String(steps[0]!.sold), []]);
  // No phrase waits for the amount to pass by.
  for (const clip of page.clips()) expect(clip).toMatch(/^inset\(-1em -3em -\d/);
  // Transitions are only for those who do not mind motion.
  const [plain, moving] = readFileSync('components/landing/fall.css', 'utf8').split('@media (prefers-reduced-motion: no-preference) {');
  expect(plain).not.toContain('transition:');
  expect(moving!.slice(moving!.indexOf('\n  }'))).not.toContain('transition:');
  const all = page.drawn();
  expect(all).toBeGreaterThan(1500);
  wait(3000);
  scrollTo(600);
  expect([page.drawn(), page.sum(), swing.mock.calls.length]).toEqual([all, `${usd(steps.at(-1)!.usd)}back`, 0]);
});
