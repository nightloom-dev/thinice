// The reports are asked for in the HTML itself, before any script. The screen has to ask for exactly the same addresses.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, test, vi } from 'vitest';
import { ahead } from '../../app/ahead';
import RootLayout from '../../app/layout';
import { askReports, reportUrls, tradeUrl, walletUrl } from '../../components/load';
import { loadTrade } from '../../components/trade';
import { loadWallet } from '../../components/wallet/report';

const at = vi.hoisted(() => ({ dest: undefined as string | undefined, sent: [] as unknown[][] }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(at.dest ? { 'sec-fetch-dest': at.dest } : {}) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => '/' }));
vi.mock('react-dom', async (real) => ({ ...await real<typeof import('react-dom')>(), preload: (...args: unknown[]) => { at.sent.push(args); } }));
beforeEach(() => { at.sent = []; });

const COIN = `0x${'a'.repeat(64)}::coin::COIN<T, U>`;

test('a document asks at once, in the mode of a plain fetch: another mode would send the request twice', async () => {
  at.dest = 'document';
  await ahead(...Object.values(reportUrls(COIN)));
  const query = `?type=${encodeURIComponent(COIN)}`;
  expect(at.sent).toEqual(['token', 'curve', 'clusters'].map((name) => [`/api/${name}${query}`, { as: 'fetch', crossOrigin: 'anonymous' }]));
});

test.each([['a page for the router inside the site', 'empty'], ['a robot or an old browser', undefined]])('%s: nothing is asked ahead', async (_, dest) => {
  at.dest = dest;
  await ahead(walletUrl('0xa1'));
  expect(at.sent).toEqual([]);
});

test('the screens ask for the same addresses', async () => {
  const asked: string[] = [];
  const request = (async (url: string) => {
    asked.push(url);
    return Response.json({ check: { status: 'ok' } });
  }) as typeof fetch;
  await askReports(COIN, request).all;
  expect(asked).toEqual(Object.values(reportUrls(COIN)));
  await loadWallet('0xa1', () => {}, request);
  await loadTrade('9xYz', request);
  expect(asked.slice(3)).toEqual([walletUrl('0xa1'), tradeUrl('9xYz')]);
});

test('every page starts loading both fonts before its CSS names them', () => {
  renderToStaticMarkup(<RootLayout>page</RootLayout>);
  expect(at.sent.map(([url]) => url)).toEqual(['/fonts/besley.woff2', '/fonts/nanum-pen.woff2']);
});
