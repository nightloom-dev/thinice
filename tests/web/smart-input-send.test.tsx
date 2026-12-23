import type { ReactElement } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { SmartInput } from '../../components/smart-input';

// DOM в тестах нет: хуки React держим в массиве, панель «перерисовываем» вызовом компонента.
const hooks = vi.hoisted(() => ({ cells: [] as { current: unknown }[], next: 0, push: vi.fn() }));
vi.mock('react', async (original) => {
  const cell = (initial: unknown) => (hooks.cells[hooks.next++] ??= { current: initial });
  return {
    ...(await original<typeof import('react')>()),
    useRef: cell,
    useState: (initial: unknown) => {
      const state = cell(initial);
      return [state.current, (value: unknown) => { state.current = value; }];
    },
  };
});
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: hooks.push }) }));

type Props = { children: ReactElement<Props>[]; value: string; onChange(e: unknown): void; onSubmit(e: unknown): void; onKeyDown(e: unknown): void };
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

test('Escape во время загрузки отменяет запрос: поздний ответ не уводит и не стирает ввод', async () => {
  type('0xa1');
  submit();
  escape();
  expect(signals[0]!.aborted).toBe(true);
  type('0xb2');
  await reply(0);
  expect(hooks.push).not.toHaveBeenCalled();
  expect(panel().input.value).toBe('0xb2');
  expect(panel().hint).toBeFalsy();

  submit();
  await reply(1);
  expect(hooks.push).toHaveBeenCalledExactlyOnceWith('/w/0xb2');
});
