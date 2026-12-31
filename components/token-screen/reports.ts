'use client';
import { notFound } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { CurveResponse } from '../../src/contracts';
import { LOFI } from '../../src/contracts/network';
import { useEarly } from '../early/here';
import { askReports, load } from '../load';
import { remember } from '../watch/checks';
import { model, type ScreenState } from './model';
import { SUPPLY } from './scenario';

/** The middle outcome. The verdict doesn't depend on it. */
export const firstOutcome = (coinType: string) => (coinType === LOFI ? SUPPLY : undefined);

export function useReports(coinType: string, amountUsd: number) {
  const [state, setState] = useState<ScreenState>({ token: {}, curve: {}, clusters: {}, amountUsd, outcome: firstOutcome(coinType) });
  const [attempt, setAttempt] = useState(0);
  const query = `?type=${encodeURIComponent(coinType)}`;

  useEffect(() => {
    let current = true;                 // a late answer of the previous attempt must not replace the new one
    const put = (part: Partial<ScreenState>) => current && setState((s) => ({ ...s, ...part }));
    const asked = askReports(coinType);
    void asked.token.then((token) => put({ token }));
    void asked.curve.then(async (curve) => {
      // Only /api/token knows whether the coin exists, so this is not a pool failure yet.
      if (curve.error?.code === 'TOKEN_NOT_FOUND') await asked.token;
      put({ curve });
    });
    void asked.clusters.then((clusters) => put({ clusters }));
    void asked.all.then((reports) => { if (current) remember(coinType, reports); });
    return () => { current = false; };
  }, [coinType, attempt]);

  // The curve returns the same code for a coin without decimals.
  const lost = ['TOKEN_NOT_FOUND', 'INVALID_INPUT'].includes(state.token.error?.code ?? '');
  // "Not found" names the address of the router: an early page waits for it.
  if (!useEarly() && lost) notFound();

  const { recurve } = model(state);
  const askedWider = useRef(false);
  useEffect(() => {
    if (!recurve || askedWider.current) return;
    askedWider.current = true;
    void load<CurveResponse>(`/api/curve${query}`).then((wider) => setState((s) => ({ ...s, wider })));
  }, [recurve, query]);

  const retry = () => {
    askedWider.current = false;
    setState((s) => ({ ...s, token: {}, curve: {}, clusters: {}, wider: undefined }));
    setAttempt((n) => n + 1);
  };
  return { state: lost ? { ...state, token: {}, curve: {}, clusters: {} } : state, setState, retry };
}
