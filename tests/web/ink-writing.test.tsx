import { readFileSync } from 'node:fs';
import { type ComponentProps, StrictMode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import { Over, Pen, Struck, Tick } from '../../components/ink/marks.tsx';
import { WalletMap } from '../../components/ink/wallets.tsx';
import { Writing } from '../../components/ink/writing.tsx';
import { browser, type El } from './dom.ts';

const tab = browser();

type Props = Partial<ComponentProps<typeof Writing>> & { answer: string | null };
function mount(first: Props, strict = false) {
  const box = tab.doc.createElement('div');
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

/** Разметка пришла с сервера, React её подхватил. `before` — до гидрации. */
function hydrate(props: Props) {
  const words = (answer: string) => <Writing {...props} answer={answer}><b data-ink="word">{answer}</b></Writing>;
  const html = renderToStaticMarkup(words(props.answer!));
  const box = tab.doc.createElement('div');
  const sent = box.appendChild(tab.doc.createElement('div'));
  const before = html.match(/^<div data-writing="(\w+)">/)?.[1];
  if (before) sent.setAttribute('data-writing', before);
  const word = sent.appendChild(tab.doc.createElement('b'));
  word.setAttribute('data-ink', 'word');
  word.appendChild(tab.doc.createTextNode(props.answer!));
  const lost = vi.fn();
  let root!: ReturnType<typeof hydrateRoot>;
  flushSync(() => { root = hydrateRoot(box as unknown as Element, words(props.answer!), { onRecoverableError: lost }); });
  flushSync(() => {});
  expect([box.childNodes[0] === sent, lost.mock.calls]).toEqual([true, []]);   // это гидрация, а не новый рендер
  return {
    html, before, word, state: () => sent.attrs['data-writing'],
    show: (answer: string) => flushSync(() => root.render(words(answer))),
    unmount: () => flushSync(() => root.unmount()),
  };
}

test('слова из HTML сервера после гидрации не прячутся и не пишутся заново; следующие — пишутся', () => {
  const w = hydrate({ answer: 'from the server' });
  expect(w.html).toBe('<div><b data-ink="word">from the server</b></div>');
  expect([w.state(), w.word.vars['--ink-at'], vi.getTimerCount()]).toEqual([undefined, undefined, 0]);
  w.show('the answer');
  expect(w.state()).toBe('on');
  w.unmount();
});

test('cssMs: пишет уже HTML сервера, время штрихов не трогаем; второй раз за сеанс всё на месте', () => {
  const w = hydrate({ answer: 'css', cssMs: 1500 });
  expect([w.before, w.state(), w.word.vars]).toEqual(['on', 'on', {}]);
  vi.advanceTimersByTime(1599);
  expect(w.state()).toBe('on');
  vi.advanceTimersByTime(1);
  expect([w.state(), vi.getTimerCount()]).toEqual([undefined, 0]);
  w.unmount();
  expect(mount({ answer: 'css', cssMs: 1500 }).state()).toBeUndefined();
  expect(mount({ answer: 'css, not served', cssMs: 1500 }).state()).toBe('on');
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

test('still и cssMs: штрих рисуется сразу, а его длительность остаётся за CSS экрана', () => {
  const w = mount({ ...step(1000, 'holds'), cssMs: 750 });
  w.show({ ...step(1100, 'cracks'), cssMs: 750 });
  expect([w.state(), drawn(w), vi.getTimerCount()]).toEqual([undefined, [[1, '0ms', undefined]], 1]);
  // Сколько длится штрих, знает только CSS: снимаем не раньше, чем прошло всё его время.
  vi.advanceTimersByTime(750);
  expect(drawn(w)).toHaveLength(1);
  vi.runAllTimers();
  expect(drawn(w)).toEqual([]);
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
  tab.reduced = true;
  const w = mount(step(1000, 'holds'));
  w.show(step(1100, 'cracks'));
  expect([w.state(), drawn(w), vi.getTimerCount()]).toEqual([undefined, [], 0]);
});

test.each(['pointerdown', 'keydown'])('%s дописывает остальное и сам не отменяется', (type) => {
  const w = mount({ answer: type });
  const event = new Event(type, { cancelable: true });
  const page = vi.fn();
  tab.doc.addEventListener(type, page);
  tab.doc.dispatchEvent(event);
  expect([w.state(), vi.getTimerCount()]).toEqual([undefined, 0]);
  expect([event.defaultPrevented, page.mock.calls.length]).toEqual([false, 1]);
});

test('budgetMs сжимает штрихи и паузы в одной пропорции, а короткое не растягивает', () => {
  // 200 + 80 + 315 = 595 мс.
  expect(mount({ answer: 'tight', budgetMs: 297.5 }).times()).toEqual([['0ms', '100ms'], ['140ms', '158ms']]);
  expect(mount({ answer: 'loose', budgetMs: 5000 }).times()).toEqual([['0ms', '200ms'], ['280ms', '315ms']]);
});

test('data-ink-on — штрих ждёт свою долю линии, очередь не удлиняет и не двигает', () => {
  const chart = <><path data-ink="strike" data-ink-on={0.5} /><path data-ink="line" /><Pen>ok</Pen><path data-ink="strike" data-ink-on={1} /><path data-ink="strike" data-ink-on={0} /></>;
  const w = mount({ answer: 'on line', children: <><Pen>ok</Pen>{chart}</> });
  expect(w.times()).toEqual([['0ms', '200ms'], ['780ms', '200ms'], ['280ms', '1000ms'], ['1360ms', '200ms'], ['1280ms', '200ms'], ['280ms', '200ms']]);
  vi.advanceTimersByTime(1_659);
  expect(w.state()).toBe('on');
  vi.advanceTimersByTime(1);
  expect(w.state()).toBeUndefined();
  // Штрих у конца линии выходит за неё: в бюджет входит и он.
  expect(mount({ answer: 'on line tight', budgetMs: 600, children: chart.props.children.slice(0, 2).concat(<path key="end" data-ink="strike" data-ink-on={1} />) }).times())
    .toEqual([['250ms', '100ms'], ['0ms', '500ms'], ['500ms', '100ms']]);
});

test('afterMs — очередь начинается позже, бюджет её не сжимает', () => {
  const w = mount({ answer: 'after', budgetMs: 297.5, afterMs: 700 });
  expect(w.times()).toEqual([['700ms', '100ms'], ['840ms', '158ms']]);
  vi.advanceTimersByTime(1_090);
  expect(w.state()).toBe('on');
  vi.advanceTimersByTime(10);
  expect(w.state()).toBeUndefined();
});

test('data-ink-whole — один жест по частям: время одного штриха на всех, паузы только вокруг', () => {
  const quote = <span data-ink-whole="">{['no', 'one', 'can', 'mint'].map((word) => <Struck key={word} state="cracks">{word}</Struck>)}</span>;
  const w = mount({ answer: 'whole', children: <><Pen>ok</Pen>{quote}<Tick /></> });
  expect(w.times()).toEqual([['0ms', '200ms'], ['280ms', '50ms'], ['330ms', '50ms'], ['380ms', '50ms'], ['430ms', '50ms'], ['560ms', '200ms']]);
});

test('число в data-ink-whole — своё время жеста, сколько бы в нём ни было штрихов', () => {
  const crosses = (n: number) => <svg><g data-ink-whole={1_000}>{Array.from({ length: n }, (_, i) => <path key={i} data-ink="strike" />)}</g></svg>;
  for (const n of [4, 50]) {
    const w = mount({ answer: `own ${n}`, children: <>{crosses(n)}<Pen>ok</Pen></> });
    expect(w.times().slice(-2)).toEqual([[`${1_000 - 1_000 / n}ms`, `${1_000 / n}ms`], ['1080ms', '200ms']]);
  }
});

test('кружки карты — первыми и по порядку покупки, секунда на всех; кольцо и слова — после', () => {
  const w = mount({ answer: 'dots', children: <><svg><circle data-ink="dot" data-ink-order={2} /><circle data-ink="dot" data-ink-order={0} /><path data-ink="ring" /></svg><Pen>ok</Pen><svg><circle data-ink="dot" data-ink-order={1} /><circle data-ink="dot" data-ink-order={3} /></svg></> });
  expect(w.times()).toEqual([['500ms', '250ms'], ['0ms', '250ms'], ['1080ms', '300ms'], ['1460ms', '200ms'], ['250ms', '250ms'], ['750ms', '250ms']]);
});

test.each([[1160, 100], [350, 40]])('карта кошельков на %i px: очередь — по настоящей ширине, а не по телефону до измерения', (width, most) => {
  let resize = () => {};
  vi.stubGlobal('ResizeObserver', class { constructor(measure: () => void) { resize = measure; } observe() {} disconnect() {} });
  for (const members of [true, false]) {
    tab.doc.width = width;
    const wallets = Array.from({ length: 390 }, (_, i) => ({
      address: `0x${i.toString(16).padStart(64, '0')}`, supplyPct: members ? 5 / (i + 1) : null,
      ...(members && { boughtAt: i % 5 ? new Date(Date.UTC(2026, 0, 1, 0, 0, 390 - i)).toISOString() : null }),
    }));
    const groups = [{ id: 'linked-1', linked: true, supplyPct: 40, wallets, note: '390 linked wallets' }];
    const w = mount({ answer: `map ${width} ${members}`, budgetMs: 1_200, children: <WalletMap groups={groups} sold={new Set()} /> });
    const starts = (ink: string) => w.el.querySelectorAll('[data-ink]').filter(({ dataset }) => dataset.ink === ink)
      .sort((a, b) => Number(a.dataset.inkOrder) - Number(b.dataset.inkOrder)).map(({ vars }) => parseInt(vars['--ink-at']!));
    const [dots, rings, words] = [starts('dot'), starts('ring'), starts('word')];
    expect([w.state(), dots.length, rings.length, words.length]).toEqual(['on', members ? most : 0, members ? 2 : 1, members ? 2 : 1]);
    // Каждый позже предыдущего: по порядку покупки, потом кольца и слова. Без задержки — NaN, и сравнение не пройдёт.
    const queue = [...dots, ...rings, ...words];
    queue.forEach((at, i) => expect(at).toBeGreaterThan(queue[i - 1] ?? -1));
    // Пока перо пишет, карта стала уже (появилась полоса прокрутки): те же штрихи дорисовываются по той же очереди.
    tab.doc.width = width - 15;
    flushSync(resize);
    expect([...starts('dot'), ...starts('ring'), ...starts('word')]).toEqual(queue);
    w.unmount();
  }
});

test('answer={null} — ответа ждём: не пишем, а показанный раньше ответ потом сразу на месте', () => {
  const w = mount({ answer: null });
  expect([w.state(), vi.getTimerCount()]).toEqual([undefined, 0]);
  w.show({ answer: 'awaited' });
  expect(w.state()).toBe('on');
  w.show({ answer: null });
  expect([w.state(), vi.getTimerCount()]).toEqual([undefined, 0]);
  w.show({ answer: 'awaited' });
  expect(w.state()).toBeUndefined();
});

test('onDone: один раз — в конце, по нажатию или сразу, если писать нечего', () => {
  const onDone = vi.fn();
  const w = mount({ answer: 'end', onDone });
  vi.advanceTimersByTime(594);
  expect(onDone).not.toHaveBeenCalled();
  vi.runAllTimers();
  expect(onDone).toHaveBeenCalledTimes(1);
  w.show({ answer: 'pressed', onDone });
  tab.doc.dispatchEvent(new Event('pointerdown'));
  expect(onDone).toHaveBeenCalledTimes(2);
  w.show({ answer: 'print only', onDone, children: 'print' });
  expect([w.state(), onDone.mock.calls.length, vi.getTimerCount()]).toEqual([undefined, 3, 0]);
  // Не дописали и ушли — не конец.
  mount({ answer: 'left', onDone }).unmount();
  expect(onDone).toHaveBeenCalledTimes(3);
});

test('reduced motion — сразу готово', () => {
  tab.reduced = true;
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
  tab.doc.dispatchEvent(new Event('pointerdown'));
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

test('whenSeen из HTML сервера: до чего не долистали — ждёт показа, что уже на экране — не трогаем', () => {
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} });
  tab.doc.top = 799;
  const near = hydrate({ answer: 'on screen', cssMs: 1500, whenSeen: true });
  expect([near.before, near.state()]).toEqual([undefined, undefined]);
  tab.doc.top = 800;
  const far = hydrate({ answer: 'below', cssMs: 1500, whenSeen: true });
  expect([far.before, far.state()]).toEqual([undefined, 'wait']);
  near.unmount();
  far.unmount();
});

test('whenSeen без IntersectionObserver — сразу готово', () => {
  expect(mount({ answer: 'no-observer', whenSeen: true }).state()).toBeUndefined();
});
