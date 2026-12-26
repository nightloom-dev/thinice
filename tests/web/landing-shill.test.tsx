// «Shill us» на лендинге: слово меняют мышью и с клавиатуры, рядом — ответ. Сами ответы — в landing-shill-model.test.ts.
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { coins } from '../../components/landing/model.ts';
import { Shill } from '../../components/landing/shill';
import { answers, type Say, words } from '../../components/landing/shill-model.ts';
import { browser, click, El } from './dom.ts';
import { text } from './text.ts';

const tab = browser();
const said: Say = { early: 'Hidden gem', team: 'Based team', size: 'Aped $3k', moon: '10x soon' };
const order = ['early', 'team', 'size', 'moon'] as const;
const tickers = coins.map(({ token }) => `$${token.rights.token.symbol}`);

const shown = vi.fn();
beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (draw: FrameRequestCallback) => setTimeout(() => draw(performance.now()), 16));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  vi.spyOn(El.prototype, 'getBoundingClientRect').mockReturnValue({ top: 100, height: 100 } as never);
  Object.assign(El.prototype, { scrollIntoView: shown });
});
afterEach(() => {
  shown.mockClear();
  vi.restoreAllMocks();
});

const wait = (ms: number) => flushSync(() => { vi.advanceTimersByTime(ms); });
function open() {
  const box = tab.doc.createElement('div'), root = createRoot(box as unknown as Element);
  flushSync(() => root.render(<Shill />));
  const lines = () => box.querySelectorAll('.shill-line'), button = (i: number) => lines()[i]!.querySelector('.chosen')!;
  const list = () => box.querySelector('.choices');
  const press = (key: string) => {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key });
    Object.defineProperty(event, 'target', { value: tab.doc.activeElement });
    flushSync(() => { box.dispatchEvent(event); });
    // Enter на кнопке браузер сам превращает в нажатие.
    if (key === 'Enter') flushSync(() => click(box, tab.doc.activeElement!));
    return event;
  };
  return {
    box, button, list, press,
    tap: (el: El) => flushSync(() => click(box, el)),
    focus: (i: number) => button(i).focus(),
    /** Выбрать слово мышью; строка 0 — монета. */
    choose(i: number, word: string) {
      this.tap(button(i));
      this.tap(list()!.childNodes.find((el) => el.textContent === word)!);
      wait(300);
    },
    /** Слова и ответы, как их видно. */
    read: () => lines().slice(1).map((el) => ({
      word: el.querySelector('.chosen')!.textContent, pen: el.querySelector('.ti-pen')?.textContent, print: el.querySelector('.print-lead')?.textContent,
      struck: el.querySelector('.ti-mark') !== null, tick: el.querySelector('.ti-tick') !== null,
    })),
    close: () => flushSync(() => root.unmount()),
  };
}
const expected = (ticker: string, say: Say) => {
  const all = answers(coins[tickers.indexOf(ticker)]!, say);
  return order.map((claim) => {
    const { pen, ice, solid } = all[claim];
    return { word: say[claim], pen, print: pen ? undefined : 'Not checked', struck: !!ice, tick: !!solid };
  });
};

test('HTML сервера: все слова и ответы на месте, ничего не спрятано, ссылок нет', () => {
  const markup = renderToStaticMarkup(<Shill />), all = text(markup);
  for (const words of ['Shill us', tickers[0]!, 'Change any word.', ...expected(tickers[0]!, said).flatMap(({ word, pen }) => [word, pen!])]) expect(all).toContain(words);
  expect(markup).not.toMatch(/data-both|data-writing|role="listbox"|<a /);
});

test('каждое слово и каждая монета меняют ответ на посчитанный', () => {
  const page = open();
  expect(page.read()).toEqual(expected(tickers[0]!, said));
  for (const ticker of tickers.toReversed()) {
    page.choose(0, ticker);
    const say = { ...said };
    expect(page.button(0).textContent).toBe(ticker);
    order.forEach((claim, i) => {
      for (const word of words[claim].toReversed()) {
        page.choose(i + 1, word);
        expect(page.read()).toEqual(expected(ticker, { ...say, [claim]: word }));
      }
      page.choose(i + 1, said[claim]);
    });
  }
  page.close();
});

test('чего не проверить — пером без штриха; что не проверено — печатью «Not checked»', () => {
  const page = open();
  page.choose(2, 'Doxxed dev');
  expect(page.read()[1]).toEqual({ word: 'Doxxed dev', pen: 'can’t be checked', print: undefined, struck: false, tick: false });
  page.choose(0, '$TURBOS');
  expect(page.read()[0]).toEqual({ word: 'Hidden gem', pen: undefined, print: 'Not checked', struck: false, tick: false });
  page.close();
});

test('с клавиатуры: стрелка открывает на выбранном слове и ходит по списку, Enter выбирает, фокус возвращается', () => {
  const page = open(), at = () => tab.doc.activeElement!.textContent;
  expect(page.button(3).attrs).toMatchObject({ 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-label': 'How much: Aped $3k' });
  page.focus(3);
  expect(page.press('ArrowDown').defaultPrevented).toBe(true);
  expect(page.button(3).attrs).toMatchObject({ 'aria-expanded': 'true', 'aria-controls': page.list()!.attrs.id });
  expect(page.list()!.attrs).toMatchObject({ role: 'listbox', 'aria-label': 'How much' });
  expect(page.list()!.childNodes.map((el) => [el.attrs.role, el.attrs['aria-selected']])).toEqual([['option', 'false'], ['option', 'true'], ['option', 'false']]);
  expect(shown).toHaveBeenCalledWith({ block: 'nearest' });
  expect(at()).toBe('Aped $3k');
  page.press('ArrowDown');
  page.press('ArrowDown');   // ниже последнего некуда
  expect(at()).toBe('Aped $20k');
  page.press('ArrowUp');
  page.press('ArrowUp');
  expect(at()).toBe('Aped $500');
  page.press('Enter');
  expect(tab.doc.activeElement).toBe(page.button(3));
  expect(page.read()).toEqual(expected(tickers[0]!, { ...said, size: 'Aped $500' }));
  // Список ещё стоит: кольцо обходит новое слово.
  expect(page.list()!.querySelector('.ti-struck')!.textContent).toBe('Aped $500');
  expect(page.button(3).attrs['aria-expanded']).toBe('false');
  wait(300);
  expect(page.list()).toBeNull();
  page.close();
});

test.each(['Escape', 'Tab'])('%s закрывает без выбора, фокус — на слове', (key) => {
  const page = open();
  page.focus(1);
  page.press('ArrowUp');
  page.press('ArrowDown');
  expect(page.press(key).defaultPrevented).toBe(false);   // Tab идёт дальше сам
  expect(page.list()).toBeNull();
  expect(tab.doc.activeElement).toBe(page.button(1));
  expect(page.read()).toEqual(expected(tickers[0]!, said));
  page.close();
});

test('нажали мимо — список закрыт, фокус не отнимаем; второе нажатие на слово тоже закрывает', () => {
  const page = open(), outside = tab.doc.createElement('input');
  page.tap(page.button(1));
  outside.focus();
  flushSync(() => { tab.doc.dispatchEvent(Object.defineProperty(new Event('pointerdown'), 'target', { value: outside })); });
  expect(page.list()).toBeNull();
  expect(tab.doc.activeElement).toBe(outside);
  page.tap(page.button(1));
  page.tap(page.button(1));
  expect(page.list()).toBeNull();
  page.close();
});

test('перо ведёт прокрутка; без движения состояния нет и список закрывается сразу', () => {
  const page = open();
  wait(16);
  expect(page.box.querySelectorAll('.shill-line').slice(1).map((el) => el.attrs['data-both'])).toEqual(['on', 'on', 'on', 'on']);
  page.close();
  tab.reduced = true;
  const still = open();
  wait(16);
  expect(still.box.querySelector('[data-both]')).toBeNull();
  still.tap(still.button(4));
  still.tap(still.list()!.childNodes[2]!);
  expect(still.list()).toBeNull();
  expect(still.read()).toEqual(expected(tickers[0]!, { ...said, moon: '100x soon' }));
  still.close();
});
