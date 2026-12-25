// Меню «Wallet» верхней панели: что в нём стоит без кошелька и с ним, и когда оно спрашивает отчёт.
import type { ComponentProps, ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Purse } from '../../components/top-bar/purse';
import { useServed } from '../../components/use-served';
import type { WalletReport } from '../../src/contracts';
import { browser, type El } from './dom.ts';

vi.mock('next/navigation', () => ({ usePathname: () => '/w' }));
// Предзагрузке ссылок Next нужен настоящий браузер.
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));

const tab = browser();
const ADDRESS = `0x${'a1'.repeat(32)}`;
const STAMP = { source: 'Sui GraphQL', at: '2026-12-22T14:32:05Z' };
const REPORT = {
  address: ADDRESS, paperUsd: 60_000, handUsd: 43_983, unpriced: [], thinIceNotMeasured: 0, pricesMissing: 0, stamp: STAMP,
  positions: [{ coinType: '0x1::lofi::LOFI', symbol: 'LOFI', amount: '4', paperUsd: 60_000, handUsd: 43_983, note: null }],
  diagnoses: [{ at: '2026-12-20T10:00:00Z' }, { at: '2026-12-01T10:00:00Z' }, { at: '2026-01-01T10:00:00Z' }],
  trades: [],
} as unknown as WalletReport;

let asked: string[];
let answer: unknown;
let kept: string | null;
let unmount: () => void;
beforeEach(() => {
  asked = [];
  answer = REPORT;
  kept = null;
  Object.assign(window, { location: { search: '' } });
  vi.stubGlobal('localStorage', { getItem: () => kept, setItem() {} });
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url);
    return Response.json(answer, { status: 'error' in (answer as object) ? 502 : 200 });
  });
});
afterEach(() => unmount());

const turn = setImmediate;
function menu(props: ComponentProps<typeof Purse> = {}) {
  const box = tab.doc.createElement('div');
  const root = createRoot(box as unknown as Element);
  const render = (next: ComponentProps<typeof Purse>) => flushSync(() => root.render(<Purse {...next} />));
  render(props);
  unmount = () => flushSync(() => root.unmount());
  const nodes = (el: El): El[] => el.childNodes.flatMap((c) => [c, ...nodes(c)]);
  return {
    render,
    /** Кнопка в панели: открыть или закрыть. */
    press: async () => {
      const event = Object.defineProperty(new Event('click'), 'target', { value: box.querySelector('.p-btn') });
      flushSync(() => { box.dispatchEvent(event); });
      for (let i = 0; i < 10; i++) await new Promise(turn);
      flushSync(() => {});
    },
    rows: () => nodes(box).filter((el) => el.nodeName === 'A').map((el) => `${el.attrs.href}: ${el.childNodes.map((c) => c.textContent).join(' | ')}`),
    text: () => box.textContent,
    button: () => box.querySelector('.p-btn')!,
    escape: () => flushSync(() => { box.dispatchEvent(Object.defineProperty(Object.assign(new Event('keydown'), { key: 'Escape' }), 'target', { value: box.querySelector('.p-list') })); }),
  };
}

test('без кошелька — подключить; страниц своего кошелька нет, отчёт не спрашиваем', async () => {
  const purse = menu();
  await purse.press();
  expect(purse.text()).toContain('Connect wallet');
  expect(purse.text()).toContain('See what your coins bring back.');
  expect(purse.text()).not.toContain('Disconnect');
  expect(purse.rows()).toEqual(['/post: X post', '/agents: For agents']);
  expect(asked).toEqual([]);
});

test('с кошельком: сумма на руках и ошибки за 30 дней; отчёт — по открытию и один раз', async () => {
  const purse = menu({ address: ADDRESS });
  expect(asked).toEqual([]);
  await purse.press();
  expect(asked).toEqual([`/api/wallet?address=${ADDRESS}`]);
  expect(purse.rows()).toEqual([
    '/w: In hand now | $43,983', '/w?tab=trades: How it trades | 2 mistakes', '/w?tab=watching: Watching',
    '/post: X post | Check someone’s call', '/agents: For agents | API and MCP',
  ]);
  await purse.press();
  await purse.press();
  expect(asked).toHaveLength(1);
  // Другой кошелёк: чужие суммы не показываем, спрашиваем заново.
  purse.render({ address: `0x${'b2'.repeat(32)}` });
  expect(purse.text()).not.toContain('$43,983');
  await purse.press();
  expect(asked).toHaveLength(2);
});

test('отчёта нет — «not checked», и следующее открытие спрашивает снова', async () => {
  answer = { error: { code: 'UPSTREAM_UNAVAILABLE', message: 'Data source is unavailable' } };
  const purse = menu({ address: ADDRESS });
  await purse.press();
  expect(purse.rows().slice(0, 2)).toEqual(['/w: In hand now | not checked', '/w?tab=trades: How it trades | not checked']);
  answer = { ...REPORT, positions: [], diagnoses: [], trades: [{ at: '2026-12-20T10:00:00Z', checked: false }] };
  await purse.press();
  await purse.press();
  expect(purse.rows().slice(0, 2)).toEqual(['/w: In hand now | no coins', '/w?tab=trades: How it trades | not fully checked']);
});

test('монеты есть, а цены нет — «not checked», как на странице кошелька', async () => {
  answer = { ...REPORT, positions: [], handUsd: 0, unpriced: ['0x2::nope::NOPE'] };
  const purse = menu({ address: ADDRESS });
  await purse.press();
  expect(purse.rows()[0]).toBe('/w: In hand now | not checked');
});

test('Escape и смена кошелька закрывают меню и возвращают фокус на кнопку', async () => {
  const purse = menu({ address: ADDRESS });
  const isOpen = () => purse.button().attrs['aria-expanded'] === 'true';
  for (const close of [purse.escape, () => purse.render({})]) {
    await purse.press();
    expect(isOpen()).toBe(true);
    tab.doc.activeElement = null;
    close();
    await new Promise(turn);
    expect(isOpen()).toBe(false);
    expect(tab.doc.activeElement).toBe(purse.button());
  }
});

test('поздний ответ о прежнем кошельке не встаёт к новому', async () => {
  const replies: (() => void)[] = [];
  vi.stubGlobal('fetch', () => new Promise((resolve) => replies.push(() => resolve(Response.json(REPORT)))));
  const purse = menu({ address: ADDRESS });
  await purse.press();
  purse.render({ address: `0x${'b2'.repeat(32)}` });
  await purse.press();
  replies[0]!();
  await purse.press();
  await purse.press();
  expect(purse.rows()[0]).toBe('/w: In hand now | checking');
});

test('useServed: на сервере и при сверке разметки — да, на живой странице — нет', () => {
  const Address = () => <p>{useServed() ? 'Wallet' : '0xa1'}</p>;
  expect(renderToString(<Address />)).toBe('<p>Wallet</p>');
  const box = tab.doc.createElement('div');
  const root = createRoot(box as unknown as Element);
  unmount = () => flushSync(() => root.unmount());
  flushSync(() => root.render(<Address />));
  expect(box.textContent).toBe('0xa1');
});
