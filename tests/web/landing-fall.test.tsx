// Падение на лендинге (DESIGN.md «Лендинг `/`»): линия, сумма на её конце, точки и фразы идут за прокруткой. Геометрия — в landing-layout.test.ts.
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
const spoken = `You put in $2,000. If 112 linked wallets sell, smallest first, this much comes back: ${steps.map((s) => usd(s.usd)).join(', ')}.`;

const tab = browser();
/** Окно 1280×720: страница прокручена на `scrollY`, над падением — шапка в 72 px. */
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
  vi.stubGlobal('self', globalThis);   // ссылка Next ждёт простоя браузера через self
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
    /** Где стоят продавцы, которых линия ещё не дошла. */
    riding: () => box.querySelectorAll('.seller').filter((el) => !isA(el, 'is-on')).map((el) => {
      const { attrs } = el.childNodes[0]!, [x, y] = (el.style as unknown as { translate: string }).translate.split(' ').map(parseFloat) as [number, number];
      return [Number(attrs.cx) + x, Number(attrs.cy) + y] as const;
    }),
    clips: () => box.querySelectorAll('.heard').map((el) => (el.style as unknown as { clipPath: string }).clipPath),
    /** Сколько линии нарисовано, px. */
    drawn: () => parseFloat((one('fall-line')!.childNodes.find((el) => el.nodeName === 'path')?.style as { strokeDasharray?: string })?.strokeDasharray ?? '0'),
  };
}
const wait = (ms: number) => vi.advanceTimersByTime(ms);
const scrollTo = (y: number) => {
  scrollY = y;
  events.dispatchEvent(new Event('scroll'));
  wait(20);
};
/** Прокрутка, при которой конец линии стоит на этой сумме: первый экран 648 px, ещё 200 — до первой точки, всё падение — 1500. */
const at = (sum: number) => 72 + 648 + 200 + ((putUsd - sum) / (putUsd - steps.at(-1)!.usd)) * 1500 - 0.52 * 720;

test('диктору — одна фраза со всеми суммами снимка, последняя — та же, что в заголовке; рисунок от него скрыт', () => {
  const page = html(<HomePage />);
  expect(steps).toHaveLength(6);
  expect(gluedText(page)).toContain(spoken);
  expect(page).toContain(`Buy now, bye ${usd(putUsd - steps.at(-1)!.usd)}`);
  expect(steps[0]!.usd).toBeLessThan(returnedUsd(coins[0]!.curve, putUsd)!);
  // Сервер размеров не знает: место занято, а рисовать ещё нечего.
  expect(page).toMatch(/<div class="fall" aria-hidden="true"><p class="ti-pen fall-sum" style="visibility:hidden">/);
});

test('линия выходит с первого экрана сама, когда он дописан', () => {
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

test('прокрутка доводит сумму до последней ступени, назад — всё возвращается', () => {
  const page = open();
  wait(2500);
  const labels = steps.map(({ sold }, k) => (k ? `+${sold - steps[k - 1]!.sold}` : `${sold}`)), lengths = [page.drawn()];
  steps.forEach((step, k) => {
    // Точка — в начале слива: сумма ещё прежняя. Внизу слива — ровно сумма ступени.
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

test('вниз и обратно страница проходит одни и те же состояния: сумма, продавцы, фразы и счётчик', () => {
  const page = open();
  wait(2500);
  const state = () => [page.sum(), page.dots(), page.crossed(), page.count(), page.clips(), page.drawn()];
  const stops = Array.from({ length: 45 }, (_, i) => at(putUsd) - 200 + i * 40), down = stops.map((y) => (scrollTo(y), state()));
  // Каждая фраза перечёркнута в свой черёд, а не все разом.
  expect([...new Set(down.map(([, , crossed]) => crossed))]).toEqual([0, 1, 2, 3, 4, 5, 6]);
  expect(stops.toReversed().map((y) => (scrollTo(y), state()))).toEqual(down.toReversed());
});

test('счётчик у «HODL» — сколько кошельков продали к этому шагу', () => {
  const page = open();
  wait(2500);
  expect(page.count()).toBe(String(steps[0]!.sold));
  const heights = steps.map((_, k) => at(steps[k - 1]?.usd ?? putUsd));
  const down = heights.map((y) => (scrollTo(y + 1), page.count()));
  expect(down).toEqual(steps.map(({ sold }) => String(sold)));
  // Перед своим продавцом — ещё прежнее число.
  expect(heights.slice(1).toReversed().map((y) => (scrollTo(y - 1), page.count()))).toEqual(down.slice(0, -1).toReversed());
  scrollTo(0);
  expect(page.count()).toBe(String(steps[0]!.sold));
});

test('сумма качается на каждом продавце в обе стороны, непродавшие едут с концом линии', () => {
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
    // Все вместе — в одной точке, на высоте конца линии.
    const ends = page.riding();
    expect(ends).toHaveLength(5 - k);
    for (const [x, tip] of ends) {
      expect(x).toBeCloseTo(ends[0]![0], 0);
      expect(tip).toBeCloseTo(scrollY + 0.52 * 720 - 72, 0);
    }
  });
  for (const y of heights.toReversed()) expect(swings(y - 1)).toEqual([-4]);
});

test('новая раскладка посреди падения сумму не качает, следующий продавец — снова качает', () => {
  const placed: (() => void)[] = [];
  vi.stubGlobal('ResizeObserver', class { constructor(place: () => void) { placed.push(place); } observe() {} disconnect() {} });
  const page = open();
  wait(2500);
  const third = at(steps[1]!.usd) + 1;
  scrollTo(third);
  expect(page.dots()).toHaveLength(3);
  swing.mockClear();
  // Первый экран стал выше: продавцы уехали вниз, и конец линии третьего уже не достаёт.
  heroTall += 100;
  flushSync(() => placed.forEach((place) => place()));
  wait(20);
  expect(page.dots()).toHaveLength(2);
  expect(swing).not.toHaveBeenCalled();
  scrollTo(third + 100);
  expect(page.dots()).toHaveLength(3);
  expect(swing).toHaveBeenCalledTimes(1);
});

test('без движения всё на месте сразу: суммы в начале и в конце, все точки и правки', () => {
  tab.reduced = true;
  const page = open();
  expect(page.one('fall-put')!.textContent).toBe('$2,000 in');
  expect(page.sum()).toBe(`${usd(steps.at(-1)!.usd)}back`);
  expect([page.dots().length, page.crossed(), page.count(), page.riding()]).toEqual([6, 6, String(steps[0]!.sold), []]);
  // Ни одна фраза не ждёт, пока мимо пройдёт сумма.
  for (const clip of page.clips()) expect(clip).toMatch(/^inset\(-1em -3em -\d/);
  // Переходы — только для тех, кому движение не мешает.
  const [plain, moving] = readFileSync('components/landing/fall.css', 'utf8').split('@media (prefers-reduced-motion: no-preference) {');
  expect(plain).not.toContain('transition:');
  expect(moving!.slice(moving!.indexOf('\n  }'))).not.toContain('transition:');
  const all = page.drawn();
  expect(all).toBeGreaterThan(1500);
  wait(3000);
  scrollTo(600);
  expect([page.drawn(), page.sum(), swing.mock.calls.length]).toEqual([all, `${usd(steps.at(-1)!.usd)}back`, 0]);
});
