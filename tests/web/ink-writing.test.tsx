import { readFileSync } from 'node:fs';
import { type ComponentProps, type ReactNode, StrictMode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import { Over, Pen, Struck, Tick } from '../../components/ink/marks.tsx';
import { Back } from '../../components/ink/text.tsx';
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
    /** [delay, duration] in document order. */
    times: () => el.querySelectorAll('[data-ink]').map((c) => [c.vars['--ink-at'], c.vars['--ink-for']]),
  };
}

test('new answer: delays follow the document order, at the end a single timer clears everything', () => {
  const w = mount({ answer: 'order', children: <><Struck amountUsd={2000} state="cracks" /><Pen>$707 back</Pen><Over how="ring" /><Pen>ok</Pen><Tick /></> });
  expect(w.state()).toBe('on');
  // 9 letters at 60 ms; a word is never shorter than 0.2 s; an 80 ms pause.
  expect(w.times()).toEqual([['0ms', '200ms'], ['280ms', '540ms'], ['900ms', '300ms'], ['1280ms', '200ms'], ['1560ms', '200ms']]);
  expect(vi.getTimerCount()).toBe(1);
  vi.advanceTimersByTime(1759);
  expect(w.state()).toBe('on');
  vi.advanceTimersByTime(200);
  expect(w.state()).toBeUndefined();
});

test('a long word takes at most 0.6 s, data-ink-order beats the document order', () => {
  const w = mount({ answer: 'explicit', children: <><path data-ink="line" data-ink-order={2} /><Pen>a long line written by the pen</Pen></> });
  expect(w.times()).toEqual([['680ms', '1000ms'], ['0ms', '600ms']]);
});

test('a caption with ink={false} is not written', () => {
  expect(renderToStaticMarkup(<Pen>a</Pen>)).toContain('data-ink="word"');
  expect(renderToStaticMarkup(<Pen ink={false}>a</Pen>)).not.toContain('data-ink');
});

test('the full text is in the markup from the first render', () => {
  const html = renderToStaticMarkup(<Writing answer="server"><Struck amountUsd={2000} state="cracks" /><Pen>$707 back</Pen></Writing>);
  expect(html.replace(/<[^>]+>/g, ' ')).toMatch(/\$2,000\s+\$707 back/);
  expect(mount({ answer: 'text' }).el.textContent).toBe('$2,000 $707 back');
});

test('the same key after unmounting has no animation, even if it was not finished', () => {
  const first = mount({ answer: 'again' });
  first.unmount();
  expect(vi.getTimerCount()).toBe(0);
  expect(mount({ answer: 'again' }).state()).toBeUndefined();
  expect(mount({ answer: 'another' }).state()).toBe('on');
});

/** The markup came from the server and React picked it up. `before` runs before hydration. */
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
  expect([box.childNodes[0] === sent, lost.mock.calls]).toEqual([true, []]);   // this is hydration, not a new render
  return {
    html, before, word, state: () => sent.attrs['data-writing'],
    show: (answer: string) => flushSync(() => root.render(words(answer))),
    unmount: () => flushSync(() => root.unmount()),
  };
}

test('words from the server HTML are neither hidden nor rewritten after hydration; the next ones are written', () => {
  const w = hydrate({ answer: 'from the server' });
  expect(w.html).toBe('<div><b data-ink="word">from the server</b></div>');
  expect([w.state(), w.word.vars['--ink-at'], vi.getTimerCount()]).toEqual([undefined, undefined, 0]);
  w.show('the answer');
  expect(w.state()).toBe('on');
  w.unmount();
});

test('cssMs: the server HTML is already being written and stroke times are left alone; the second time in a session everything is in place', () => {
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

test('a changed answer is written again, including a previous key; a re-render with the same one is not', () => {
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

test('StrictMode does not swallow the first animation', () => {
  expect(mount({ answer: 'strict' }, true).state()).toBe('on');
});

test('still finishes writing at once; an answer shown during dragging is not written later', () => {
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

// A slider step: the gesture on foreign words, the amount on the ruler, the word and the chart line.
type Kind = ComponentProps<typeof Struck>['state'];
const step = (amountUsd: number, state: Kind, other: Kind = state): Props => ({
  answer: `ruler-${amountUsd}`, still: true,
  children: <><Struck state={other!}>row</Struck><Struck live amountUsd={amountUsd} state={state!} /><Pen>$707 back</Pen><path data-ink="line" /></>,
});
/** What is drawn under the finger: position among [data-ink], delay, duration. */
const drawn = (w: ReturnType<typeof mount>) => w.el.querySelectorAll('[data-ink]')
  .flatMap((c, i) => ('data-ink-now' in c.attrs ? [[i, c.vars['--ink-at'], c.vars['--ink-for']]] : []));

test('still: the stroke kind of the ruler amount changed: only that one is drawn, at once and for 0.2 s', () => {
  const w = mount(step(1000, 'holds'));
  expect(drawn(w)).toEqual([]);
  w.show(step(1100, 'cracks'));
  expect([w.state(), drawn(w), vi.getTimerCount()]).toEqual([undefined, [[1, '0ms', '200ms']], 1]);
  vi.advanceTimersByTime(199);
  expect(drawn(w)).toHaveLength(1);
  vi.runAllTimers();
  expect(drawn(w)).toEqual([]);
  const css = readFileSync(new URL('../../components/ink/motion.css', import.meta.url), 'utf8');
  expect(css).toMatch(/\[data-ink-now\] \{ animation: ti-pen/);
});

test('still and cssMs: the stroke is drawn at once and the screen CSS keeps its duration', () => {
  const w = mount({ ...step(1000, 'holds'), cssMs: 750 });
  w.show({ ...step(1100, 'cracks'), cssMs: 750 });
  expect([w.state(), drawn(w), vi.getTimerCount()]).toEqual([undefined, [[1, '0ms', undefined]], 1]);
  // Only CSS knows how long the stroke takes, so it is cleared no earlier than its full time.
  vi.advanceTimersByTime(750);
  expect(drawn(w)).toHaveLength(1);
  vi.runAllTimers();
  expect(drawn(w)).toEqual([]);
});

test('still: the kind is the same or another stroke changed: no animation', () => {
  const w = mount(step(1000, 'cracks'));
  w.show(step(1100, 'cracks'));
  w.show(step(1200, 'cracks', 'through'));
  expect([w.state(), drawn(w), vi.getTimerCount()]).toEqual([undefined, [], 0]);
});

test('still: the next step and a release with the same kind neither cut the stroke off nor start it again', () => {
  const w = mount(step(1000, 'holds'));
  w.show(step(1100, 'cracks'));
  const set = vi.spyOn(w.el.querySelector('[data-ink-live]')!, 'setAttribute');
  vi.advanceTimersByTime(100);
  w.show(step(1200, 'cracks'));
  w.show({ ...step(1200, 'cracks'), still: false });
  expect([drawn(w).length, set.mock.calls.filter(([name]) => name === 'data-ink-now').length]).toEqual([1, 0]);
  // The end counts from the first step, not from the last one.
  vi.advanceTimersByTime(200);
  expect([w.state(), drawn(w)]).toEqual([undefined, []]);
});

test('still: the kind changed again, so the stroke is drawn from the start; a new answer after the release writes everything', () => {
  const w = mount(step(1000, 'holds'));
  w.show(step(1100, 'cracks'));
  vi.advanceTimersByTime(150);
  w.show(step(1200, 'through'));
  vi.advanceTimersByTime(199);
  expect([drawn(w).length, vi.getTimerCount()]).toEqual([1, 1]);
  w.show({ ...step(1300, 'through'), still: false });
  expect([w.state(), drawn(w), vi.getTimerCount()]).toEqual(['on', [], 1]);
});

test('still and reduced motion: the new stroke kind is ready at once', () => {
  tab.reduced = true;
  const w = mount(step(1000, 'holds'));
  w.show(step(1100, 'cracks'));
  expect([w.state(), drawn(w), vi.getTimerCount()]).toEqual([undefined, [], 0]);
});

test.each(['pointerdown', 'keydown'])('%s finishes the rest and is not cancelled itself', (type) => {
  const w = mount({ answer: type });
  const event = new Event(type, { cancelable: true });
  const page = vi.fn();
  tab.doc.addEventListener(type, page);
  tab.doc.dispatchEvent(event);
  expect([w.state(), vi.getTimerCount()]).toEqual([undefined, 0]);
  expect([event.defaultPrevented, page.mock.calls.length]).toEqual([false, 1]);
});

test('budgetMs compresses strokes and pauses in the same proportion and does not stretch a short answer', () => {
  // 200 + 80 + 540 = 820 ms.
  expect(mount({ answer: 'tight', budgetMs: 410 }).times()).toEqual([['0ms', '100ms'], ['140ms', '270ms']]);
  expect(mount({ answer: 'loose', budgetMs: 5000 }).times()).toEqual([['0ms', '200ms'], ['280ms', '540ms']]);
});

test('data-ink-on: the stroke waits for its part of the line and neither lengthens nor moves the queue', () => {
  const chart = <><path data-ink="strike" data-ink-on={0.5} /><path data-ink="line" /><Pen>ok</Pen><path data-ink="strike" data-ink-on={1} /><path data-ink="strike" data-ink-on={0} /></>;
  const w = mount({ answer: 'on line', children: <><Pen>ok</Pen>{chart}</> });
  expect(w.times()).toEqual([['0ms', '200ms'], ['780ms', '200ms'], ['280ms', '1000ms'], ['1360ms', '200ms'], ['1280ms', '200ms'], ['280ms', '200ms']]);
  vi.advanceTimersByTime(1_659);
  expect(w.state()).toBe('on');
  vi.advanceTimersByTime(1);
  expect(w.state()).toBeUndefined();
  // A stroke at the end of the line goes past it: it is part of the budget too.
  expect(mount({ answer: 'on line tight', budgetMs: 600, children: chart.props.children.slice(0, 2).concat(<path key="end" data-ink="strike" data-ink-on={1} />) }).times())
    .toEqual([['250ms', '100ms'], ['0ms', '500ms'], ['500ms', '100ms']]);
});

test('afterMs: the queue starts later and the budget does not compress it', () => {
  const w = mount({ answer: 'after', budgetMs: 410, afterMs: 700 });
  expect(w.times()).toEqual([['700ms', '100ms'], ['840ms', '270ms']]);
  vi.advanceTimersByTime(1_200);
  expect(w.state()).toBe('on');
  vi.advanceTimersByTime(10);
  expect(w.state()).toBeUndefined();
});

test('data-ink-whole: one gesture in parts: all share the time of one stroke, pauses are only around it', () => {
  const quote = <span data-ink-whole="">{['no', 'one', 'can', 'mint'].map((word) => <Struck key={word} state="cracks">{word}</Struck>)}</span>;
  const w = mount({ answer: 'whole', children: <><Pen>ok</Pen>{quote}<Tick /></> });
  expect(w.times()).toEqual([['0ms', '200ms'], ['280ms', '50ms'], ['330ms', '50ms'], ['380ms', '50ms'], ['430ms', '50ms'], ['560ms', '200ms']]);
});

test("a number in data-ink-whole is the gesture's own time, however many strokes it has", () => {
  const crosses = (n: number) => <svg><g data-ink-whole={1_000}>{Array.from({ length: n }, (_, i) => <path key={i} data-ink="strike" />)}</g></svg>;
  for (const n of [4, 50]) {
    const w = mount({ answer: `own ${n}`, children: <>{crosses(n)}<Pen>ok</Pen></> });
    expect(w.times().slice(-2)).toEqual([[`${1_000 - 1_000 / n}ms`, `${1_000 / n}ms`], ['1080ms', '200ms']]);
  }
});

test('map circles come first in buy order and share one second; the ring and the words come after', () => {
  const w = mount({ answer: 'dots', children: <><svg><circle data-ink="dot" data-ink-order={2} /><circle data-ink="dot" data-ink-order={0} /><path data-ink="ring" /></svg><Pen>ok</Pen><svg><circle data-ink="dot" data-ink-order={1} /><circle data-ink="dot" data-ink-order={3} /></svg></> });
  expect(w.times()).toEqual([['500ms', '250ms'], ['0ms', '250ms'], ['1080ms', '300ms'], ['1460ms', '200ms'], ['250ms', '250ms'], ['750ms', '250ms']]);
});

test.each([[1160, 100], [350, 40]])('wallet map at %i px: the queue follows the real width, not the phone width used before measuring', (width, most) => {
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
    // Each one is later than the previous: in buy order, then rings and words. Without a delay it is NaN and the
    // comparison fails.
    const queue = [...dots, ...rings, ...words];
    queue.forEach((at, i) => expect(at).toBeGreaterThan(queue[i - 1] ?? -1));
    // The map got narrower while the pen was writing (a scrollbar appeared): the same strokes finish in the same
    // queue.
    tab.doc.width = width - 15;
    flushSync(resize);
    expect([...starts('dot'), ...starts('ring'), ...starts('word')]).toEqual(queue);
    w.unmount();
  }
});

test('answer={null} waits for an answer: nothing is written, and an answer shown before is then in place at once', () => {
  const w = mount({ answer: null });
  expect([w.state(), vi.getTimerCount()]).toEqual([undefined, 0]);
  w.show({ answer: 'awaited' });
  expect(w.state()).toBe('on');
  w.show({ answer: null });
  expect([w.state(), vi.getTimerCount()]).toEqual([undefined, 0]);
  w.show({ answer: 'awaited' });
  expect(w.state()).toBeUndefined();
});

test('onDone: once, at the end, on a press or at once when there is nothing to write', () => {
  const onDone = vi.fn();
  const w = mount({ answer: 'end', onDone });
  vi.advanceTimersByTime(819);
  expect(onDone).not.toHaveBeenCalled();
  vi.runAllTimers();
  expect(onDone).toHaveBeenCalledTimes(1);
  w.show({ answer: 'pressed', onDone });
  tab.doc.dispatchEvent(new Event('pointerdown'));
  expect(onDone).toHaveBeenCalledTimes(2);
  w.show({ answer: 'print only', onDone, children: 'print' });
  expect([w.state(), onDone.mock.calls.length, vi.getTimerCount()]).toEqual([undefined, 3, 0]);
  // Leaving before it is finished is not the end.
  mount({ answer: 'left', onDone }).unmount();
  expect(onDone).toHaveBeenCalledTimes(3);
});

test('reduced motion: ready at once', () => {
  tab.reduced = true;
  const w = mount({ answer: 'reduced' });
  expect([w.state(), vi.getTimerCount()]).toEqual([undefined, 0]);
  const css = readFileSync(new URL('../../components/ink/motion.css', import.meta.url), 'utf8');
  const [, media, rest] = css.match(/@media screen and \(prefers-reduced-motion: no-preference\) \{([\s\S]*?)\n\}([\s\S]*)/)!;
  expect(media).toContain('animation: ti-pen');
  expect(rest).not.toMatch(/animation/);
});

/** Kept for the whole file: writing.tsx creates its observer once. */
const observers: { seen: (isIntersecting: boolean, ...targets: El[]) => void; targets: Set<unknown> }[] = [];
const observe = () => vi.stubGlobal('IntersectionObserver', class {
  targets = new Set<unknown>();
  constructor(callback: (entries: unknown[]) => void) {
    observers.push({ targets: this.targets, seen: (isIntersecting, ...targets) => callback(targets.map((target) => ({ target, isIntersecting }))) });
  }
  observe(el: unknown) { this.targets.add(el); }
  unobserve(el: unknown) { this.targets.delete(el); }
});

test('whenSeen: a row waits until it is shown, all wrappers share one observer', () => {
  observe();
  const [a, b] = [mount({ answer: 'row-a', whenSeen: true }), mount({ answer: 'row-b', whenSeen: true })];
  expect(observers).toHaveLength(1);
  const { seen, targets } = observers[0]!;
  seen(false, a.el);
  // A press (scrolling with a finger starts with one too) does not touch a waiting row.
  tab.doc.dispatchEvent(new Event('pointerdown'));
  expect([a.state(), b.state(), vi.getTimerCount()]).toEqual(['wait', 'wait', 0]);
  seen(true, a.el);
  expect([a.state(), b.state()]).toEqual(['on', 'wait']);
  vi.runAllTimers();
  expect([a.state(), b.state()]).toEqual([undefined, 'wait']);
  // A row that was not shown does not count as shown.
  b.unmount();
  expect(targets.size).toBe(0);
  expect(mount({ answer: 'row-b', whenSeen: true }).state()).toBe('wait');
});

test('rows shown together are written one after another, the last one starts within 0.65 s', () => {
  observe();
  for (const [count, last] of [[3, 260], [10, 585]] as const) {
    const rows = Array.from({ length: count }, (_, i) => mount({ answer: `together ${count} ${i}`, whenSeen: true }));
    observers[0]!.seen(true, ...rows.map(({ el }) => el));
    const starts = rows.map(({ el }) => parseInt(el.vars['--ink-row']!));
    expect([starts[0], starts.at(-1)]).toEqual([0, last]);
    starts.slice(1).forEach((at, i) => expect(at).toBeGreaterThan(starts[i]!));
    // The order inside a row stays the same: its delay is added to all of its strokes.
    expect(rows.map((row) => row.times())).toEqual(rows.map(() => [['0ms', '200ms'], ['280ms', '540ms']]));
    vi.advanceTimersByTime(starts[0]! + 920);
    expect([rows[0]!.state(), rows.at(-1)!.state()]).toEqual([undefined, 'on']);
    vi.advanceTimersByTime(last);
    expect(rows.at(-1)!.state()).toBeUndefined();
  }
});

test('inTurn: a row waits for the ones before it, whether they come together or a little later, and never longer than 0.65 s', () => {
  const lateOf = (key: string) => parseInt(mount({ answer: key, inTurn: true }).el.vars['--ink-row']!);
  expect(['a', 'b', 'c'].map((key) => lateOf(`turn ${key}`))).toEqual([0, 130, 260]);
  vi.advanceTimersByTime(100);
  expect(lateOf('turn later')).toBe(290);
  expect(['d', 'e', 'f', 'g'].map((key) => lateOf(`turn ${key}`))).toEqual([420, 550, 650, 650]);
  // Nobody is writing any more: there is nobody to wait for.
  vi.advanceTimersByTime(2_000);
  expect(lateOf('turn alone')).toBe(0);
});

test('whenSeen from server HTML: what was not scrolled to waits to be shown, what is already on screen is left alone', () => {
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

test('whenSeen without IntersectionObserver: ready at once', () => {
  expect(mount({ answer: 'no-observer', whenSeen: true }).state()).toBeUndefined();
});

describe('keep: an answer that comes in parts', () => {
  /** "reading the pool" stands where the amount will be; an empty phrase is one that is not awaited any more. */
  const answer = (back?: string, even = '43%', phrase = '') => (
    <>{back && <><Struck amountUsd={1000} state="through" /><Pen>{back}<Back /></Pen><Pen>{even}</Pen></>}<Pen className="phrase">{phrase}</Pen></>
  );
  const kept = (w: ReturnType<typeof mount>) => w.el.querySelectorAll('[data-ink]').map((c) => 'data-ink-kept' in c.attrs);
  const later = (w: ReturnType<typeof mount>, key: string, children: ReactNode, props: Partial<Props> = {}) => w.show({ answer: key, keep: true, children, ...props });

  test('what is on the paper stays, only the other digits are written; everything outdated is erased at once', () => {
    const w = mount({ answer: 'keep own', keep: true, children: answer('$698') });
    expect(w.times().slice(0, 3)).toEqual([['0ms', '200ms'], ['280ms', '540ms'], ['900ms', '200ms']]);
    vi.advanceTimersByTime(1_300);
    expect(w.state()).toBeUndefined();
    later(w, 'keep linked', answer('$172', '481%'));
    expect(kept(w)).toEqual([true, false, false, true]);
    // 0.14 s to erase both, "172" is written in 0.2 s, then "81%" behind the "4" that stays.
    expect(w.times().slice(1, 3)).toEqual([['0ms', '340ms'], ['0ms', '620ms']]);
    expect(w.state()).toBe('on');
    vi.advanceTimersByTime(719);
    expect(w.state()).toBe('on');
    vi.advanceTimersByTime(1);
    expect(w.state()).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  test('the next part comes while the pen writes: a stroke that has begun goes on, a word that has not is written once', () => {
    const w = mount({ answer: 'keep early', keep: true, children: answer('$698') });
    vi.advanceTimersByTime(50);
    later(w, 'keep early 2', answer('$172'));
    expect(kept(w)).toEqual([false, false, false, false]);
    // The scribble needs 150 ms more, then a pause.
    expect(w.times().slice(0, 3)).toEqual([['0ms', '200ms'], ['230ms', '540ms'], ['850ms', '200ms']]);
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(1_150);
    expect(w.state()).toBeUndefined();
  });

  test('nothing to write: the same picture for a new answer; a touch finishes the rest', () => {
    const w = mount({ answer: 'keep same', keep: true, children: answer('$698') });
    vi.advanceTimersByTime(300);
    tab.doc.dispatchEvent(new Event('pointerdown'));
    expect(w.state()).toBeUndefined();
    const onDone = vi.fn();
    later(w, 'keep same 2', answer('$698'), { onDone });
    expect(w.state()).toBeUndefined();
    expect(onDone).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  test('waits: the phrase is written every time and erased right before the amount takes its place', () => {
    const wait = { answer: 'keep wait', keep: true, waits: true, cssMs: 1_140, children: answer(undefined, undefined, 'reading the pool') };
    for (const first of [true, false]) {
      const w = mount(wait);
      expect(w.state()).toBe('on');
      // The CSS sets the time of the phrase.
      expect(w.times()).toEqual([[undefined, undefined]]);
      vi.advanceTimersByTime(1_240);
      expect(w.state()).toBeUndefined();
      later(w, 'keep waited', answer('$698'));
      // The second time the answer is in place at once.
      expect(w.state()).toBe(first ? 'on' : undefined);
      if (first) expect(w.times()).toEqual([['0ms', '200ms'], ['280ms', '540ms'], ['900ms', '200ms'], ['140ms', '140ms']]);
      // "Try again" waits on the same page: the phrase takes its time from the CSS again.
      later(w, 'keep wait', wait.children, { waits: true, cssMs: 1_140 });
      expect(w.state()).toBe('on');
      expect(w.times()).toEqual([[undefined, undefined]]);
      w.unmount();
      expect(vi.getTimerCount()).toBe(0);
    }
  });

  test('data-ink-once: the pen writes it once, a later value is in place at once', () => {
    const rows = (...sums: string[]) => <>{sums.map((sum, i) => <b key={i} data-ink="word" data-ink-once="">{sum}</b>)}</>;
    const w = mount({ answer: 'keep rows', keep: true, children: rows('$698') });
    vi.advanceTimersByTime(1_000);
    later(w, 'keep rows 2', rows('$690', '$172'));
    expect(kept(w)).toEqual([true, false]);
    expect(w.times()[1]).toEqual(['0ms', '240ms']);
  });

  test('while a person drags and with reduced motion it is in place at once, and that is what the next part is compared with', () => {
    const w = mount({ answer: 'keep drag', keep: true, children: answer('$698') });
    later(w, 'keep drag 2', answer('$640'), { still: true });
    expect(w.state()).toBeUndefined();
    later(w, 'keep drag 3', answer('$641', '44%'));
    expect(kept(w)).toEqual([true, false, false, true]);
    expect(w.times().slice(1, 3)).toEqual([['0ms', '340ms'], ['0ms', '620ms']]);
    tab.reduced = true;
    later(w, 'keep drag 4', answer('$172'));
    expect(w.state()).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  test('StrictMode, null and another keep: no timer is left behind', () => {
    const w = mount({ answer: 'keep strict', keep: true, children: answer('$698') }, true);
    expect(w.state()).toBe('on');
    expect(vi.getTimerCount()).toBe(1);
    w.show({ answer: null, keep: true, children: answer() });
    expect(w.state()).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
    // After a retry nothing is left on the paper: the answer is written from the start.
    later(w, 'keep strict 2', answer('$698'));
    expect(kept(w)).toEqual([false, false, false, false]);
    w.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
