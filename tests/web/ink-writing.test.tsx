import { readFileSync } from 'node:fs';
import { type ComponentProps, StrictMode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Over, Pen, Struck, Tick } from '../../components/ink/marks.tsx';
import { Writing } from '../../components/ink/writing.tsx';

// Библиотеки с DOM в проекте нет, а серверный рендер не запускает эффекты. Здесь ровно столько DOM, сколько нужно
// настоящему react-dom: монтирование, обновление и размонтирование — его, не наши.
class El extends EventTarget {
  nodeType = 1;
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  childNodes: El[] = [];
  parentNode: El | null = null;
  attrs: Record<string, string> = {};
  data = '';
  vars: Record<string, string> = {};
  style = { setProperty: (name: string, value: string) => { this.vars[name] = value; } };
  constructor(public nodeName: string, public ownerDocument: unknown) { super(); }
  get tagName() { return this.nodeName; }
  get dataset() { return { ink: this.attrs['data-ink'], inkOrder: this.attrs['data-ink-order'], inkLive: this.attrs['data-ink-live'] }; }
  get textContent(): string { return this.data + this.childNodes.map((c) => c.textContent).join(''); }
  set textContent(text: string) { this.childNodes = []; this.data = text; }
  setAttribute(name: string, value: unknown) { this.attrs[name] = String(value); }
  removeAttribute(name: string) { delete this.attrs[name]; }
  appendChild(child: El) { return this.insertBefore(child, null); }
  insertBefore(child: El, next: El | null) {
    child.parentNode?.removeChild(child);
    this.childNodes.splice(next ? this.childNodes.indexOf(next) : this.childNodes.length, 0, child);
    child.parentNode = this;
    return child;
  }
  removeChild(child: El) {
    this.childNodes.splice(this.childNodes.indexOf(child), 1);
    child.parentNode = null;
    return child;
  }
  querySelectorAll(selector: string): El[] {
    const [, name] = selector.match(/^\[(data-ink(?:-live)?)\]$/)!;
    return this.childNodes.flatMap((c) => [...(name! in c.attrs ? [c] : []), ...c.querySelectorAll(selector)]);
  }
  querySelector(selector: string) { return this.querySelectorAll(selector)[0] ?? null; }
}
class Doc extends EventTarget {
  nodeType = 9;
  defaultView: unknown;
  createElement(name: string) { return new El(name.toUpperCase(), this); }
  createElementNS(_: string, name: string) { return new El(name, this); }
  createTextNode(text: string) { return Object.assign(new El('#text', this), { nodeType: 3, data: text }); }
}

let doc: Doc;
let reduced: boolean;
beforeEach(() => {
  vi.useFakeTimers();
  reduced = false;
  doc = new Doc();
  const window = { document: doc, HTMLIFrameElement: class {}, matchMedia: () => ({ matches: reduced }) };
  doc.defaultView = window;
  vi.stubGlobal('window', window);
  vi.stubGlobal('document', doc);
});
afterEach(async () => {
  vi.useRealTimers();
  // Планировщик React взял настоящий setImmediate при импорте: пусть доработает, пока window на месте.
  await new Promise(setImmediate);
  vi.unstubAllGlobals();
});

type Props = Partial<ComponentProps<typeof Writing>> & { answer: string };
function mount(first: Props, strict = false) {
  const box = doc.createElement('div');
  const root = createRoot(box as unknown as Element);
  const show = ({ children = <><Struck amountUsd={2000} state="cracks" /> <Pen>$707 back</Pen></>, ...props }: Props) => {
    const ui = <Writing {...props}>{children}</Writing>;
    flushSync(() => root.render(strict ? <StrictMode>{ui}</StrictMode> : ui));
  };
  show(first);
  const el = box.childNodes[0]!;
  return {
    show, el,
    unmount: () => flushSync(() => root.unmount()),
    state: () => el.attrs['data-writing'],
    /** [задержка, длительность] по порядку в документе. */
    times: () => el.querySelectorAll('[data-ink]').map((c) => [c.vars['--ink-at'], c.vars['--ink-for']]),
  };
}

test('новый ответ: задержки идут по порядку документа, по окончании всё снято одним таймером', () => {
  const w = mount({ answer: 'order', children: <><Struck amountUsd={2000} state="cracks" /><Pen>$707 back</Pen><Over d="" ring /><Pen>ok</Pen><Tick /></> });
  expect(w.state()).toBe('on');
  // 9 букв по 35 мс; слово короче 0,2 с не бывает; пауза 80 мс.
  expect(w.times()).toEqual([['0ms', '200ms'], ['280ms', '315ms'], ['675ms', '300ms'], ['1055ms', '200ms'], ['1335ms', '200ms']]);
  expect(vi.getTimerCount()).toBe(1);
  vi.advanceTimersByTime(1534);
  expect(w.state()).toBe('on');
  vi.advanceTimersByTime(200);
  expect(w.state()).toBeUndefined();
});

test('длинное слово — не дольше 0,6 с, data-ink-order сильнее порядка в документе', () => {
  const w = mount({ answer: 'explicit', children: <><path data-ink="line" data-ink-order={2} /><Pen>a long line written by the pen</Pen></> });
  expect(w.times()).toEqual([['680ms', '1000ms'], ['0ms', '600ms']]);
});

test('подпись с ink={false} не пишется', () => {
  expect(renderToStaticMarkup(<Pen>a</Pen>)).toContain('data-ink="word"');
  expect(renderToStaticMarkup(<Pen ink={false}>a</Pen>)).not.toContain('data-ink');
});

test('текст целиком в разметке с первого рендера', () => {
  const html = renderToStaticMarkup(<Writing answer="server"><Struck amountUsd={2000} state="cracks" /><Pen>$707 back</Pen></Writing>);
  expect(html.replace(/<[^>]+>/g, ' ')).toMatch(/\$2,000\s+\$707 back/);
  expect(mount({ answer: 'text' }).el.textContent).toBe('$2,000 $707 back');
});

test('тот же ключ после размонтирования — без анимации, даже если его не дописали', () => {
  const first = mount({ answer: 'again' });
  first.unmount();
  expect(vi.getTimerCount()).toBe(0);
  expect(mount({ answer: 'again' }).state()).toBeUndefined();
  expect(mount({ answer: 'another' }).state()).toBe('on');
});

test('смена ответа пишет заново, в том числе прежний ключ; перерисовка с тем же — нет', () => {
  const w = mount({ answer: 'a' });
  vi.runAllTimers();
  w.show({ answer: 'a', budgetMs: 100 });
  expect(w.state()).toBeUndefined();
  for (const answer of ['b', 'a']) {
    w.show({ answer });
    expect(w.state()).toBe('on');
    vi.runAllTimers();
  }
});

test('StrictMode не съедает первую анимацию', () => {
  expect(mount({ answer: 'strict' }, true).state()).toBe('on');
});

test('still сразу дописывает; ответ, показанный за время перетаскивания, потом не пишется', () => {
  const w = mount({ answer: 'drag-1' });
  w.show({ answer: 'drag-1', still: true });
  expect([w.state(), vi.getTimerCount()]).toEqual([undefined, 0]);
  w.show({ answer: 'drag-2', still: true });
  expect(w.state()).toBeUndefined();
  w.show({ answer: 'drag-2', still: false });
  expect(w.state()).toBeUndefined();
  w.show({ answer: 'drag-3' });
  expect(w.state()).toBe('on');
});

// Шаг ползунка: чужой жест, сумма на линейке, слово и линия графика.
type Kind = ComponentProps<typeof Struck>['state'];
const step = (amountUsd: number, state: Kind, other: Kind = state): Props => ({
  answer: `ruler-${amountUsd}`, still: true,
  children: <><Struck state={other!}>row</Struck><Struck live amountUsd={amountUsd} state={state!} /><Pen>$707 back</Pen><path data-ink="line" /></>,
});
/** Что рисуется под пальцем: место среди [data-ink], задержка, длительность. */
const drawn = (w: ReturnType<typeof mount>) => w.el.querySelectorAll('[data-ink]')
  .flatMap((c, i) => ('data-ink-now' in c.attrs ? [[i, c.vars['--ink-at'], c.vars['--ink-for']]] : []));

test('still: сменился вид штриха у суммы на линейке — рисуется он один, сразу и 0,2 с', () => {
  const w = mount(step(1000, 'holds'));
  expect(drawn(w)).toEqual([]);
  w.show(step(1100, 'cracks'));
  expect([w.state(), drawn(w), vi.getTimerCount()]).toEqual([undefined, [[1, '0ms', '200ms']], 1]);
  vi.advanceTimersByTime(199);
  expect(drawn(w)).toHaveLength(1);
  vi.runAllTimers();
  expect(drawn(w)).toEqual([]);
  const css = readFileSync(new URL('../../components/ink/motion.css', import.meta.url), 'utf8');
  expect(css).toMatch(/\[data-ink-now\] \{ animation: ti-write/);
});

test('still: вид прежний или сменился у другого штриха — анимации нет', () => {
  const w = mount(step(1000, 'cracks'));
  w.show(step(1100, 'cracks'));
  w.show(step(1200, 'cracks', 'through'));
  expect([w.state(), drawn(w), vi.getTimerCount()]).toEqual([undefined, [], 0]);
});

test('still: следующий шаг и отпускание с тем же видом не обрывают штрих и не начинают его заново', () => {
  const w = mount(step(1000, 'holds'));
  w.show(step(1100, 'cracks'));
  const set = vi.spyOn(w.el.querySelector('[data-ink-live]')!, 'setAttribute');
  vi.advanceTimersByTime(100);
  w.show(step(1200, 'cracks'));
  w.show({ ...step(1200, 'cracks'), still: false });
  expect([drawn(w).length, set.mock.calls.filter(([name]) => name === 'data-ink-now').length]).toEqual([1, 0]);
  // Конец — от первого шага, а не от последнего.
  vi.advanceTimersByTime(200);
  expect([w.state(), drawn(w)]).toEqual([undefined, []]);
});

test('still: вид сменился ещё раз — штрих рисуется с начала; новый ответ после отпускания пишет всё', () => {
  const w = mount(step(1000, 'holds'));
  w.show(step(1100, 'cracks'));
  vi.advanceTimersByTime(150);
  w.show(step(1200, 'through'));
  vi.advanceTimersByTime(199);
  expect([drawn(w).length, vi.getTimerCount()]).toEqual([1, 1]);
  w.show({ ...step(1300, 'through'), still: false });
  expect([w.state(), drawn(w), vi.getTimerCount()]).toEqual(['on', [], 1]);
});

test('still и reduced motion: новый вид штриха сразу готов', () => {
  reduced = true;
  const w = mount(step(1000, 'holds'));
  w.show(step(1100, 'cracks'));
  expect([w.state(), drawn(w), vi.getTimerCount()]).toEqual([undefined, [], 0]);
});

test.each(['pointerdown', 'keydown'])('%s дописывает остальное и сам не отменяется', (type) => {
  const w = mount({ answer: type });
  const event = new Event(type, { cancelable: true });
  const page = vi.fn();
  doc.addEventListener(type, page);
  doc.dispatchEvent(event);
  expect([w.state(), vi.getTimerCount()]).toEqual([undefined, 0]);
  expect([event.defaultPrevented, page.mock.calls.length]).toEqual([false, 1]);
});

test('budgetMs сжимает штрихи и паузы в одной пропорции, а короткое не растягивает', () => {
  // 200 + 80 + 315 = 595 мс.
  expect(mount({ answer: 'tight', budgetMs: 297.5 }).times()).toEqual([['0ms', '100ms'], ['140ms', '158ms']]);
  expect(mount({ answer: 'loose', budgetMs: 5000 }).times()).toEqual([['0ms', '200ms'], ['280ms', '315ms']]);
});

test('reduced motion — сразу готово', () => {
  reduced = true;
  const w = mount({ answer: 'reduced' });
  expect([w.state(), vi.getTimerCount()]).toEqual([undefined, 0]);
  const css = readFileSync(new URL('../../components/ink/motion.css', import.meta.url), 'utf8');
  const [, media, rest] = css.match(/@media screen and \(prefers-reduced-motion: no-preference\) \{([\s\S]*?)\n\}([\s\S]*)/)!;
  expect(media).toContain('animation: ti-write');
  expect(rest).not.toMatch(/animation/);
});

test('whenSeen: ряд ждёт показа, наблюдатель один на все обёртки', () => {
  const observers: { seen: (target: El, isIntersecting: boolean) => void; targets: Set<unknown> }[] = [];
  vi.stubGlobal('IntersectionObserver', class {
    targets = new Set<unknown>();
    constructor(callback: (entries: unknown[]) => void) {
      observers.push({ targets: this.targets, seen: (target, isIntersecting) => callback([{ target, isIntersecting }]) });
    }
    observe(el: unknown) { this.targets.add(el); }
    unobserve(el: unknown) { this.targets.delete(el); }
  });
  const [a, b] = [mount({ answer: 'row-a', whenSeen: true }), mount({ answer: 'row-b', whenSeen: true })];
  expect(observers).toHaveLength(1);
  const { seen, targets } = observers[0]!;
  seen(a.el, false);
  // Нажатие (с него начинается и прокрутка пальцем) ждущий ряд не трогает.
  doc.dispatchEvent(new Event('pointerdown'));
  expect([a.state(), b.state(), vi.getTimerCount()]).toEqual(['wait', 'wait', 0]);
  seen(a.el, true);
  expect([a.state(), b.state()]).toEqual(['on', 'wait']);
  vi.runAllTimers();
  expect([a.state(), b.state()]).toEqual([undefined, 'wait']);
  // Не показанный ряд показанным не считается.
  b.unmount();
  expect(targets.size).toBe(0);
  expect(mount({ answer: 'row-b', whenSeen: true }).state()).toBe('wait');
});

test('whenSeen без IntersectionObserver — сразу готово', () => {
  expect(mount({ answer: 'no-observer', whenSeen: true }).state()).toBeUndefined();
});
