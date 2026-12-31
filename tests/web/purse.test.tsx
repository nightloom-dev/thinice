// The "Wallet" menu of the top bar: what it has with and without a wallet, and when it requests the report.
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
// Next link prefetching needs a real browser.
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
  const settle = async () => {
    for (let i = 0; i < 10; i++) await new Promise(turn);
    flushSync(() => {});
  };
  return {
    render, settle,
    /** The button in the bar: open or close. */
    press: async () => {
      const event = Object.defineProperty(new Event('click'), 'target', { value: box.querySelector('.p-btn') });
      flushSync(() => { box.dispatchEvent(event); });
      await settle();
    },
    rows: () => nodes(box).filter((el) => el.nodeName === 'A').map((el) => `${el.attrs.href}: ${el.childNodes.map((c) => c.textContent).join(' | ')}`),
    text: () => box.textContent,
    button: () => box.querySelector('.p-btn')!,
    escape: () => flushSync(() => { box.dispatchEvent(Object.defineProperty(Object.assign(new Event('keydown'), { key: 'Escape' }), 'target', { value: box.querySelector('.p-list') })); }),
  };
}

test('without a wallet: connect; there is no page of your own wallet and the report is not requested', async () => {
  const purse = menu();
  await purse.press();
  expect(purse.text()).toContain('Connect wallet');
  expect(purse.text()).toContain('See what your coins bring back.');
  expect(purse.text()).not.toContain('Disconnect');
  expect(purse.rows()).toEqual(['/post: X post', '/agents: For agents']);
  expect(asked).toEqual([]);
});

test('with a wallet: the amount in hand and the mistakes of 30 days; the report is requested on opening and only once', async () => {
  const purse = menu({ address: ADDRESS });
  expect(asked).toEqual([]);
  await purse.press();
  expect(asked).toEqual([`/api/wallet?address=${ADDRESS}&live=1`]);
  expect(purse.rows()).toEqual([
    '/w: In hand now | $43,983', '/w?tab=trades: How it trades | 2 mistakes', '/w?tab=watching: Watching',
    '/post: X post | Check someone’s call', '/agents: For agents | API and MCP',
  ]);
  await purse.press();
  await purse.press();
  expect(asked).toHaveLength(1);
  // Another wallet: foreign amounts are not shown, the request is made again.
  purse.render({ address: `0x${'b2'.repeat(32)}` });
  expect(purse.text()).not.toContain('$43,983');
  await purse.press();
  expect(asked).toHaveLength(2);
});

test('the amount in hand does not wait for the trades', async () => {
  let wire!: ReadableStreamDefaultController<Uint8Array>;
  const line = (part: object) => wire.enqueue(new TextEncoder().encode(`${JSON.stringify(part)}\n`));
  vi.stubGlobal('fetch', async () => new Response(new ReadableStream({ start(controller) { wire = controller; } }), { headers: { 'content-type': 'application/x-ndjson' } }));
  const purse = menu({ address: ADDRESS });
  await purse.press();
  const { address, paperUsd, handUsd, positions, unpriced, stamp } = REPORT;
  line({ hand: { address, paperUsd, handUsd, positions, unpriced, stamp } });
  await purse.settle();
  expect(purse.rows().slice(0, 2)).toEqual(['/w: In hand now | $43,983', '/w?tab=trades: How it trades | checking']);
  line({ error: { code: 'UPSTREAM_UNAVAILABLE', message: 'Data source is unavailable' } });
  await purse.settle();
  expect(purse.rows().slice(0, 2)).toEqual(['/w: In hand now | $43,983', '/w?tab=trades: How it trades | not checked']);
});

test("no report: 'not checked', and the next opening requests it again", async () => {
  answer = { error: { code: 'UPSTREAM_UNAVAILABLE', message: 'Data source is unavailable' } };
  const purse = menu({ address: ADDRESS });
  await purse.press();
  expect(purse.rows().slice(0, 2)).toEqual(['/w: In hand now | not checked', '/w?tab=trades: How it trades | not checked']);
  answer = { ...REPORT, positions: [], diagnoses: [], trades: [{ at: '2026-12-20T10:00:00Z', checked: false }] };
  await purse.press();
  await purse.press();
  expect(purse.rows().slice(0, 2)).toEqual(['/w: In hand now | no coins', '/w?tab=trades: How it trades | not fully checked']);
});

test("there are coins but no price: 'not checked', as on the wallet page", async () => {
  answer = { ...REPORT, positions: [], handUsd: 0, unpriced: ['0x2::nope::NOPE'] };
  const purse = menu({ address: ADDRESS });
  await purse.press();
  expect(purse.rows()[0]).toBe('/w: In hand now | not checked');
});

test('Escape and a change of wallet close the menu and return focus to the button', async () => {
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

test('a late response about the previous wallet does not go to the new one', async () => {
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

test('useServed: true on the server and while the markup is hydrated, false on a live page', () => {
  const Address = () => <p>{useServed() ? 'Wallet' : '0xa1'}</p>;
  expect(renderToString(<Address />)).toBe('<p>Wallet</p>');
  const box = tab.doc.createElement('div');
  const root = createRoot(box as unknown as Element);
  unmount = () => flushSync(() => root.unmount());
  flushSync(() => root.render(<Address />));
  expect(box.textContent).toBe('0xa1');
});
