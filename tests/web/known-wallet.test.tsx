// Only this browser knows whether a wallet is connected, so the HTML looks it up before anything is drawn.
import { runInNewContext } from 'node:vm';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { beforeEach, expect, test, vi } from 'vitest';
import RootLayout from '../../app/layout';
import { WALLET_KEY } from '../../components/known-wallet';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => '/w' }));
const kit = vi.hoisted(() => ({ options: undefined as unknown, tell: undefined as unknown as (connection: { isDisconnected: boolean }) => void }));
vi.mock('@mysten/dapp-kit-react', () => ({
  createDAppKit: (options: object) => {
    kit.options = options;
    return { stores: { $connection: { subscribe: (hear: typeof kit.tell) => { kit.tell = hear; } } } };
  },
}));

const names = new Set<string>();
const classList = { add: (name: string) => names.add(name), toggle: (name: string, on: boolean) => (on ? names.add(name) : names.delete(name)) };
const document = { documentElement: { classList } };
beforeEach(() => names.clear());

test('a kept connection is seen before the first word of the page; without it, or with a closed storage, nothing happens', () => {
  const [, script, page] = /<body><script>(.*?)<\/script>(.*)<\/body>/s.exec(html(<RootLayout>page</RootLayout>))!;
  expect(page).toContain('page');
  const run = (getItem: (key: string) => string | null) => {
    names.clear();
    runInNewContext(script!, { document, localStorage: { getItem } });
    return [...names];
  };
  expect(run((key) => (key === WALLET_KEY ? 'Slush:0xa1:' : null))).toEqual(['has-wallet']);
  expect(run(() => null)).toEqual([]);
  expect(run(() => { throw new Error('SecurityError'); })).toEqual([]);
});

test('then the kit tells: from its first moment, and under the same name in the storage', async () => {
  vi.stubGlobal('window', {});
  vi.stubGlobal('document', document);
  await import('../../components/swap');
  expect(kit.options).toMatchObject({ storageKey: WALLET_KEY });
  kit.tell({ isDisconnected: false });
  expect([...names]).toEqual(['has-wallet']);
  kit.tell({ isDisconnected: true });
  expect([...names]).toEqual([]);
  vi.unstubAllGlobals();
});
