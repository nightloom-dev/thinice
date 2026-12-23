'use client';
// Отчёты о монете: token, curve и clusters — параллельно, каждый блок показывается по мере прихода. Общие у экрана токена и карты.
import { notFound } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { CurveResponse, TokenResponse } from '../../src/contracts';
import { load, loadClusters } from '../load';
import { model, type ScreenState } from './model';

export function useReports(coinType: string, amountUsd: number) {
  const [state, setState] = useState<ScreenState>({ token: {}, curve: {}, clusters: {}, amountUsd });
  const [attempt, setAttempt] = useState(0);
  const query = `?type=${encodeURIComponent(coinType)}`;

  useEffect(() => {
    let current = true;                 // ответ прошлой попытки новую не затирает
    const put = (part: Partial<ScreenState>) => current && setState((s) => ({ ...s, ...part }));
    const token = load<TokenResponse>(`/api/token${query}`);
    void token.then((token) => put({ token }));
    void load<CurveResponse>(`/api/curve${query}`).then((curve) => put({ curve }));
    void loadClusters(`/api/clusters${query}`, token).then((clusters) => put({ clusters }));
    return () => { current = false; };
  }, [query, attempt]);

  // Такой монеты нет — страница «ничего не нашли». Только по /api/token: кривая тем же кодом отвечает и на монету без decimals.
  if (['TOKEN_NOT_FOUND', 'INVALID_INPUT'].includes(state.token.error?.code ?? '')) notFound();

  const { recurve } = model(state);
  const askedWider = useRef(false);
  useEffect(() => {
    if (!recurve || askedWider.current) return;
    askedWider.current = true;
    void load<CurveResponse>(`/api/curve${query}`).then((wider) => setState((s) => ({ ...s, wider })));
  }, [recurve, query]);

  /** «Try again»: все три отчёта заново. */
  const retry = () => {
    askedWider.current = false;
    setState((s) => ({ ...s, token: {}, curve: {}, clusters: {}, wider: undefined }));
    setAttempt((n) => n + 1);
  };
  return { state, setState, retry };
}
