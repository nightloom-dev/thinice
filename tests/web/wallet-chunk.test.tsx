// Next attaches app/error.tsx and app/not-found.tsx to every page, the landing page included, so the wallet arrives
// only when the panel is shown.
import appDynamic from 'next/dist/shared/lib/app-dynamic';   // before tab: on load it reads document, which is incomplete there
import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, test, vi } from 'vitest';
import { browser, type El } from './dom.ts';

// In app/ the Next bundler substitutes this file for next/dynamic, while next/dynamic itself is the version for
// pages/.
vi.mock('next/dynamic', () => ({ default: appDynamic }));
// Next link prefetching needs a real browser.
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => '/', useParams: () => ({}) }));

const tab = browser();
const realImmediate = setImmediate;
let kit = { asked: false, broken: false };
beforeEach(() => {
  kit = { asked: false, broken: false };
  vi.resetModules();
  // The real one needs a complete browser. What matters here is only whether its file was requested. doMock makes
  // every test request it again.
  vi.doMock('@mysten/dapp-kit-react', () => {
    kit.asked = true;
    if (kit.broken) throw new Error('Failed to load chunk');
    return {
      createDAppKit: () => ({ stores: { $connection: { subscribe() {} } } }), useCurrentAccount: () => null, useWallets: () => [], useWalletConnection: () => ({}),
    };
  });
});

const all = (box: El): El[] => box.childNodes.flatMap((c) => [c, ...all(c)]);
/** The screen and the wallet button: at once and when the file arrived (or did not). */
async function open(load: () => Promise<{ default: () => ReactNode }>) {
  const { default: Page } = await load();
  const box = tab.doc.createElement('div');
  const root = createRoot(box as unknown as Element);
  const off = () => all(box).filter((el) => el.nodeName === 'BUTTON' && el.textContent === 'Connect wallet').map((el) => 'disabled' in el.attrs);
  const show = () => flushSync(() => root.render(<Page />));
  show();
  const before = off();
  await import('../../components/swap').catch(() => {});   // the same file that the panel requests
  await new Promise((done) => realImmediate(done));
  show();   // React itself would replace the fallback only after 300 ms, so do not wait for that
  const shown = { before, after: off(), says: box.textContent };
  flushSync(() => root.unmount());
  return shown;
}

test('the landing files with layout, error and not-found do not load the wallet', async () => {
  await Promise.all([import('../../app/layout'), import('../../app/page'), import('../../app/error'), import('../../app/not-found')]);
  expect(kit.asked).toBe(false);
});

test('the screen is shown: the button is in its place at once and becomes enabled when the wallet arrives', async () => {
  expect(await open(() => import('../../app/not-found'))).toMatchObject({ before: [true], after: [false] });
});

test('the wallet file did not arrive: the error page is in place, the button is disabled', async () => {
  kit.broken = true;
  const { after, says } = await open(() => import('../../app/error'));
  expect(says).toContain('did not open');
  expect(after).toEqual([true]);
});
