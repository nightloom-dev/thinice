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
import { browser, type El } from './dom.ts';

const nav = vi.hoisted(() => ({ path: '/check', query: '', loaded: [] as string[], fails: false as unknown, fail: undefined as unknown as (error: Error) => void }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.path, useSearchParams: () => new URLSearchParams(nav.query) }));
vi.mock('../../components/top-bar', () => ({ TopBar: () => null }));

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
const TokenPage = ({ coinType, amountUsd }: { coinType: string; amountUsd: number }) =>
  <Page at={`/t/${encodeURIComponent(coinType)}?amount=${amountUsd}`}><Screen name={`${coinType.split('::').at(-1)} ${amountUsd}`} /></Page>;
const WalletPage = ({ address }: { address: string }) => <Page at={`/w/${address}`}><Screen name={address.slice(0, 5)} /></Page>;
const MapPage = ({ coinType, amountUsd }: { coinType: string; amountUsd: number }) =>
  <Page at={`/t/${encodeURIComponent(coinType)}/map?amount=${amountUsd}`}><Screen name={`map of ${coinType.split('::').at(-1)} ${amountUsd}`} /></Page>;
const TradePage = ({ digest }: { digest: string }) => <Page at={`/w/tx/${digest}`}><Screen name={`trade ${digest.slice(0, 4)}`} /></Page>;
vi.mock('../../components/token-screen/page', () => { nav.loaded.push('token'); return { TokenPage }; });
vi.mock('../../components/wallet/page', () => { nav.loaded.push('wallet'); return { WalletPage }; });
vi.mock('../../components/map/page', () => { nav.loaded.push('map'); return { MapPage }; });
vi.mock('../../components/trade/page', () => { nav.loaded.push('trade'); return { TradePage }; });

const tab = browser();
const turn = setImmediate;
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise(turn); };
const COIN = `0x${'a'.repeat(64)}::coin::COIN`, OTHER = `0x${'b'.repeat(64)}::other::OTHER`, WALLET = `0x${'c'.repeat(64)}`;
const TRADE = 'Gob6GBobsjoonmPJj5ATFXZ7in9xmwqRJ3R4qTRpWKey';
const link = (coinType: string, amountUsd = 1_000) => `/t/${encodeURIComponent(coinType)}?amount=${amountUsd}`;

let unmount: () => void, scrolled: unknown[];
beforeEach(() => {
  Object.assign(nav, { path: '/check', query: '', fails: false });
  [made, gone, scrolled] = [[], [], []];
  Object.assign(window, { scrollTo: (to: unknown) => scrolled.push(to) });
  Object.assign(document, { documentElement: { clientWidth: 375 } });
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
  const { says } = site();
  await settle();
  expect(nav.loaded).toEqual([]);
  warm();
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
  silent.mockRestore();
});

