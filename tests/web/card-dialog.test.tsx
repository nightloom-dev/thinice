// The "Card for X" dialog on the real react-dom: open, close, return focus, hide the address.
import type { ComponentProps, ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { TokenCard, WalletCard } from '../../components/snapshot/dialog';
import { browser, type El } from './dom.ts';

// Next wrappers without their own timers and loading: the dialog is under test, not them.
vi.mock('next/link', () => ({ default: ({ href, download, className, children }: ComponentProps<'a'>) => <a href={href} download={download} className={className}>{children}</a> }));
vi.mock('next/image', () => ({ default: ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} /> }));
const tab = browser();

/** Server responses by address: the test releases them when needed. */
let waiting: { url: string; body?: unknown; answer: (response: Response) => void }[] = [];
let unmount = () => {};
beforeEach(() => {
  waiting = [];
  let made = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:${++made}`);
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => new Promise<Response>((answer) => {
    waiting.push({ url, body: init?.body && JSON.parse(String(init.body)), answer });
  }));
});
afterEach(() => { unmount(); vi.restoreAllMocks(); });

const picture = (reply: string) => new Response('png', { headers: { 'x-card-text': new URLSearchParams({ text: reply }).toString() } });
/** Waits for real promises and the React scheduler: the timers in the test are fake. */
const until = (check: () => void) => vi.waitFor(check);

function mount(ui: ReactNode) {
  const box = tab.doc.createElement('div');
  const root = createRoot(box as unknown as Element);
  unmount = () => flushSync(() => root.unmount());
  flushSync(() => root.render(ui));
  const all = (el: El = box): El[] => el.childNodes.flatMap((child) => [child, ...all(child)]);
  const find = (name: string, label = '') => all().find((el) => el.nodeName === name && el.textContent.includes(label));
  return {
    box, find,
    /** Events in this DOM do not bubble and React listens on the root, so the click is sent there. */
    click(el: El) {
      const event = new Event('click', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'target', { value: el });
      flushSync(() => box.dispatchEvent(event));
    },
    postUrl: () => new URL(find('A', 'Post on X')!.attrs.href!),
  };
}

describe('coin card', () => {
  const COIN = '0x1::lofi::LOFI';
  const open = async () => {
    const page = mount(<TokenCard coinType={COIN} amountUsd={500} label="Share" />);
    page.click(page.find('BUTTON', 'Share')!);
    waiting[0]!.answer(Response.json({ id: 'abc' }));
    await until(() => expect(page.find('DIALOG')?.open).toBe(true));
    return page;
  };

  test('while the card is computed the button is off and there is no dialog; a failure is shown as a reason next to it', async () => {
    const page = mount(<TokenCard coinType={COIN} amountUsd={500} label="Share" />);
    const share = page.find('BUTTON', 'Share')!;
    expect('disabled' in share.attrs).toBe(false);
    page.click(share);
    expect(waiting).toMatchObject([{ url: '/api/verdict', body: { coinType: COIN, amountUsd: 500 } }]);
    expect('disabled' in share.attrs).toBe(true);
    expect(page.box.textContent).toContain('Making the card…');
    waiting[0]!.answer(Response.json({ error: { code: 'NO_MARKET', message: 'No exit price for this amount' } }, { status: 422 }));
    await until(() => expect(page.box.textContent).toContain('No card. No exit price for this amount'));
    expect('disabled' in share.attrs).toBe(false);
    expect(page.find('DIALOG')).toBeUndefined();
  });

  test('the picture and the text come from the picture address of the link; the post leads to the card page', async () => {
    const page = await open();
    expect(waiting[1]!.url).toBe('/v/abc/opengraph-image');
    expect(page.box.textContent).toContain('Drawing the picture…');
    waiting[1]!.answer(picture('LOFI & co, $500 in'));
    await until(() => expect(page.find('IMG')?.attrs).toMatchObject({ src: 'blob:1', alt: 'LOFI & co, $500 in' }));
    expect(page.find('A', 'Save PNG')!.attrs).toMatchObject({ href: 'blob:1', download: 'thinice.png' });
    expect(page.postUrl().origin + page.postUrl().pathname).toBe('https://x.com/intent/post');
    expect(Object.fromEntries(page.postUrl().searchParams)).toEqual({ text: 'LOFI & co, $500 in', url: 'https://thinice.example/v/abc' });
  });

  test.each<[string, (page: ReturnType<typeof mount>) => void]>([
    // The browser itself turns Escape on an open <dialog> into close.
    ['Escape', (page) => flushSync(() => page.find('DIALOG')!.close())],
    ['a click outside the dialog', (page) => page.click(page.find('DIALOG')!)],
    ['Close', (page) => page.click(page.find('BUTTON', 'Close')!)],
  ])('%s closes the dialog, focus is back on the button', async (_name, shut) => {
    const page = await open();
    page.click(page.find('H2')!);
    expect(page.find('DIALOG')?.open).toBe(true);           // a click inside the dialog does not close it
    expect(tab.doc.activeElement).toBeNull();
    shut(page);
    expect(page.find('DIALOG')).toBeUndefined();
    expect(tab.doc.activeElement).toBe(page.find('BUTTON', 'Share'));
  });

  test('the picture did not arrive: a reason and a retry', async () => {
    const page = await open();
    waiting[1]!.answer(new Response('', { status: 500 }));
    await until(() => expect(page.box.textContent).toContain('The picture did not load.'));
    page.click(page.find('BUTTON', 'Try again')!);
    expect(waiting[2]!.url).toBe('/v/abc/opengraph-image');
    waiting[2]!.answer(picture('ok'));
    await until(() => expect(page.find('IMG')).toBeDefined());
  });

  test('Copy picture is first and primary, then Post on X; before them it says that you paste the picture yourself', async () => {
    const page = await open();
    waiting[1]!.answer(picture('ok'));
    await until(() => expect(page.find('IMG')).toBeDefined());
    const dialog = page.find('DIALOG')!;
    expect(dialog.querySelectorAll('.ti-btn').map((el) => el.textContent)).toEqual(['Copy picture', 'Post on X', 'Copy text', 'Save PNG']);
    expect(dialog.querySelectorAll('.ti-btn-primary').map((el) => el.textContent)).toEqual(['Copy picture']);
    expect(dialog.textContent).toContain('Copy the picture first, then paste it into the post.Copy picture');
  });

  test('Copy text and Copy picture put the text and the PNG on the clipboard; a denial is shown in words', async () => {
    const page = await open();
    waiting[1]!.answer(picture('the reply'));
    await until(() => expect(page.find('IMG')).toBeDefined());
    const written: unknown[] = [];
    vi.stubGlobal('ClipboardItem', class { constructor(public items: Record<string, Blob>) {} });
    vi.stubGlobal('navigator', { clipboard: {
      writeText: async (text: string) => void written.push(text),
      write: async ([item]: { items: Record<string, Blob> }[]) => void written.push(await item!.items['image/png']!.text()),
    } });
    page.click(page.find('BUTTON', 'Copy text')!);
    await until(() => expect(page.box.textContent).toContain('Text copied'));
    page.click(page.find('BUTTON', 'Copy picture')!);
    await until(() => expect(page.box.textContent).toContain('Picture copied'));
    expect(written).toEqual(['the reply', 'png']);
    vi.stubGlobal('navigator', {});
    page.click(page.find('BUTTON', 'Copy text')!);
    await until(() => expect(page.box.textContent).toContain('Not allowed here'));
  });
});

test("wallet: 'Hide the address' removes the old picture and text right away, the post link has no address either", async () => {
  const page = mount(<WalletCard address="0xabc" />);
  page.click(page.find('BUTTON', 'Share')!);
  expect(waiting[0]!.url).toBe('/api/wallet/card?address=0xabc');
  waiting[0]!.answer(picture('Wallet 0xabc'));
  await until(() => expect(page.find('IMG')).toBeDefined());
  expect(page.postUrl().searchParams.get('url')).toBe('https://thinice.example/w/0xabc');

  const box = page.find('INPUT')!;
  page.click(Object.assign(box, { checked: true }));
  expect(waiting[1]!.url).toBe('/api/wallet/card?address=0xabc&hide=1');
  expect(page.find('IMG')).toBeUndefined();
  expect(page.find('DIALOG')!.textContent).not.toContain('0xabc');
  waiting[1]!.answer(picture('This wallet'));
  await until(() => expect(page.find('IMG')?.attrs.src).toBe('blob:2'));
  expect(page.postUrl().href).not.toContain('0xabc');
});
