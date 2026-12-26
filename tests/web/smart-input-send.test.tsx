// Поле верхней панели: отправка, отмена и список под ним. Монтирует его настоящий react-dom, запросы — на fetch.
import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Find } from '../../components/top-bar/find';
import { TokenView } from '../../components/token-screen/view';
import { lately, type Opened, useNowOpened, useOpened } from '../../components/top-bar/opened';
import { curve, token } from '../../e2e/mocks';
import { browser, type El } from './dom.ts';

const nav = vi.hoisted(() => ({ push: vi.fn(), path: '/' }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: nav.push }), usePathname: () => nav.path }));
// Предзагрузке ссылок Next нужен настоящий браузер.
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));

/** Настоящий: в тестах таймеры фейковые, а разбор ответа и планировщик React — нет. */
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
/** Ответ приходит по команде теста и даже после отмены: так проверяем, что его не применяют. */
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
/** Панель и экран под ней. `opened` — чем экран себя назвал. */
function panel(opened?: Opened) {
  const box = tab.doc.createElement('div');
  const root = createRoot(box as unknown as Element);
  let now = opened;
  const render = (next = now) => {
    now = next;
    flushSync(() => root.render(<><Find /><Screen opened={next} /></>));
    flushSync(() => {});   // экран называет себя в эффекте: панель узнаёт о нём следующим проходом
  };
  render();
  unmount = () => flushSync(() => root.unmount());
  const nodes = (el: El): El[] => el.childNodes.flatMap((c) => [c, ...nodes(c)]);
  const one = (name: string) => nodes(box).find((el) => el.nodeName === name)!;
  // Полю ввода React нужен настоящий браузер, а всплытия в этом DOM нет: зовём сам обработчик.
  const on = (el: El, name: string, event: object = {}) => {
    const props = Object.entries(el).find(([key]) => key.startsWith('__reactProps'))![1] as Record<string, (event: object) => void>;
    flushSync(() => props[name]!(event));
  };
  /** Что стоит в поле: DOM здесь значение не хранит, берём то, что ему передали. */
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
    /** Нажали мимо поля или в нём самом. */
    press: (target: El) => flushSync(() => { tab.doc.dispatchEvent(Object.defineProperty(new Event('pointerdown'), 'target', { value: target })); }),
    field: () => one('INPUT'),
    list: () => box.querySelector('.drop')?.textContent,
    kind: () => box.querySelector('.q-kind')?.textContent,
  };
}

test('отправка из панели: переход, поле и ответ очищены', async () => {
  const bar = panel();
  bar.type('0xa1');
  bar.submit();
  expect(bar.list()).toBeTruthy();
  await reply(0);
  expect(nav.push).toHaveBeenCalledExactlyOnceWith('/w/0xa1');
  expect(bar.value()).toBe('');
  expect(bar.list()).toBeUndefined();
});

test('тикера нет ни у одной монеты — страница «ничего не нашли»; ответ на вопрос остаётся под полем', async () => {
  answers(() => ({ kind: 'choose', options: [], amountUsd: 500, stamp: { source: 'GeckoTerminal', at: '' } }));
  const bar = panel();
  for (const [i, value] of ['$NOPE 1,500', 'nope', 'is NOPE any good'].entries()) {
    bar.type(value);
    bar.submit();
    await reply(i);
  }
  expect(nav.push.mock.calls).toEqual([['/t/NOPE'], ['/t/nope']]);
  expect(bar.list()).toBeTruthy();
  expect(bar.list()).not.toContain('Enter');   // это ответ, а не строка для нового текста
});

test('«/» ставит в поле, вставленное мимо полей попадает в него; из чужого поля не забираем', () => {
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

test('сменился путь под панелью — поле закрыто и без фокуса: иначе набранного в нём не видно', async () => {
  const bar = panel();
  bar.field().focus();
  bar.type('0xa1');
  nav.path = '/w';
  bar.render();
  await settle();
  expect(bar.list()).toBeUndefined();
  expect(tab.doc.activeElement).toBeNull();
});

test('Escape во время загрузки отменяет запрос: поздний ответ не уводит и не стирает ввод', async () => {
  const bar = panel();
  bar.type('0xa1');
  bar.submit();
  bar.escape();
  expect(signals[0]!.aborted).toBe(true);
  bar.type('0xb2');
  await reply(0);
  expect(nav.push).not.toHaveBeenCalled();
  expect(bar.value()).toBe('0xb2');
  expect(bar.list()).toContain('0xb2Enter');   // строка для нового текста, а не поздний ответ

  bar.submit();
  await reply(1);
  expect(nav.push).toHaveBeenCalledExactlyOnceWith('/w/0xb2');
});

test('уход с экрана во время загрузки отменяет запрос: поздний ответ не уводит', async () => {
  const bar = panel();
  bar.type('0xa1');
  bar.submit();
  unmount();
  expect(signals[0]!.aborted).toBe(true);
  await reply(0);
  expect(nav.push).not.toHaveBeenCalled();
});

test('смена пути под той же панелью отменяет запрос и убирает загрузку', async () => {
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

test('пустое поле показывает примеры и токены, со словом — одну строку; нажатие мимо закрывает список', async () => {
  const bar = panel();
  expect(bar.list()).toBeUndefined();
  bar.focus();
  expect(bar.list()).toContain('Sample tokensLOFI');
  expect(bar.list()).toContain('You can pasteA token and an amount');
  bar.type('$LOFI 500');
  expect(bar.list()).toBe('Token$LOFI 500Enter');
  await settle();
  bar.press(bar.field());
  expect(bar.list()).toBeTruthy();
  bar.press(tab.doc.head);
  expect(bar.list()).toBeUndefined();
  expect(asked).toEqual([]);   // до Enter ничего не спрашиваем
});

test('пока ждём ответ, нажатие мимо список не прячет: ответ должен быть виден', async () => {
  const bar = panel();
  bar.type('0xa1');
  bar.submit();
  await settle();
  bar.press(tab.doc.head);
  expect(bar.list()).toBeTruthy();
});

test('новый текст отменяет прежний запрос', async () => {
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

test('наверху страницы поле пустое, ниже — называет открытое; другая сумма спрашивает ту же монету по адресу', async () => {
  Object.assign(window, { scrollY: 0 });
  const bar = panel(buying(2_000, 19));
  expect([bar.kind(), bar.value()]).toEqual([undefined, '']);
  Object.assign(window, { scrollY: 900 });
  bar.render();
  expect([bar.kind(), bar.value()]).toEqual(['Buying', 'LOFI for $2,000']);

  bar.focus();
  expect(bar.list()).toContain('You can paste');   // то, что стояло в поле, — не вопрос
  bar.submit();
  expect(asked).toEqual([]);
  for (const text of ['LOFI for $5,000', 'LOFI 5k', 'LOFI for fun', 'LOFIX 500']) {
    bar.type(text);
    bar.submit();
    await reply(asked.length - 1);
  }
  expect(asked).toEqual([`${LOFI} $5,000`, `${LOFI} 5k`, 'LOFI for fun', 'LOFIX 500']);
});

test('последние проверки: одна на монету; без суммы, свой сценарий и ползунок на ходу не в счёт', () => {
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

test('монеты на руках дешевле доллара: экран токена называет их панели с центами', () => {
  const noop = () => {};
  const handlers = { onAmount: noop, onSettled: noop, onOutcome: noop, onHolding: noop, onCheck: noop, onFix: noop, onClose: noop, onExplain: noop, onRetry: noop, onOwn: noop };
  let says: string | undefined;
  const Bar = () => { says = useNowOpened()?.text; return null; };
  const root = createRoot(tab.doc.createElement('div') as unknown as Element);
  unmount = () => flushSync(() => root.unmount());
  // В пуле $60k и 60M монет: 500 монет стоят полдоллара.
  flushSync(() => root.render(<><TokenView {...handlers} coinType={LOFI} state={{ token: { data: token() }, curve: { data: curve }, clusters: {}, amountUsd: 1_000, holding: 500 }} /><Bar /></>));
  flushSync(() => {});
  expect(says).toBe('LOFI for $0.50');
});
