// The field of the top bar: sending, cancelling and the list under it. The real react-dom mounts it, requests go to
// fetch.
import { type ReactNode, use, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Find } from '../../components/top-bar/find';
import { TokenView } from '../../components/token-screen/view';
import { lately, type Opened, useNowOpened, useOpened } from '../../components/top-bar/opened';
import { curve, token } from '../../e2e/mocks';
import { browser, type El } from './dom.ts';

const nav = vi.hoisted(() => ({ push: vi.fn(), path: '/', open: undefined as unknown as (page: Promise<string>) => void }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: nav.push }), usePathname: () => nav.path }));
// Next link prefetching needs a real browser.
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));

/** The real one: timers are fake in the tests, but response parsing and the React scheduler are not. */
const turn = setImmediate;
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise(turn); };
const tab = browser();
const LOFI = `0x${'f2'.repeat(32)}::LOFI::LOFI`;

let replies: (() => void)[];
let signals: AbortSignal[];
let asked: string[];
let unmount: () => void;
const reply = async (i: number) => {
  replies[i]!();
  await settle();
};
/** The response arrives when the test says so, even after a cancellation: this shows that it is not applied. */
const answers = (answer: (text: string) => unknown) => vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
  signals.push(init.signal!);
  const { text } = JSON.parse(init.body as string) as { text: string };
  asked.push(text);
  return new Promise((resolve) => replies.push(() => resolve(Response.json(answer(text)))));
});
beforeEach(() => {
  nav.path = '/';
  nav.push.mockClear();
  replies = [];
  signals = [];
  asked = [];
  vi.stubGlobal('requestAnimationFrame', () => 0);
  const kept: Record<string, string> = {};
  vi.stubGlobal('localStorage', { getItem: (key: string) => kept[key] ?? null, setItem: (key: string, value: string) => { kept[key] = value; } });
  answers((address) => ({ kind: 'wallet', address }));
});
afterEach(() => unmount());

function Screen({ opened }: { opened?: Opened }) {
  useOpened(opened);
  return null;
}
/** Like the real router: the old page stays until the new one has come. */
function Router() {
  const [page, setPage] = useState<Promise<string>>();
  nav.open = setPage;
  return page ? use(page) : null;
}
/** The bar and the screen under it. `opened` is what the screen called itself. */
function panel(opened?: Opened) {
  const box = tab.doc.createElement('div');
  const root = createRoot(box as unknown as Element);
  let now = opened;
  const render = (next = now) => {
    now = next;
    flushSync(() => root.render(<><Find /><Screen opened={next} /><Router /></>));
    flushSync(() => {});   // the screen names itself in an effect: the bar learns about it in the next pass
  };
  render();
  unmount = () => flushSync(() => root.unmount());
  const nodes = (el: El): El[] => el.childNodes.flatMap((c) => [c, ...nodes(c)]);
  const one = (name: string) => nodes(box).find((el) => el.nodeName === name)!;
  // React needs a real browser for an input field and this DOM has no bubbling, so the handler itself is called.
  const on = (el: El, name: string, event: object = {}) => {
    const props = Object.entries(el).find(([key]) => key.startsWith('__reactProps'))![1] as Record<string, (event: object) => void>;
    flushSync(() => props[name]!(event));
  };
  /** What is in the field: the DOM here does not store the value, so take what was passed to it. */
  const value = () => (Object.entries(one('INPUT')).find(([key]) => key.startsWith('__reactProps'))![1] as { value: string }).value;
  return {
    render, value,
    focus: () => on(one('INPUT'), 'onFocus'),
    type: (text: string) => {
      on(one('INPUT'), 'onFocus');
      on(one('INPUT'), 'onChange', { target: { value: text } });
    },
    submit: () => on(one('FORM'), 'onSubmit', { preventDefault() {} }),
    escape: () => on(one('FORM'), 'onKeyDown', { key: 'Escape' }),
    /** A press outside the field or inside it. */
    press: (target: El) => flushSync(() => { tab.doc.dispatchEvent(Object.defineProperty(new Event('pointerdown'), 'target', { value: target })); }),
    field: () => one('INPUT'),
    list: () => box.querySelector('.drop')?.textContent,
    /** What the pen underlines. */
    asked: () => box.querySelector('.ti-asked')?.textContent,
    line: () => box.querySelector('.ti-progress')?.attrs['data-got'],
    says: () => nodes(box).find((el) => el.attrs.role === 'status')!.textContent,
    kind: () => box.querySelector('.q-kind')?.textContent,
  };
}

test('sending from the bar: a transition, the field and the answer are cleared', async () => {
  const bar = panel();
  bar.type('0xa1');
  bar.submit();
  expect([bar.asked(), bar.list(), bar.says()]).toEqual(['0xa1', undefined, 'Loading answer…']);
  await reply(0);
  expect(nav.push).toHaveBeenCalledExactlyOnceWith('/w/0xa1');
  expect(bar.value()).toBe('');
  expect([bar.asked(), bar.list(), bar.says()]).toEqual([undefined, undefined, '']);
});

test('the question stays in the field, underlined, until the page has opened', async () => {
  const bar = panel();
  let opens: (text: string) => void;
  nav.push.mockImplementationOnce(() => nav.open(new Promise((resolve) => { opens = resolve; })));
  bar.type('0xa1');
  bar.submit();
  await reply(0);
  expect(nav.push).toHaveBeenCalledOnce();
  expect([bar.value(), bar.asked(), bar.list()]).toEqual(['0xa1', '0xa1', undefined]);
  bar.submit();
  bar.press(tab.doc.head);
  expect([bar.value(), asked]).toEqual(['0xa1', ['0xa1']]);
  opens!('');
  await settle();
  expect([bar.value(), bar.asked(), bar.list()]).toEqual(['', undefined, undefined]);
});

test('an answer to choose from opens the list, and the line is gone', async () => {
  answers(() => ({ kind: 'unclear' }));
  const bar = panel();
  bar.type('hm');
  bar.submit();
  await reply(0);
  expect(bar.list()).toContain('could not tell what this is');
  expect(bar.says()).toBe('');
  expect(bar.line()).toBe('all');
});

test("no coin has this ticker: the 'nothing found' page; the answer to the question stays under the field", async () => {
  answers(() => ({ kind: 'choose', options: [], amountUsd: 500, stamp: { source: 'GeckoTerminal', at: '' } }));
  const bar = panel();
  for (const [i, value] of ['$NOPE 1,500', 'nope', 'is NOPE any good'].entries()) {
    bar.type(value);
    bar.submit();
    await reply(i);
  }
  expect(nav.push.mock.calls).toEqual([['/t/NOPE'], ['/t/nope']]);
  expect(bar.list()).toBeTruthy();
  expect(bar.list()).not.toContain('Enter');   // this is the answer, not the row for a new text
});

test("'/' moves to the field, text pasted outside fields gets into it; text from another field is not taken", () => {
  const bar = panel();
  const send = (event: Event, more: object, target?: object) => {
    if (target) Object.defineProperty(event, 'target', { value: target });
    flushSync(() => { tab.doc.dispatchEvent(Object.assign(event, more)); });
  };
  const paste = { clipboardData: { getData: () => '  0xa1\n' } };
  const other = { closest: () => ({}) };
  tab.doc.activeElement = null;
  send(new Event('keydown'), { key: '/' }, other);
  send(new Event('paste'), paste, other);
  expect(tab.doc.activeElement).toBeNull();
  send(new Event('keydown'), { key: '/' });
  expect(tab.doc.activeElement).toBe(bar.field());
  bar.focus();
  send(new Event('paste'), paste);
  expect(bar.value()).toBe('0xa1');
});

test('the path under the bar changed: the field is closed and has no focus, otherwise what is typed in it would not be visible', async () => {
  const bar = panel();
  bar.field().focus();
  bar.type('0xa1');
  nav.path = '/w';
  bar.render();
  await settle();
  expect(bar.list()).toBeUndefined();
  expect(tab.doc.activeElement).toBeNull();
});

test('Escape during loading cancels the request: a late response neither navigates nor erases the input', async () => {
  const bar = panel();
  bar.type('0xa1');
  bar.submit();
  bar.escape();
  expect(signals[0]!.aborted).toBe(true);
  bar.type('0xb2');
  await reply(0);
  expect(nav.push).not.toHaveBeenCalled();
  expect(bar.value()).toBe('0xb2');
  expect(bar.list()).toContain('0xb2Enter');   // the row for a new text, not the late response

  bar.submit();
  await reply(1);
  expect(nav.push).toHaveBeenCalledExactlyOnceWith('/w/0xb2');
});

test('leaving the screen during loading cancels the request: a late response does not navigate', async () => {
  const bar = panel();
  bar.type('0xa1');
  bar.submit();
  unmount();
  expect(signals[0]!.aborted).toBe(true);
  await reply(0);
  expect(nav.push).not.toHaveBeenCalled();
});

test('a path change under the same bar cancels the request and removes the loading state', async () => {
  const bar = panel();
  bar.type('0xa1');
  bar.submit();
  nav.path = '/t/other';
  bar.render();
  await settle();
  expect(signals[0]!.aborted).toBe(true);
  expect(bar.list()).toBeUndefined();
  await reply(0);
  expect(nav.push).not.toHaveBeenCalled();
});

test('an empty field shows examples and tokens, with a word a single row; a press outside closes the list', async () => {
  const bar = panel();
  expect(bar.list()).toBeUndefined();
  bar.focus();
  expect(bar.list()).toContain('Sample tokensUNI');
  expect(bar.list()).toContain('You can pasteA token and an amount');
  bar.type('$LOFI 500');
  expect(bar.list()).toBe('Token$LOFI 500Enter');
  await settle();
  bar.press(bar.field());
  expect(bar.list()).toBeTruthy();
  bar.press(tab.doc.head);
  expect(bar.list()).toBeUndefined();
  expect(asked).toEqual([]);   // nothing is requested before Enter
});

test('while waiting for a response a press outside does not close the field: the answer must be visible', async () => {
  answers(() => ({ kind: 'unclear' }));
  const bar = panel();
  bar.type('hm');
  bar.submit();
  await settle();
  bar.press(tab.doc.head);
  expect([bar.value(), bar.asked()]).toEqual(['hm', 'hm']);
  await reply(0);
  expect(bar.list()).toBeTruthy();
});

test('a new text cancels the previous request', async () => {
  const bar = panel();
  bar.type('0xa1');
  bar.submit();
  bar.type('0xa1b');
  expect(signals[0]!.aborted).toBe(true);
  await reply(0);
  expect(nav.push).not.toHaveBeenCalled();
  expect(bar.value()).toBe('0xa1b');
});

const buying = (amountUsd: number, back?: number, own = false): Opened => ({
  what: 'Buying', text: `LOFI for $${amountUsd.toLocaleString('en-US')}`, back, own, coin: { coinType: LOFI, symbol: 'LOFI', amountUsd },
});

test('at the top of the page the field is empty, lower down it names what is open; another amount asks for the same coin by address', async () => {
  Object.assign(window, { scrollY: 0 });
  const bar = panel(buying(2_000, 19));
  expect([bar.kind(), bar.value()]).toEqual([undefined, '']);
  Object.assign(window, { scrollY: 900 });
  bar.render();
  expect([bar.kind(), bar.value()]).toEqual(['Buying', 'LOFI for $2,000']);

  bar.focus();
  expect(bar.list()).toContain('You can paste');   // what was in the field is not a question
  bar.submit();
  expect(asked).toEqual([]);
  for (const text of ['LOFI for $5,000', 'LOFI 5k', 'LOFI for fun', 'LOFIX 500']) {
    bar.type(text);
    bar.submit();
    await reply(asked.length - 1);
  }
  expect(asked).toEqual([`${LOFI} $5,000`, `${LOFI} 5k`, 'LOFI for fun', 'LOFIX 500']);
});

test('recent checks: one per coin; no amount, an own scenario and a moving slider do not count', () => {
  const kept = (amountUsd: number, backUsd: number) => [{ coinType: LOFI, symbol: 'LOFI', amountUsd, backUsd }];
  const bar = panel(buying(2_000, 19));
  vi.advanceTimersByTime(5_000);
  bar.render(buying(3_000));
  vi.advanceTimersByTime(5_000);
  bar.render(buying(4_000, 7, true));
  vi.advanceTimersByTime(5_000);
  bar.render(buying(5_000, 6));
  vi.advanceTimersByTime(300);
  expect(lately.read()).toEqual(kept(2_000, 19));
  bar.render(buying(6_000, 5));
  vi.advanceTimersByTime(5_000);
  expect(lately.read()).toEqual(kept(6_000, 5));
  bar.focus();
  expect(bar.list()).toContain('Checked latelyLOFI for $6,000$5 back');
});

test('coins in hand worth less than a dollar: the token screen names them to the bar with cents', () => {
  const noop = () => {};
  const handlers = { onAmount: noop, onSettled: noop, onOutcome: noop, onHolding: noop, onCheck: noop, onFix: noop, onClose: noop, onExplain: noop, onRetry: noop, onOwn: noop };
  let says: string | undefined;
  const Bar = () => { says = useNowOpened()?.text; return null; };
  const root = createRoot(tab.doc.createElement('div') as unknown as Element);
  unmount = () => flushSync(() => root.unmount());
  // The pool has $60k and 60M coins, so 500 coins are worth half a dollar.
  flushSync(() => root.render(<><TokenView {...handlers} coinType={LOFI} state={{ token: { data: token() }, curve: { data: curve }, clusters: {}, amountUsd: 1_000, holding: 500 }} /><Bar /></>));
  flushSync(() => {});
  expect(says).toBe('LOFI for $0.50');
});
