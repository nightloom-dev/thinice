// The page of a coin, its map, a wallet or a trade, drawn by the browser before the server answers. The router here is a stand-in: it says
// where it goes and shows the server's page when the test lets it.
import { Component, type ReactNode, StrictMode, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Early } from '../../components/early';
import { useEarly, useQuery, warm } from '../../components/early/here';
import { Page } from '../../components/early/page';
import { onRouterTransitionStart } from '../../instrumentation-client';
import { browser, El } from './dom.ts';

const nav = vi.hoisted(() => ({
  path: '/check', query: '', loaded: [] as string[], paths: [] as string[], fails: false as unknown, fail: undefined as unknown as (error: Error) => void,
}));
vi.mock('next/navigation', () => ({ usePathname: () => nav.path, useSearchParams: () => new URLSearchParams(nav.query) }));
// The bar starts anew when its path changes: the typed question goes, the wallet menu closes.
vi.mock('../../components/top-bar', async () => {
  const { usePath } = await import('../../components/early/here');
  return { TopBar: () => { nav.paths.push(usePath()); return null; } };
});

/** Mounted and removed instances. Every new one asks the server again. */
let made: string[], gone: string[];
function Screen({ name }: { name: string }) {
  const [error, setError] = useState<Error>();
  nav.fail = setError;
  if (nav.fails || error) throw nav.fails || error;
  const tab = useQuery().get('tab') ?? '-';
  useEffect(() => {
    made.push(name);
    return () => { gone.push(name); };
  }, []);
  return <h1>{name} {tab} {useEarly() ? 'early' : 'here'}</h1>;
}
const TokenScreen = ({ coinType, initialAmountUsd }: { coinType: string; initialAmountUsd: number }) => <Screen name={`${coinType.split('::').at(-1)} ${initialAmountUsd}`} />;
const OneWallet = ({ address }: { address: string }) => <Screen name={address.slice(0, 5)} />;
const MapScreen = ({ coinType, amountUsd }: { coinType: string; amountUsd: number }) => <Screen name={`map of ${coinType.split('::').at(-1)} ${amountUsd}`} />;
const TradeScreen = ({ digest }: { digest: string }) => <Screen name={`trade ${digest.slice(0, 4)}`} />;
vi.mock('../../components/token-screen', () => { nav.loaded.push('token'); return { TokenScreen }; });
vi.mock('../../components/wallet', () => { nav.loaded.push('wallet'); return { OneWallet }; });
vi.mock('../../components/map', () => { nav.loaded.push('map'); return { MapScreen }; });
vi.mock('../../components/trade', () => { nav.loaded.push('trade'); return { TradeScreen }; });
// What the server sends for the same addresses.
const TokenPage = ({ coinType, amountUsd }: { coinType: string; amountUsd: number }) =>
  <Page at={`/t/${encodeURIComponent(coinType)}?amount=${amountUsd}`}><TokenScreen coinType={coinType} initialAmountUsd={amountUsd} /></Page>;
const WalletPage = ({ address }: { address: string }) => <Page at={`/w/${address}`}><OneWallet address={address} /></Page>;
const MapPage = ({ coinType, amountUsd }: { coinType: string; amountUsd: number }) =>
  <Page at={`/t/${encodeURIComponent(coinType)}/map?amount=${amountUsd}`}><MapScreen coinType={coinType} amountUsd={amountUsd} /></Page>;
const TradePage = ({ digest }: { digest: string }) => <Page at={`/w/tx/${digest}`}><TradeScreen digest={digest} /></Page>;

const tab = browser();
const turn = setImmediate;
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise(turn); };
const COIN = `0x${'a'.repeat(64)}::coin::COIN`, OTHER = `0x${'b'.repeat(64)}::other::OTHER`, WALLET = `0x${'c'.repeat(64)}`;
const TRADE = 'Gob6GBobsjoonmPJj5ATFXZ7in9xmwqRJ3R4qTRpWKey';
const link = (coinType: string, amountUsd = 1_000) => `/t/${encodeURIComponent(coinType)}?amount=${amountUsd}`;

let unmount: () => void, scrolled: unknown[], opened: string[], load: () => void;
beforeEach(() => {
  Object.assign(nav, { path: '/check', query: '', paths: [], fails: false });
  [made, gone, scrolled, opened] = [[], [], [], []];
  Object.assign(window, { scrollTo: (to: unknown) => scrolled.push(to), addEventListener: (type: string, listener: () => void) => { if (type === 'load') load = listener; } });
  Object.assign(window.location, { replace: (url: URL) => opened.push(url.pathname + url.search) });
  Object.assign(document, { documentElement: { clientWidth: 375 }, readyState: 'complete' });
});
afterEach(() => unmount());

const Check = () => <h1>How much comes back?</h1>;
/** The site in the browser: what the router shows, and over it what the browser has drawn itself. */
function site(first: ReactNode = <Check />, strict = false) {
  const box = tab.doc.createElement('div'), root = createRoot(box as unknown as Element);
  const show = (page: ReactNode) => flushSync(() => root.render(strict ? <StrictMode><Early>{page}</Early></StrictMode> : <Early>{page}</Early>));
  show(first);
  unmount = () => flushSync(() => root.unmount());
  const pages = () => box.childNodes.map((el) => ({ says: el.textContent, inert: 'inert' in el.attrs, early: el.attrs.class === 'ti-early' })).filter(({ says }) => says);
  return {
    /** The router starts to ask the server for a page. */
    async go(href: string, type = 'push') {
      const url = new URL(href, 'https://thinice.example');
      Object.assign(window.location, { href: `https://thinice.example${nav.path}`, pathname: nav.path });
      onRouterTransitionStart(url.pathname + url.search, type);
      await settle();
    },
    /** The server's answer has come. */
    async arrive(href: string, page: ReactNode) {
      const url = new URL(href, 'https://thinice.example');
      [nav.path, nav.query] = [url.pathname, url.search];
      show(page);
      await settle();
    },
    pages, box: box as El,
    says: () => pages().map(({ says, inert, early }) => `${says}${early ? ' over' : ''}${inert ? ' under' : ''}`),
  };
}

// First here: a file is loaded once.
test('the files of the pages that can be asked for are loaded when somebody is about to ask, not with every page', async () => {
  Object.assign(document, { readyState: 'interactive' });
  const { says } = site();
  await settle();
  warm();
  await settle();
  expect(nav.loaded).toEqual([]);   // the open page still loads its own: the wallet menu would wait for these
  load();
  await settle();
  expect(nav.loaded.sort()).toEqual(['token', 'trade', 'wallet']);
  expect(says()).toEqual(['How much comes back?']);
});

test('the page is drawn at once over the old one, and stays when the router gets to it', async () => {
  const { go, arrive, says } = site();
  await go(link(COIN));
  expect(says()).toEqual(['How much comes back? under', 'COIN 1000 - early over']);
  await arrive(link(COIN), <TokenPage coinType={COIN} amountUsd={1_000} />);
  expect(says()).toEqual(['COIN 1000 - here']);
  expect([made, gone]).toEqual([['COIN 1000'], []]);   // the same instance: nothing is asked twice
});

test('development: React runs every effect twice, and the page still stays', async () => {
  const { go, arrive, says } = site(<Check />, true);
  await go(link(COIN));
  await arrive(link(COIN), <TokenPage coinType={COIN} amountUsd={1_000} />);
  expect(says()).toEqual(['COIN 1000 - here']);
  expect(made.length - gone.length).toBe(1);
});

test("the early page's own scroll becomes the window's", async () => {
  const { go, arrive, box } = site();
  await go(link(COIN));
  Object.assign(box.childNodes.at(-1)!, { scrollTop: 420 });
  expect(scrolled).toEqual([]);
  await arrive(link(COIN), <TokenPage coinType={COIN} amountUsd={1_000} />);
  expect(scrolled).toEqual([{ top: 420, behavior: 'instant' }]);
});

test('a wallet, and the query of an early page', async () => {
  const { go, arrive, says } = site();
  await go(`/w/${WALLET}?tab=trades`);
  expect(says().at(-1)).toBe('0xccc trades early over');   // the router still has the old query
  await arrive(`/w/${WALLET}?tab=trades`, <WalletPage address={WALLET} />);
  expect(says()).toEqual(['0xccc trades here']);
});

test('the other tab of a wallet before its page has come: it opens at once on the same page', async () => {
  const { go, arrive, says } = site();
  await go(`/w/${WALLET}`);
  expect(says().at(-1)).toBe('0xccc - early over');
  await go(`/w/${WALLET}?tab=trades`);
  expect(says().at(-1)).toBe('0xccc trades early over');
  await go(`/w/${WALLET}`);
  expect(says().at(-1)).toBe('0xccc - early over');
  await arrive(`/w/${WALLET}`, <WalletPage address={WALLET} />);
  expect(says()).toEqual(['0xccc - here']);
  expect([made, gone]).toEqual([['0xccc'], []]);
});

test('the keys scroll the early page: it takes the focus that the old page loses, and gives it back when it is the page itself', async () => {
  const focus = vi.spyOn(El.prototype, 'focus'), { go, arrive, box } = site();
  await go(link(COIN));
  const page = box.childNodes.at(-1)!;
  expect([tab.doc.activeElement === page, page.attrs.tabindex, focus.mock.calls]).toEqual([true, '-1', [[{ preventScroll: true }]]]);
  await arrive(link(COIN), <TokenPage coinType={COIN} amountUsd={1_000} />);
  expect([page.attrs.tabindex, focus.mock.calls.length]).toEqual([undefined, 1]);
});

test('from a coin to its map and back: a page of its own, the amount goes with it', async () => {
  const first = <TokenPage coinType={COIN} amountUsd={500} />;
  nav.path = new URL(link(COIN), 'https://thinice.example').pathname;
  const { go, arrive, says } = site(first);
  const map = `/t/${encodeURIComponent(COIN)}/map?amount=500`;
  await go(map);
  expect(says()).toEqual(['COIN 500 - here under', 'map of COIN 500 - early over']);
  await arrive(map, <MapPage coinType={COIN} amountUsd={500} />);
  expect(says()).toEqual(['map of COIN 500 - here']);
  await go(link(COIN, 500), 'traverse');
  await arrive(link(COIN, 500), first);
  expect(says()).toEqual(['COIN 500 - here']);
});

test('a trade', async () => {
  const { go, arrive, says } = site();
  await go(`/w/tx/${TRADE}`);
  expect(says()).toEqual(['How much comes back? under', 'trade Gob6 - early over']);
  await arrive(`/w/tx/${TRADE}`, <TradePage digest={TRADE} />);
  expect(says()).toEqual(['trade Gob6 - here']);
  expect([made, gone]).toEqual([['trade Gob6'], []]);
});

test('only full addresses are drawn: for the rest the old page waits as before', async () => {
  const { go, says } = site();
  for (const href of ['/t/NOPE', '/t/0x12', '/t/NOPE/map?amount=1000', `${link(COIN).split('?')[0]}/more`, '/w/0x12', '/w', '/w/tx/Gob6GBob', `/w/tx/${TRADE}0`, '/']) await go(href);
  expect(says()).toEqual(['How much comes back?']);
});

test('from a coin to the same coin with another amount, and back: the router keeps the first page itself', async () => {
  const first = <TokenPage coinType={COIN} amountUsd={1_000} />;
  nav.path = new URL(link(COIN), 'https://thinice.example').pathname;
  const { go, arrive, says } = site(first);
  await go(link(COIN, 500));
  expect(says()).toEqual(['COIN 1000 - here under', 'COIN 500 - early over']);
  await arrive(link(COIN, 500), <TokenPage coinType={COIN} amountUsd={500} />);
  expect(says()).toEqual(['COIN 500 - here']);
  await go(link(COIN), 'traverse');
  await arrive(link(COIN), first);
  expect(says()).toEqual(['COIN 1000 - here']);
});

test('the same page again: nothing new is drawn', async () => {
  const page = <TokenPage coinType={COIN} amountUsd={1_000} />;
  const { go, says } = site(page);
  await go(link(COIN));
  expect(says()).toEqual(['COIN 1000 - here']);
  expect(made).toEqual(['COIN 1000']);
});

test('a second question before the first page has come: only the last one is drawn', async () => {
  const { go, arrive, says } = site();
  await go(link(COIN));
  await go(link(OTHER));
  expect(says()).toEqual(['How much comes back? under', 'OTHER 1000 - early over']);
  await arrive(link(OTHER), <TokenPage coinType={OTHER} amountUsd={1_000} />);
  expect(says()).toEqual(['OTHER 1000 - here']);
  expect(gone).toEqual(['COIN 1000']);
});

test('from an early page to another one: the first stays under it as wide as it was', async () => {
  const { go, arrive, says, box } = site();
  await go(link(COIN));
  await arrive(link(COIN), <TokenPage coinType={COIN} amountUsd={1_000} />);
  await go(link(OTHER));
  expect(says()).toEqual(['COIN 1000 - here under', 'OTHER 1000 - early over']);
  expect(box.childNodes.map((el) => (el.style as unknown as { width?: string }).width || 'any')).toEqual(['375px', '375px', 'any']);
  await arrive(link(OTHER), <TokenPage coinType={OTHER} amountUsd={1_000} />);
  expect(says()).toEqual(['OTHER 1000 - here']);
});

test('"Back" and another page take the early one away', async () => {
  const { go, arrive, says } = site();
  await go(link(COIN));
  await go('/', 'traverse');
  expect(says()).toEqual(['How much comes back?']);
  await go(link(COIN));
  await arrive('/w', <h1>In hand now</h1>);
  expect(says()).toEqual(['In hand now']);
});

test('the server has something else to say: its page is shown, "not found" included', async () => {
  const { go, arrive, says } = site();
  await go(link(COIN));
  await arrive(link(COIN), <h1>not found</h1>);
  expect(says()).toEqual(['not found']);
});

test('the same coin again from "not found": the router would stay there, so the browser opens the page itself', async () => {
  const { go, arrive, says } = site();
  await go(link(COIN));
  await arrive(link(COIN), <h1>not found</h1>);
  await go(link(COIN, 500));
  expect([says(), opened]).toEqual([['not found'], [link(COIN, 500)]]);
  // Another path: the router leaves "not found".
  await go(link(OTHER));
  expect([says(), opened.length]).toEqual([['not found under', 'OTHER 1000 - early over'], 1]);
  await arrive(link(OTHER), <TokenPage coinType={OTHER} amountUsd={1_000} />);
  await go(link(OTHER, 500));
  expect([says(), opened.length]).toEqual([['OTHER 1000 - here under', 'OTHER 500 - early over'], 1]);
});

test('the bar goes through the arrival of the router as it is: its path is the one of its page', async () => {
  const { go, arrive } = site();
  await go(`/w/${WALLET}?tab=trades`);
  await arrive(`/w/${WALLET}?tab=trades`, <WalletPage address={WALLET} />);
  expect([...new Set(nav.paths)]).toEqual([`/w/${WALLET}`]);
});

test('the early page breaks: the old one waits for the router, whose own page is shown', async () => {
  const silent = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { go, arrive, says } = site();
  nav.fails = new Error('broken');
  await go(link(COIN));
  expect(says()).toEqual(['How much comes back?']);
  nav.fails = false;
  await arrive(link(COIN), <TokenPage coinType={COIN} amountUsd={1_000} />);
  expect(says()).toEqual(['COIN 1000 - here']);
  silent.mockRestore();
});

test('the page breaks later: the error reaches the error page of the site', async () => {
  class Broken extends Component<{ children: ReactNode }> {
    state = { says: '' };
    static getDerivedStateFromError = (error: Error) => ({ says: `the check did not open: ${error.message}` });
    render() { return this.state.says ? <h1>{this.state.says}</h1> : this.props.children; }
  }
  const silent = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { go, arrive, says } = site();
  await go(link(COIN));
  await arrive(link(COIN), <Broken><TokenPage coinType={COIN} amountUsd={1_000} /></Broken>);
  flushSync(() => nav.fail(new Error('oops')));
  await settle();
  expect(says()).toEqual(['the check did not open: oops']);
  // The next visit is a new page, whatever happened to the last one.
  await go('/check');
  await arrive('/check', <Check />);
  await arrive(link(COIN), <TokenPage coinType={COIN} amountUsd={1_000} />);
  expect(says()).toEqual(['COIN 1000 - here']);
  silent.mockRestore();
});

