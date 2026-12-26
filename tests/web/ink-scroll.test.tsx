// Перо по прокрутке (components/ink/scroll.tsx): вниз — пишет, назад — стирает, без движения и без скрипта всё на месте.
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
/** Настоящий, как у планировщика React: внутри теста setImmediate уже фейковый. */
const realImmediate = setImmediate;
/** Окно 800 px: с панелью браузера `innerHeight` меньше, а мерка в 100vh стоит. Блок высотой `tall` лежит на `y` от верха страницы. */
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
  /** Как переход Next: коммит — своей задачей, очистка useEffect — ещё одной, после кадра. Ждёт только коммита. */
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

test('Both: HTML сервера без состояния — всё видно; тег и класс — свои', () => {
  expect(renderToStaticMarkup(<Both as="h2" className="big">You’re rich <Pen>on paper</Pen></Both>))
    .toBe('<h2 class="big">You’re rich <span class="ti-pen pen-note" data-ink="word">on paper</span></h2>');
});

test('Both: блок доехал до 0,92 окна целиком — пишется, прокрутили назад — стирается', () => {
  const state = both();
  expect(state()).toBeUndefined();
  frame();
  expect(state()).toBe('off');
  // Низ блока — на 2100 px страницы, линия — на 736 px окна.
  scrollTo(2100 - 736);
  expect(state()).toBe('off');
  scrollTo(2100 - 735);
  expect(state()).toBe('on');
  scrollTo(5000);
  expect(state()).toBe('on');
  scrollTo(2100 - 736);
  expect(state()).toBe('off');
});

test('Both: at и part двигают момент, от высокого блока хватает 0,4 окна', () => {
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

test('Both: at={1} — конец страницы у нижнего края окна, даже когда панель браузера на экране', () => {
  const state = both({ at: 1 });
  Object.assign(window, { innerHeight: 700 });
  scrollTo(2100 - 702);
  expect(state()).toBe('off');
  scrollTo(2100 - 700);
  expect(state()).toBe('on');
});

test('Both: prefers-reduced-motion — видно всегда', () => {
  tab.reduced = true;
  const state = both();
  for (const to of [0, 1500, 0]) {
    scrollTo(to);
    expect(state()).toBeUndefined();
  }
});

test('high: панель браузера уехала — высота прежняя, мерка на странице одна', async () => {
  vi.resetModules();   // мерка — одна на всё время жизни модуля
  const { high } = await import('../../components/ink/scroll.tsx');
  const before = high();
  Object.assign(window, { innerHeight: 700 });
  expect([before, high(), tab.doc.body.childNodes.length]).toEqual([800, 800, 1]);
  expect(readFileSync('components/ink/scroll.css', 'utf8')).toMatch(/^\.ti-gauge \{ position: fixed;.* height: 100vh; visibility: hidden; \}$/m);
});

test('useScroll: не чаще кадра — на прокрутку, размер окна, шрифты и по просьбе; зовёт последнюю draw', () => {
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

test('useScroll: ушли со страницы — слушатели сняты, начатый кадр отменён', () => {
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

test('useScroll: переход на другую страницу — кадр отменён вместе с её DOM, а не следующей задачей', async () => {
  const late = vi.fn();
  const Page = () => { useEffect(() => late, []); return <Both>You’re rich</Both>; };
  const page = mount(<Page />);
  expect(vi.getTimerCount()).toBe(1);
  await page.leave();
  // Очистка useEffect ещё впереди: кадр, который ждёт сейчас, сработал бы без DOM.
  expect(late).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

test('useAnew: сменилось слово — на миг его нет и пишется заново; то же слово не трогаем', () => {
  const Word = ({ says }: { says: string }) => {
    const ref = useRef<HTMLElement>(null);
    useAnew(ref, says);
    return <b ref={ref}>{says}</b>;
  };
  for (const ui of [(says: string) => <Word says={says} />, (says: string) => <Both says={says}>{says}</Both>]) {
    const page = mount(ui('cancelled')), el = page.box.childNodes[0]!;
    // Что видит браузер, когда у него спрашивают раскладку между «спрятали» и «пишем».
    const seen: [boolean, string][] = [];
    Object.defineProperty(el, 'offsetWidth', { get: () => seen.push([el.hasAttribute('data-anew'), el.textContent]) });
    page.show(ui('cancelled'));
    expect(seen).toEqual([]);
    page.show(ui('still no'));
    expect([seen, el.hasAttribute('data-anew')]).toEqual([[[true, 'still no']], false]);
  }
});

test('CSS: прячут штрих только off и anew, время — из --ink-at и --ink-for, всё внутри no-preference', () => {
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
