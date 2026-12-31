'use client';
import { useEffect, useRef, useState } from 'react';
import { EXACT_QUOTE_DELAY_MS } from '../../lib/thresholds';
import type { ExplainResponse, SimulateResponse, StressResponse } from '../../src/contracts';
import { useEarly, useQuery } from '../early/here';
import { lastStep } from '../ink/chart.tsx';
import { load } from '../load';
import { onPost, readPost } from '../post-memo';
import { readAmount } from '../ui';
import { onPush } from '../use-push';
import { dueQuote, model, reopened, sameRequest, type ScreenState } from './model';
import { useReports } from './reports';
import { type Plan, planText, readPlan } from './scenario';
import { TokenView } from './view';

interface Address { amountUsd: number; own?: Plan }

/** The URL is newer than initialAmountUsd: the user's own scenario changes it without the server. */
export function TokenScreen({ coinType, initialAmountUsd }: { coinType: string; initialAmountUsd: number }) {
  const query = useQuery();
  const early = useEarly();
  const read = (params: Pick<URLSearchParams, 'get'>): Address =>
    ({ amountUsd: readAmount(params.get('amount')) ?? initialAmountUsd, own: readPlan(params.get('own'), lastStep) });
  const [opened, setOpened] = useState(() => read(query));
  const { state, setState, retry: reload } = useReports(coinType, opened.amountUsd);
  const patch = (part: Partial<ScreenState>) => setState((s) => ({ ...s, ...part }));
  // A timer lags in a background tab, the clock doesn't.
  const [ageMs, setAgeMs] = useState(0);
  const priced = !!state.curve.data;
  useEffect(() => {
    if (!priced) return;
    const at = Date.now();
    const timer = setInterval(() => setAgeMs(Date.now() - at), 60_000);
    return () => clearInterval(timer);
  }, [priced]);

  const [own, setOwn] = useState(opened.own);
  const address = JSON.stringify(read(query));
  const shown = useRef(address);
  /** `from` is the URL it will replace. */
  const late = useRef<{ from: string; url: URL; timer: ReturnType<typeof setTimeout> }>(undefined);
  /** The URL a started navigation is leaving: until it changes, any write would cancel that navigation. */
  const left = useRef(early && window.location.href);
  function keep(plan: Plan | undefined, amountUsd = state.amountUsd) {
    setOwn(plan);
    const from = window.location.href;
    const url = new URL(from);
    if (plan) {
      url.searchParams.set('own', planText(plan));
      url.searchParams.set('amount', String(amountUsd));
    } else url.searchParams.delete('own');
    drop();
    // Safari throws after about a hundred URL changes per 30 s, and Next repeats each of ours, so the URL
    // is written once after the user stops.
    late.current = { from, url, timer: setTimeout(write, EXACT_QUOTE_DELAY_MS) };
  }
  function drop() {
    clearTimeout(late.current?.timer);
    late.current = undefined;
  }
  function write() {
    const due = late.current;
    drop();
    // During the pause a navigation has changed the URL or is about to.
    if (!due || window.location.href !== due.from || due.from === left.current) return;
    shown.current = JSON.stringify(read(due.url.searchParams));
    try {
      window.history.replaceState(null, '', due.url);
    } catch {
      // Only the link would lag, the screen is already updated.
    }
  }
  // Write before the navigation, so that "Back" restores the scenario; a late write would cancel the navigation.
  function leave(href: string) {
    const here = href === window.location.href;
    if (!here) write();
    // The URL won't change any more, so there is nothing to wait for.
    left.current = href === window.location.href ? undefined : window.location.href;
    // A navigation to the same URL never reaches the screen, so reopen it here.
    if (here && late.current) reopen(read(new URL(href).searchParams));
  }
  useEffect(() => {
    const click = (event: MouseEvent) => {
      const link = (event.target as Element).closest<HTMLAnchorElement>('[href]');
      if (!link) return;
      // A new tab, a download or another site is not a router navigation: the URL won't change.
      const ours = !link.target && !link.hasAttribute('download') && link.origin === window.location.origin;
      if (!ours || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) write();
      else leave(link.href);
    };
    document.addEventListener('click', click, true);
    const off = onPush((to) => leave(new URL(to, window.location.href).href));
    return () => {
      drop();
      off();
      document.removeEventListener('click', click, true);
    };
  }, [initialAmountUsd]);

  // While the page was early, nothing could be written: the URL was still the one of the previous page.
  useEffect(() => {
    if (!early && JSON.stringify(own) !== JSON.stringify(opened.own)) keep(own);
  }, [early]);

  function reopen(next: Address) {
    drop();
    shown.current = JSON.stringify(next);
    setOpened(next);
    setOwn(next.own);
    setState((s) => reopened(s, next.amountUsd));
  }
  // Runs after every render: different URLs can read the same, and then `address` doesn't change.
  useEffect(() => {
    if (left.current !== window.location.href) left.current = undefined;
  });
  // A link to the same coin and "Back" after it don't remount the screen. Our own writes reach
  // useSearchParams later: a URL behind window.location is not a navigation.
  useEffect(() => {
    if (address === shown.current) return;
    const now = JSON.stringify(read(new URL(window.location.href).searchParams));
    if (address === now) reopen(JSON.parse(address) as Address);
  }, [address]);

  const { x, base } = model(state);

  const baseKey = JSON.stringify(base);
  const due = dueQuote(state);
  const dueKey = due && JSON.stringify(due);
  useEffect(() => {
    if (!dueKey) return;
    const { amountUsd, x } = JSON.parse(dueKey) as NonNullable<typeof due>;
    // The base source stays the same as long as the cluster report does.
    const slot = JSON.stringify(x) === baseKey ? 'base' : 'stress';
    setState((s) => ({ ...s, [slot]: { amountUsd, x } }));
    void load<StressResponse>('/api/stress', { coinType, amountUsd, x }).then((answer) =>
      setState((s) => (s[slot] && sameRequest(s[slot], amountUsd, x) ? { ...s, [slot]: { ...s[slot], ...answer } } : s)));
  }, [dueKey, baseKey, coinType]);

  const explainUsd = state.explainUsd ?? opened.amountUsd;
  const clustersDone = !!(state.clusters.data || state.clusters.error);
  // Any other post or ticker changes the URL and remounts the screen.
  useEffect(() => onPost((coin, amountUsd) => {
    if (coin === coinType && amountUsd === initialAmountUsd) reopen({ amountUsd });
  }), [coinType, initialAmountUsd]);
  useEffect(() => {
    const post = readPost(coinType);
    if (post || clustersDone) setState((s) => ({ ...s, explain: { amountUsd: explainUsd, post } }));
    if (!clustersDone) return;
    void load<ExplainResponse>('/api/explain', { coinType, amountUsd: explainUsd, claims: post?.claims }).then((answer) =>
      setState((s) => (s.explain?.amountUsd === explainUsd && s.explain.post === post ? { ...s, explain: { ...s.explain, ...answer } } : s)));
  }, [clustersDone, explainUsd, coinType, opened]);

  function retry() {
    setAgeMs(0);
    patch({ stress: undefined, base: undefined, proof: undefined, explain: undefined });
    reload();
  }

  function check() {
    const { amountUsd } = state;
    patch({ proof: { amountUsd, x } });
    void load<SimulateResponse>('/api/simulate', { coinType, amountUsd, x }).then(({ data, error }) => {
      const answer = { data: data && { ...data, at: new Date().toISOString() }, error };
      setState((s) => (s.proof && sameRequest(s.proof, amountUsd, x) ? { ...s, proof: { ...s.proof, ...answer } } : s));
    });
  }

  return (
    <TokenView
      coinType={coinType}
      state={state}
      ageMs={ageMs}
      onRetry={retry}
      onAmount={(amountUsd) => patch({ amountUsd, moving: true })}
      onSettled={(settled) => {
        patch({
          settled,
          moving: undefined,
          ...(state.stress?.error && { stress: undefined }),
          ...(state.base?.error && { base: undefined }),
          ...(state.fixUsd !== undefined && !state.fixClosed && { fixUsd: settled }),
        });
        if (own) keep(own, settled);
      }}
      own={own}
      onOwn={keep}
      onFix={() => patch({ fixUsd: state.amountUsd, fixClosed: false })}
      onClose={() => patch({ fixClosed: true })}
      onOutcome={(outcome) => patch({ outcome })}
      onHolding={(holding) => patch({ holding })}
      onCheck={check}
      onExplain={() => {
        setOpened({ ...opened });   // without a new object a retry for the same amount would not run the effect
        patch({ explainUsd: state.amountUsd });
      }}
    />
  );
}
