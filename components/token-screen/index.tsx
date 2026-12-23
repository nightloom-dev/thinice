'use client';
// Загрузка экрана токена: token, curve и clusters — параллельно, каждый блок показывается по мере прихода.
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { CurveResponse, ExplainResponse, SimulateResponse, StressResponse, TokenResponse } from '../../src/contracts';
import { load, loadClusters } from '../load';
import { onPost, readPost } from '../post-memo';
import { dueQuote, model, reopened, sameRequest, type ScreenState } from './model';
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

  const { recurve, x, base } = model(state);
  const askedWider = useRef(false);
  useEffect(() => {
    if (!recurve || askedWider.current) return;
    askedWider.current = true;
    void load<CurveResponse>(`/api/curve${query}`).then((wider) => setState((s) => ({ ...s, wider })));
  }, [recurve, query]);

  const baseKey = JSON.stringify(base);
  const due = dueQuote(state);
  const dueKey = due && JSON.stringify(due);
  useEffect(() => {
    if (!dueKey) return;
    const { amountUsd, x } = JSON.parse(dueKey) as NonNullable<typeof due>;
    // Базовый источник не меняется, пока отчёт о кластерах тот же.
    const slot = JSON.stringify(x) === baseKey ? 'base' : 'stress';
    setState((s) => ({ ...s, [slot]: { amountUsd, x } }));
    void load<StressResponse>('/api/stress', { coinType, amountUsd, x }).then((answer) =>
      // Ответ на уже заменённый запрос выбрасываем.
      setState((s) => (s[slot] && sameRequest(s[slot], amountUsd, x) ? { ...s, [slot]: { ...s[slot], ...answer } } : s)));
  }, [dueKey, baseKey, coinType]);

  // Объяснение — на сумму, на которой открыли; другую — по кнопке: после остановки ползунка идёт только котировка (AC-4).
  // Ждёт кластеры: сервер берёт их из кэша.
  const explainUsd = state.explainUsd ?? initialAmountUsd;
  const clustersDone = !!(state.clusters.data || state.clusters.error);
  // Пост или тикер о той же монете и сумме, введённый на этом экране: запись читаем заново.
  // Другая монета или сумма — другой URL, экран пересоздастся сам.
  const [postVersion, setPostVersion] = useState(0);
  useEffect(() => onPost((coin, amountUsd) => {
    if (coin !== coinType || amountUsd !== initialAmountUsd) return;
    setState((s) => reopened(s, initialAmountUsd));
    setPostVersion((v) => v + 1);
  }), [coinType, initialAmountUsd]);
  useEffect(() => {
    const post = readPost(coinType);
    // Пост стоит над сценой: показываем сразу, чтобы экран не прыгал после кластеров.
    if (post || clustersDone) setState((s) => ({ ...s, explain: { amountUsd: explainUsd, post } }));
    if (!clustersDone) return;
    void load<ExplainResponse>('/api/explain', { coinType, amountUsd: explainUsd, claims: post?.claims }).then((answer) =>
      setState((s) => (s.explain?.amountUsd === explainUsd && s.explain.post === post ? { ...s, explain: { ...s.explain, ...answer } } : s)));
  }, [clustersDone, explainUsd, coinType, postVersion]);

  const router = useRouter();
  async function share() {
    patch({ share: {} });
    const answer = await load<{ id: string }>('/api/verdict', { coinType, amountUsd: state.amountUsd });
    if (answer.data) router.push(`/v/${answer.data.id}`);
    else patch({ share: answer });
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
      onAmount={(amountUsd) => patch({ amountUsd })}
      // Отказавшую котировку новая остановка запрашивает снова.
      onSettled={(settled) => patch({
        settled,
        ...(state.stress?.error && { stress: undefined }),
        ...(state.base?.error && { base: undefined }),
        ...(state.fixUsd !== undefined && !state.fixClosed && { fixUsd: settled }),
      })}
      onFix={() => patch({ fixUsd: state.amountUsd, fixClosed: false })}
      onClose={() => patch({ fixClosed: true })}
      onOutcome={(outcome) => patch({ outcome })}
      onHolding={(holding) => patch({ holding })}
      onCheck={check}
      onShare={() => void share()}
      onExplain={() => patch({ explainUsd: state.amountUsd })}
    />
  );
}
