'use client';
// The page of a coin, its map, a wallet or a trade needs only its address from the server. So the browser draws it as soon
// as the address is known, over the old page. When the server answers, the same page stays: nothing is asked or written twice.
import { usePathname } from 'next/navigation';
import { Component, createRef, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_AMOUNT_USD } from '../../lib/thresholds';
import { mapHref, readAmount, tokenHref, tradeHref, walletHref } from '../ui';
import { type Failed, HereContext, onNavigate } from './here';
import { Page } from './page';

// Only what stands under the bar. With the bar in these files too, the server's HTML would no longer name the wallet code
// that the bar needs, and the browser would ask for it late.
const token = () => import('../token-screen');
const wallet = () => import('../wallet');
const map = () => import('../map');
const trade = () => import('../trade');
/** The open page needs its own files first: on a slow line the wallet menu would wait for these. */
const loaded = () => new Promise<void>((done) => {
  if (document.readyState === 'complete') done();
  else window.addEventListener('load', () => done(), { once: true });
});

/** Undefined for all other pages. The server checks the address in full, and "not found" replaces the early page. */
function pageOf({ pathname, searchParams }: URL): { at: string; draw: () => Promise<ReactNode> } | undefined {
  const asked = (page: RegExp) => decodeURIComponent(page.exec(pathname)?.[1] ?? '');
  const coinType = asked(/^\/t\/([^/]+)(?:\/map)?$/), address = asked(/^\/w\/([^/]+)$/), digest = asked(/^\/w\/tx\/([^/]+)$/);
  if (/^0x[\da-f]+::\w+::\w/i.test(coinType)) {
    const amountUsd = readAmount(searchParams.get('amount')) ?? DEFAULT_AMOUNT_USD;
    return pathname.endsWith('/map') ? { at: mapHref(coinType, amountUsd), draw: () => map().then(({ MapScreen }) => <MapScreen coinType={coinType} amountUsd={amountUsd} />) }
      : { at: tokenHref(coinType, amountUsd), draw: () => token().then(({ TokenScreen }) => <TokenScreen coinType={coinType} initialAmountUsd={amountUsd} />) };
  }
  if (/^0x[\da-f]{64}$/i.test(address)) return { at: walletHref(address), draw: () => wallet().then(({ OneWallet }) => <OneWallet address={address} />) };
  if (/^[1-9A-HJ-NP-Za-km-z]{43,44}$/.test(digest)) return { at: tradeHref(digest), draw: () => trade().then(({ TradeScreen }) => <TradeScreen digest={digest} />) };
  return undefined;
}

/** width: of the old page. Without its scroll bar it would wrap differently, and "Back" would find another place. */
interface Drawn { at: string; url: URL; page: ReactNode; width: number; arrived?: true }
/** here: the page that the router shows. */
interface State { here?: string; drawn: Drawn[]; failed?: Failed }

/** The router did not get to them. */
const dropEarly = (s: State): State => ({ ...s, drawn: s.drawn.filter(({ arrived }) => arrived) });
const stays = (here?: string) => ({ at, arrived }: Drawn) => !arrived || at === here;

/** early: its address, until the router gets to it. */
function Inside({ early, children }: { early?: URL; children: ReactNode }) {
  const here = useMemo(() => ({ drawn: [], early }), [early]);
  return <HereContext value={here}>{children}</HereContext>;
}
interface SheetProps {
  early?: URL;
  /** The width to keep while another early page is over this one. */
  under?: number;
  onError: (error: unknown) => void;
  children: ReactNode;
}
/** A class, because only a class can catch an error and look at the page right before it changes. */
class Sheet extends Component<SheetProps> {
  state = { failed: false };
  box = createRef<HTMLDivElement>();
  static getDerivedStateFromError = () => ({ failed: true });
  componentDidCatch(error: unknown) { this.props.onError(error); }
  /** The keys scroll what has the focus, and the old page has just lost it. */
  componentDidMount() { if (this.props.early) this.box.current?.focus({ preventScroll: true }); }
  /** The page's own scroll becomes the window's. */
  getSnapshotBeforeUpdate({ early }: SheetProps) { return early && !this.props.early ? this.box.current?.scrollTop ?? null : null; }
  componentDidUpdate(...[, , top]: [SheetProps, object, number | null]) {
    if (top !== null) window.scrollTo({ top, behavior: 'instant' });
  }
  render() {
    const { early, under, children } = this.props;
    return !this.state.failed && (
      <div ref={this.box} className={early && 'ti-early'} tabIndex={early && -1} inert={!!under} style={{ width: under }}><Inside early={early}>{children}</Inside></div>
    );
  }
}

export function Early({ children }: { children: ReactNode }) {
  const [{ here, drawn, failed }, setState] = useState<State>({ drawn: [] });
  const pathname = usePathname();
  /** What the router is asking the server for. */
  const next = useRef<string>(undefined);
  /** The page that the router shows. None on "not found" and on the error page. */
  const there = useRef<string>(undefined);

  // Before the effects of the page: its search field asks to warm up there.
  useLayoutEffect(() => onNavigate({
    warm: () => void loaded().then(() => Promise.all([token(), wallet(), trade()])).catch(() => {}),
    open(href) {
      const url = href === undefined ? undefined : new URL(href, window.location.href);
      const page = url?.origin === window.location.origin ? pageOf(url) : undefined;
      // The router leaves "not found" and the error page only when the path changes. With the same path it would stay there
      // for ever, and the early page over it would wait for ever. `replace`: the router adds the entry to the history itself.
      if (page && !there.current && url!.pathname === window.location.pathname) return window.location.replace(url!);
      next.current = page?.at;
      // The early page waits for the router together with the user, unless the router stays where it is.
      if (!page && url && url.pathname !== window.location.pathname) return;
      setState((s) => (!page || page.at === s.here ? dropEarly(s) : s));
      page?.draw().then((view) => {
        if (next.current !== page.at) return;
        const drawing = { at: page.at, url: url!, page: <Page at={page.at}>{view}</Page>, width: document.documentElement.clientWidth };
        const same = ({ at, arrived }: Drawn) => at === page.at && !arrived;
        setState((s) => {
          if (page.at === s.here) return s;
          // Another tab of an early page: the page stays, only its query is new.
          return { ...s, drawn: s.drawn.some(same) ? s.drawn.map((one) => (same(one) ? { ...one, url: url! } : one)) : [...dropEarly(s).drawn.filter(stays(s.here)), drawing] };
        });
      }, () => {});   // the router loads the same files, and its error is the one to show
    },
  }), []);

  const arrive = useCallback((at: string) => {
    next.current = undefined;
    there.current = at;
    setState((s) => ({ here: at, drawn: s.drawn.filter((one) => one.at === at).map((one) => ({ ...one, arrived: true })) }));
    return () => {
      if (there.current === at) there.current = undefined;
      setState((s) => (s.here === at ? { ...s, here: undefined } : s));
    };
  }, []);
  // The router got to another page: "not found", an error or a page that the browser does not draw. An old failure stays
  // behind: the same address can be fine the next time.
  useLayoutEffect(() => {
    next.current = undefined;
    setState((s) => ({ ...dropEarly(s), failed: undefined }));
  }, [pathname]);
  // Not on leaving: in development React runs every effect twice.
  useEffect(() => setState((s) => ({ ...s, drawn: s.drawn.filter(stays(s.here)) })), [here]);

  const shown = drawn.filter(stays(here));
  const early = shown.find(({ arrived }) => !arrived);
  const addresses = shown.map(({ at }) => at).join(' ');
  const sent = useMemo(() => ({ drawn: addresses.split(' '), arrive, failed }), [addresses, arrive, failed]);
  return (
    <>
      {/* The old page stays in place under the early one, so that "Back" finds it scrolled as it was. */}
      <div inert={!!early} style={{ width: early?.width }}><HereContext value={sent}>{children}</HereContext></div>
      {shown.map(({ at, url, page, arrived }) => (
        // If an early page fails, the router's own page is drawn in its turn.
        <Sheet
          key={at} early={arrived ? undefined : url} under={arrived && early?.width}
          onError={(error) => setState((s) => ({ ...s, drawn: s.drawn.filter((one) => one.at !== at), failed: arrived && { at, error } }))}
        >{page}</Sheet>
      ))}
    </>
  );
}
