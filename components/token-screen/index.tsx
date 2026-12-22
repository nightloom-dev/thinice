'use client';
// Загрузка экрана токена: token, curve и clusters — параллельно, каждый блок показывается по мере прихода.
import { useEffect, useRef, useState } from 'react';
import type { CurveResponse, SimulateResponse, StressResponse, TokenResponse } from '../../src/contracts';
import { load, loadClusters } from '../load';
import { dueQuote, model, sameRequest, type ScreenState } from './model';
import { TokenView } from './view';

export function TokenScreen({ coinType, initialAmountUsd }: { coinType: string; initialAmountUsd: number }) {
  const [state, setState] = useState<ScreenState>({ token: {}, curve: {}, clusters: {}, amountUsd: initialAmountUsd });
  const patch = (part: Partial<ScreenState>) => setState((s) => ({ ...s, ...part }));
  const query = `?type=${encodeURIComponent(coinType)}`;

  useEffect(() => {
    const put = (part: Partial<ScreenState>) => setState((s) => ({ ...s, ...part }));
    const q = `?type=${encodeURIComponent(coinType)}`;
    const token = load<TokenResponse>(`/api/token${q}`);
    void token.then((token) => put({ token }));
    void load<CurveResponse>(`/api/curve${q}`).then((curve) => put({ curve }));
    void loadClusters(`/api/clusters${q}`, token).then((clusters) => put({ clusters }));
  }, [coinType]);

  const { recurve, x } = model(state);
  const askedWider = useRef(false);
  useEffect(() => {
    if (!recurve || askedWider.current) return;
    askedWider.current = true;
    void load<CurveResponse>(`/api/curve${query}`).then((wider) => setState((s) => ({ ...s, wider })));
  }, [recurve, query]);

  const due = dueQuote(state);
  const dueKey = due && JSON.stringify(due);
  useEffect(() => {
    if (!dueKey) return;
    const { amountUsd, x } = JSON.parse(dueKey) as NonNullable<typeof due>;
    setState((s) => ({ ...s, stress: { amountUsd, x } }));
    void load<StressResponse>('/api/stress', { coinType, amountUsd, x }).then((answer) =>
      // Ответ на уже заменённый запрос выбрасываем.
      setState((s) => (s.stress && sameRequest(s.stress, amountUsd, x) ? { ...s, stress: { ...s.stress, ...answer } } : s)));
  }, [dueKey, coinType]);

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
      onAmount={(amountUsd) => patch({ amountUsd })}
      // Отказавшую котировку новая остановка запрашивает снова.
      onSettled={(settled) => patch({
        settled,
        ...(state.stress?.error && { stress: undefined }),
        ...(state.fixUsd !== undefined && { fixUsd: settled }),
      })}
      onFix={() => patch({ fixUsd: state.amountUsd })}
      onSource={(choice) => patch({ choice })}
      onCheck={check}
    />
  );
}
