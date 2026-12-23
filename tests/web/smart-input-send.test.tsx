import type { ReactElement } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { SmartInput } from '../../components/smart-input';

// DOM в тестах нет: хуки React держим в массиве, панель «перерисовываем» вызовом компонента.
const hooks = vi.hoisted(() => ({ cells: [] as { current: unknown }[], next: 0, push: vi.fn(), path: '/', effects: [] as { deps: unknown[]; cleanup?: (() => void) | void }[] }));
vi.mock('react', async (original) => {
  const cell = (initial: unknown) => (hooks.cells[hooks.next++] ??= { current: initial });
  return {
    ...(await original<typeof import('react')>()),
    useRef: cell,
    useEffect: (effect: () => (() => void) | void, deps: unknown[]) => {
      const index = hooks.next++;
      const last = hooks.effects[index];
      if (last && last.deps.every((dep, i) => Object.is(dep, deps[i]))) return;
      last?.cleanup?.();
      hooks.effects[index] = { deps, cleanup: effect() };
    },
    useState: (initial: unknown) => {
      const state = cell(initial);
      return [state.current, (value: unknown) => { state.current = value; }];
    },
  };
});
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: hooks.push }), usePathname: () => hooks.path }));

// Список под полем: пусто — примеры, со словом — одна строка. Элементы читаем как текст, сами компоненты пропускаем.
const shows = (node: unknown) => JSON.stringify(node, (key, value: unknown) => (key === 'type' && typeof value !== 'string' ? undefined : value));
type Props = { children: ReactElement<Props>[]; value: string; onChange(e: unknown): void; onSubmit(e: unknown): void; onKeyDown(e: unknown): void; onFocus(): void; onBlur(e: unknown): void };
const panel = () => {
  hooks.next = 0;
  const form = SmartInput({ bar: true }) as ReactElement<Props>;
  const [input, , hint] = form.props.children;
  return { form: form.props, input: input!.props, hint };
};
const type = (value: string) => panel().input.onChange({ target: { value } });
const submit = () => panel().form.onSubmit({ preventDefault() {} });
const escape = () => panel().form.onKeyDown({ key: 'Escape' });

let replies: (() => void)[];
let signals: AbortSignal[];
const reply = async (i: number) => {
  replies[i]!();
  await new Promise((done) => setImmediate(done));
};

beforeEach(() => {
  hooks.cells.length = 0;
  hooks.effects.length = 0;
  hooks.path = '/';
  hooks.push.mockClear();
  replies = [];
  signals = [];
  // Ответ приходит по команде теста и даже после отмены: так проверяем, что его не применяют.
  vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
    signals.push(init.signal!);
    const address = (JSON.parse(init.body as string) as { text: string }).text;
    return new Promise((resolve) => replies.push(() => resolve(Response.json({ kind: 'wallet', address }))));
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

test('отправка из панели: переход, поле и ответ очищены', async () => {
  type('0xa1');
  submit();
  expect(panel().hint).toBeTruthy();
  await reply(0);
  expect(hooks.push).toHaveBeenCalledExactlyOnceWith('/w/0xa1');
  expect(panel().input.value).toBe('');
  expect(panel().hint).toBeFalsy();
});

test('тикера нет ни у одной монеты — страница «ничего не нашли»; ответ на вопрос остаётся под полем', async () => {
  vi.stubGlobal('fetch', () => new Promise((resolve) => replies.push(() => resolve(Response.json({ kind: 'choose', options: [], amountUsd: 500, stamp: { source: 'GeckoTerminal', at: '' } })))));
  const sent = ['$NOPE 1,500', 'nope', 'is NOPE any good'];
  for (const [i, value] of sent.entries()) {
    type(value);
    submit();
    await reply(i);
  }
  expect(hooks.push.mock.calls).toEqual([['/t/NOPE'], ['/t/nope']]);
  expect(shows(panel().hint)).toContain('"answer"');
});

test('Escape во время загрузки отменяет запрос: поздний ответ не уводит и не стирает ввод', async () => {
  type('0xa1');
  submit();
  escape();
  expect(signals[0]!.aborted).toBe(true);
  type('0xb2');
  await reply(0);
  expect(hooks.push).not.toHaveBeenCalled();
  expect(panel().input.value).toBe('0xb2');
  expect(shows(panel().hint)).toContain('0xb2'); // строка для нового текста, а не поздний ответ
  expect(shows(panel().hint)).not.toContain('"answer"');

  submit();
  await reply(1);
  expect(hooks.push).toHaveBeenCalledExactlyOnceWith('/w/0xb2');
});

test('уход с экрана во время загрузки отменяет запрос: поздний ответ не уводит', async () => {
  type('0xa1');
  submit();
  hooks.effects.forEach((effect) => effect?.cleanup?.());
  expect(signals[0]!.aborted).toBe(true);
  await reply(0);
  expect(hooks.push).not.toHaveBeenCalled();
});

test('смена пути под той же панелью отменяет запрос и убирает загрузку', async () => {
  type('0xa1');
  submit();
  hooks.path = '/t/other';
  panel(); // рендер с новым путём
  expect(signals[0]!.aborted).toBe(true);
  expect(panel().hint).toBeFalsy();
  await reply(0);
  expect(hooks.push).not.toHaveBeenCalled();
});

test('поле панели: пустое — примеры и токены, со словом — одна строка, уход фокуса закрывает список', () => {
  expect(panel().hint).toBeFalsy();
  panel().input.onFocus();
  expect(shows(panel().hint)).toContain('Sample tokens');
  type('$LOFI 500');
  expect(shows(panel().hint)).not.toContain('Sample tokens');
  expect(shows(panel().hint)).toContain('"type":"submit"');
  expect(shows(panel().hint)).toContain('"Token"');
  const leave = (inside: boolean) => panel().form.onBlur({ currentTarget: { contains: () => inside }, relatedTarget: null });
  leave(true);
  expect(panel().hint).toBeTruthy();
  leave(false);
  expect(panel().hint).toBeFalsy();
  expect(replies).toHaveLength(0); // до Enter ничего не спрашиваем
});

test('пока ждём ответ, уход фокуса список не прячет: ответ должен быть виден', () => {
  type('0xa1');
  submit();
  panel().form.onBlur({ currentTarget: { contains: () => false }, relatedTarget: null });
  expect(panel().hint).toBeTruthy();
});

test('новый текст отменяет прежний запрос', async () => {
  type('0xa1');
  submit();
  type('0xa1b');
  expect(signals[0]!.aborted).toBe(true);
  await reply(0);
  expect(hooks.push).not.toHaveBeenCalled();
  expect(panel().input.value).toBe('0xa1b');
});
