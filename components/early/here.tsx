'use client';
import { usePathname, useSearchParams } from 'next/navigation';
import { createContext, type ReactNode, useContext, useLayoutEffect } from 'react';

/** href is missing for "Back" and "Forward": the router keeps those pages itself. */
interface Guide { open(href?: string): void; warm(): void }
let guide: Guide | undefined;
export function onNavigate(listener: Guide) {
  guide = listener;
  return () => { guide = undefined; };
}
let back = false;
/** The last move was "Back" or "Forward". */
export const wentBack = () => back;
/** instrumentation-client.ts calls it: the router is about to ask the server for a page. */
export function navigates(href: string, type: string) {
  back = type === 'traverse';
  guide?.open(back ? undefined : href);
}
/** Somebody is about to look for a coin, a wallet or a trade. */
export const warm = () => guide?.warm();

export interface Failed { at: string; error: unknown }
interface Here {
  /** Addresses of the pages that the browser has drawn itself. */
  drawn: string[];
  /** What a drawn page threw after the router got to it. */
  failed?: Failed;
  /** The router shows this page now. */
  arrive?: (at: string) => () => void;
  /** Inside a drawn page, until the router gets to it. */
  early?: URL;
}
export const HereContext = createContext<Here>({ drawn: [] });

/** What the server sent for the address `at`. Nothing if the browser has drawn the same page already. */
export function Sent({ at, children }: { at: string; children: ReactNode }) {
  const { drawn, arrive, failed } = useContext(HereContext);
  // From here it reaches "not found" and the error page of the site.
  if (failed?.at === at) throw failed.error;
  useLayoutEffect(() => arrive?.(at), [arrive, at]);
  return drawn.includes(at) ? null : children;
}

export const useEarly = () => useContext(HereContext).early;

/** The path of this page. While the page is early, the router still has the one of the previous page. */
export function usePath() {
  const path = usePathname();
  return useEarly()?.pathname ?? path;
}

/** The query of this page. While the page is early, the router still has the one of the previous page. */
export function useQuery(): Pick<URLSearchParams, 'get'> {
  const query = useSearchParams();
  return useEarly()?.searchParams ?? query;
}
