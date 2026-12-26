// «Buy it anyway» на лендинге (DESIGN.md «Лендинг `/`»): деньги ведёт прокрутка или бегунок, у лимита сделка отменяется.
import { readFileSync } from 'node:fs';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Anyway, strokes } from '../../components/landing/anyway.tsx';
import { SLIPPAGE_PCT } from '../../lib/thresholds.ts';
import { browser, El } from './dom.ts';
import { fontWidth } from './font.ts';
import { gluedText } from './text';

const tab = browser();
/** Окно 1200×800, раздел — на 2000 px от верха страницы. Линейка показалась внизу окна на `start`, раздел встал в окно на `limit`. */
const y = 2000, start = 1681, limit = 1904;
const boxes: Record<string, [top: number, width: number, height: number]> = { big: [0, 933, 122], 'anyway-chart': [158, 1120, 216], 'anyway-ruler': [390, 1120, 105] };
const events = new EventTarget();
const opened: (() => void)[] = [];
let scrollY = 0;

beforeEach(() => {
  scrollY = 0;
  Object.assign(window, { addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events) });
  vi.stubGlobal('requestAnimationFrame', (draw: FrameRequestCallback) => setTimeout(() => draw(performance.now()), 16));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  vi.spyOn(El.prototype, 'getBoundingClientRect').mockImplementation(function (this: El) {
    const [top, width, height] = boxes[this.attrs.class ?? ''] ?? [0, 1120, 680];
    return { top: y + top - scrollY, width, height };
  });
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
type Handlers = Record<string, (event: unknown) => void>;
function open() {
  const box = tab.doc.createElement('div'), root = createRoot(box as unknown as Element);
  flushSync(() => root.render(<Anyway />));
  opened.push(() => flushSync(() => root.unmount()));
  frame();
  const range = box.querySelector('.ti-range')!, fired = range as unknown as Record<string, Handlers>;
  const fire = (name: string, event: object = {}) => {
    flushSync(() => fired[Object.keys(fired).find((key) => key.startsWith('__reactProps'))!]![name]!({ preventDefault() {}, currentTarget: { setPointerCapture() {} }, ...event }));
    frame();
  };
  const said = () => box.querySelector('[aria-live]')!.textContent;
  return {
    box, range, said,
    state: () => box.querySelector('[data-both]')?.attrs['data-both'],
    /** Бирка вылетает из начала: анимацию по этому признаку играет motion.css. */
    flies: () => box.querySelector('.anyway-ruler')!.attrs['data-fly'] !== undefined,
    word: () => box.querySelector('.no')!.textContent,
    /** Где деньги, доля оси. Бирка и бегунок диктора стоят в одном месте. */
    money: () => {
      const at = Number((box.querySelector('.ti-ruler-point')!.style as unknown as { left: string }).left.match(/calc\(([\d.]+)/)![1]);
      expect(Number((range as unknown as { value: string }).value)).toBeCloseTo(at * 1000, -0.5);
      return at;
    },
    /** Сколько линии нарисовано, px. */
    drawn: () => parseFloat((box.querySelector('.price')!.style as unknown as { strokeDasharray: string }).strokeDasharray),
    down: () => fire('onPointerDown', { pointerId: 1 }), up: () => fire('onPointerUp'), cancel: () => fire('onPointerCancel'), blur: () => fire('onBlur'),
    drag: (value: number) => fire('onChange', { target: { value: String(value) } }),
    key: (key: string) => fire('onKeyDown', { key }), keyUp: () => fire('onKeyUp'),
  };
}
const spoken = `Cancelled. The price jumped 6% and your limit is ${SLIPPAGE_PCT}%. You keep $2,000.`;

test('HTML сервера: всё уже случилось и видно без скрипта, прыжок подписан примером', () => {
  const page = html(<Anyway />);
  expect(page).not.toMatch(/data-both|visibility|dasharray|demo/i);
  expect(gluedText(page)).toContain(`Your limit, ${SLIPPAGE_PCT}%`);
  for (const words of ['Buy it anyway', '+6%', 'Example', 'LOFI', 'cancelled', 'you keep $2,000', `if the price moves more than ${SLIPPAGE_PCT}%`]) expect(gluedText(page)).toContain(words);
  expect(page).toMatch(/aria-live="polite"><\/p>/);
});

test('прокрутка ведёт деньги к лимиту, на лимите сделка отменяется, назад — всё возвращается', () => {
  const page = open();
  expect([page.state(), page.money(), page.drawn()]).toEqual(['off', 0, 0]);
  const way = [start + 60, start + 140, limit - 2].map((to) => (scrollTo(to), [page.state(), page.money(), page.drawn()] as const));
  expect(way.map(([state]) => state)).toEqual(['off', 'off', 'off']);
  for (const i of [1, 2]) {
    expect(way[i]![1]).toBeGreaterThan(way[i - 1]![1]);
    expect(way[i]![2]).toBeGreaterThan(way[i - 1]![2]);
  }

  scrollTo(limit + 1);
  expect([page.state(), page.money(), page.word()]).toEqual(['on', 0, 'cancelled']);
  expect(page.drawn()).toBeGreaterThan(way[2]![2]);
  expect(page.box.textContent).toContain('you keep $2,000');
  // Диктору об этом не кричим: он ничего не нажимал.
  expect(page.said()).toBe('');

  scrollTo(start + 140);
  expect([page.state(), page.money(), page.drawn()]).toEqual(way[1]);
  scrollTo(0);
  expect([page.state(), page.money()]).toEqual(['off', 0]);
});

test('бегунок: до лимита сделка идёт, выше — отмена вслух; повтор меняет слово', () => {
  const page = open();
  scrollTo(limit + 1);
  for (const word of ['cancelled', 'cancelled again', 'still no', 'still no']) {
    page.down();
    page.drag(300);
    expect([page.state(), page.money(), page.said()]).toEqual(['off', 0.3, '']);
    page.drag(1000);
    expect([page.state(), page.money(), page.word(), page.said()]).toEqual(['on', 0, word, spoken]);
    // Палец ещё не подняли: та же попытка.
    page.drag(500);
    expect([page.state(), page.money(), page.word()]).toEqual(['on', 0, word]);
    page.up();
    expect([page.state(), page.word()]).toEqual(['on', word]);
  }
});

test('отпустили на полпути — покупка доходит до лимита и отменяется; жест забрала страница — нет', () => {
  const page = open();
  scrollTo(start + 60);
  const before = page.money();
  page.down();
  page.drag(500);
  page.cancel();
  expect([page.state(), page.money(), page.said()]).toEqual(['off', before, '']);
  page.down();
  page.drag(500);
  page.up();
  expect([page.state(), page.money(), page.said()]).toEqual(['on', 0, spoken]);
  // Отменил сам: прокрутка назад этого не забывает, пока раздел не уйдёт за нижний край.
  scrollTo(start + 100);
  expect(page.state()).toBe('on');
  scrollTo(start - 10);
  scrollTo(start + 60);
  expect([page.state(), page.money()]).toEqual(['off', before]);
});

test('диктор слышит только отмену человеком: прокрутка за край и обратно фразу не повторяет', () => {
  const page = open();
  scrollTo(limit + 1);
  page.down();
  page.drag(1000);
  page.up();
  expect(page.said()).toBe(spoken);
  scrollTo(start - 10);
  expect([page.state(), page.said()]).toEqual(['off', '']);
  scrollTo(limit + 1);
  expect([page.state(), page.word(), page.said()]).toEqual(['on', 'cancelled', '']);
  // Начал и ушёл с бегунка: до отмены довела прокрутка.
  page.key('ArrowRight');
  page.blur();
  expect([page.state(), page.said()]).toEqual(['on', '']);
  page.down();
  page.drag(1000);
  expect([page.word(), page.said()]).toEqual(['cancelled again', spoken]);
});

test('бирка вылетает из начала за прокруткой, а под пальцем и с клавиатуры стоит сразу на месте', () => {
  const page = open();
  scrollTo(limit + 1);
  expect(page.flies()).toBe(false);
  scrollTo(start + 140);
  scrollTo(start + 120);
  expect([page.state(), page.flies()]).toEqual(['off', true]);
  // Палец перехватил бирку на лету; отдал — второй раз она не вылетает.
  page.down();
  page.drag(300);
  expect([page.money(), page.flies()]).toEqual([0.3, false]);
  page.cancel();
  expect([page.state(), page.flies()]).toEqual(['off', false]);
  scrollTo(limit + 1);
  page.down();
  page.drag(300);
  expect([page.state(), page.flies()]).toEqual(['off', false]);
  page.drag(1000);
  page.up();
  page.key('ArrowRight');
  expect([page.state(), page.flies()]).toEqual(['off', false]);
});

test('клавиатура: у бегунка есть имя, десять стрелок доводят до отмены, зажатая клавиша не начинает заново', () => {
  const page = open();
  scrollTo(limit + 1);
  expect(page.range.attrs['aria-label']).toBe('Push $2,000 into LOFI');
  page.key('ArrowLeft');
  expect(page.state()).toBe('on');
  for (let i = 1; i < 10; i++) {
    page.key('ArrowRight');
    expect([page.state(), page.range.attrs['aria-valuetext']]).toEqual(['off', `${i * 10}% of the way`]);
  }
  page.key('ArrowDown');
  expect(page.range.attrs['aria-valuetext']).toBe('80% of the way');
  page.key('ArrowUp');
  page.key('ArrowRight');
  expect([page.state(), page.word(), page.said()]).toEqual(['on', 'cancelled', spoken]);
  page.key('ArrowRight');
  expect(page.state()).toBe('on');
  page.keyUp();
  page.key('ArrowRight');
  expect(page.state()).toBe('off');
  // Ушли с бегунка — снова ведёт прокрутка.
  page.blur();
  expect([page.state(), page.word()]).toEqual(['on', 'cancelled']);
});

test('без движения виден итог, а бегунок работает', () => {
  tab.reduced = true;
  const page = open();
  expect([page.state(), page.money(), page.word()]).toEqual(['on', 0, 'cancelled']);
  page.key('ArrowRight');
  expect(page.state()).toBe('off');
  page.blur();
  expect(page.state()).toBe('on');
  const css = readFileSync('components/landing/anyway.css', 'utf8'), still = css.indexOf('prefers-reduced-motion: no-preference');
  // Свои @keyframes — только в motion.css (MOTION.md).
  expect(css).not.toContain('@keyframes');
  // Всё, что движется, — только там, где движение разрешено.
  for (const { index } of css.matchAll(/\b(?:transition|animation):/g)) expect(css.slice(still, css.indexOf('@media (prefers-reduced-motion: reduce)'))).toContain(css.slice(index, index + 40));
});

test('лимит на экране и в словах — SLIPPAGE_PCT', async () => {
  vi.resetModules();
  vi.doMock('../../lib/thresholds.ts', async (original) => ({ ...await original<object>(), SLIPPAGE_PCT: 3 }));
  const other = await import('../../components/landing/anyway.tsx');
  vi.doUnmock('../../lib/thresholds.ts');
  const page = gluedText(html(<other.Anyway />));
  expect(page).toContain('Your limit, 3%');
  expect(page).toContain('if the price moves more than 3%');
  const size = { width: 1120, height: 216, head: 933, line: 122, up: 158, pad: 33 };
  // Черта лимита — в том же масштабе, что прыжок: 0, 1, 3 и 6% на одной оси.
  expect((204 - other.strokes(size).limit) / (204 - strokes(size).limit)).toBeCloseTo(3 / SLIPPAGE_PCT, 6);
});

const besley = fontWidth('public/fonts/besley-800.ttf'), pen = fontWidth('public/fonts/nanum-pen.ttf'), title = 'Buy it anyway';
test.each([[320, 280, 0.104], [375, 335, 0.104], [700, 653, 0.104], [768, 717, 0.102], [1200, 1120, 0.102], [1920, 1824, 0.102]])(
  'окно %i: цена не выше лимита, прыжок проходит справа от заголовка, зачёркивает его и не выходит за край', (view, width, vw) => {
    const font = view * vw, head = (besley(title) - 0.035 * title.length) * font, height = Math.min(300, Math.max(150, 0.27 * 800));
    const g = strokes({ width, height, head, line: font, up: font + 30, pad: view >= 1000 ? 33 : 22 });
    const points = (d: string) => [...d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map(([, x, top]) => [Number(x), Number(top)] as const);
    for (const [x, top] of points(g.price)) {
      expect(x).toBeLessThanOrEqual(g.turn + 0.1);
      expect(top).toBeGreaterThanOrEqual(g.limit - 0.1);
      expect(top).toBeLessThan(height);
    }
    const jump = points(g.jump), side = jump[1]![0], [end, level] = jump.at(-1)!;
    expect(jump[0]).toEqual(points(g.price).at(-1));
    expect(side).toBeGreaterThan(head);
    expect(side + Math.max(5, view * 0.0076) / 2).toBeLessThan(width);
    // Верх графика — на font + 30 ниже верха заголовка: штрих кончается левее него, на высоте строчных букв.
    expect(end).toBeLessThan(0);
    expect((level + font + 30) / font).toBeCloseTo(0.66, 2);
    // Подпись лимита и «+6%» стоят на графике и друг друга не касаются.
    const note = Math.max(pen('+6%') * Math.min(104, Math.max(52, view * 0.066)), 7 * 17);
    expect(g.turn - 20 - note).toBeGreaterThan(0);
  });
