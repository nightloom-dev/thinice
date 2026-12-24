'use client';
// Экран поста: поле, разбор текста через /api/resolve, затем монета и статусы обещаний.
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { CurveResponse, ExplainResponse, TokenResponse } from '../../src/contracts';
import { Button } from '../ink/forms.tsx';
import { load, loadClusters } from '../load';
import { type Answer, ask, hrefFor, POST_EXAMPLE, remember, ResolveAnswer } from '../smart-input';
import { model, type ScreenState } from '../token-screen/model';
import { type Checked, PostTitle, PostView } from './view';

/** Пост, у которого монета уже известна. */
type Found = Pick<Checked, 'text' | 'claims'> & { coin: NonNullable<Checked['coin']> };

/** Ответы о монете и обещаниях. Объяснение ждёт кластеры: сервер берёт их из кэша. */
export async function checkCoin({ coin: { coinType, amountUsd }, claims }: Found, request: typeof fetch, put: (part: Partial<Checked>) => void) {
  const query = `?type=${encodeURIComponent(coinType)}`;
  const token = load<TokenResponse>(`/api/token${query}`, undefined, request);
  const curve = load<CurveResponse>(`/api/curve${query}`, undefined, request);
  const clusters = await loadClusters(`/api/clusters${query}`, token, request);
  const explained = claims?.length
    ? load<ExplainResponse>('/api/explain', { coinType, amountUsd, claims }, request).then((explain) => put({ explain })) : undefined;
  const state: ScreenState = { token: await token, curve: await curve, clusters, amountUsd };
  // Продавцы не влезли в сетку кривой — один повтор, как на экране токена (ADR-0015).
  if (model(state).recurve) state.wider = await load<CurveResponse>(`/api/curve${query}`, undefined, request);
  put({ state });
  await explained;
}

export function PostScreen() {
  const router = useRouter();
  const [text, setText] = useState('');
  const [answer, setAnswer] = useState<Answer | null>(null);       // под полем: выбор монеты или почему разбора нет
  const [checked, setChecked] = useState<Checked | null>(null);
  const pending = useRef<AbortController>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const reading = !!checked && !checked.coin;
  useEffect(() => () => pending.current?.abort(), []);

  /** Новый разбор отменяет прежний: поздний ответ на старый текст не применяем. */
  function begin(next: Checked) {
    pending.current?.abort();
    setAnswer(null);
    setChecked(next);
    const { signal } = (pending.current = new AbortController());
    const request: typeof fetch = (url, init) => fetch(url, { ...init, signal });
    return { signal, request };
  }

  async function check({ text, claims, coin }: Found) {
    const post = { text, claims, coin };
    const { signal, request } = begin(post);
    await checkCoin(post, request, (part) => { if (!signal.aborted) setChecked((now) => now && { ...now, ...part }); });
  }

  async function read(typed: string) {
    const text = typed.trim();
    if (!text || reading) return;
    const { signal, request } = begin({ text });
    const next = await ask(text, request);
    if (signal.aborted) return;
    const result = next.status === 'done' ? next.result : undefined;
    if (result) remember(result, text);
    if ((result?.kind === 'post' || result?.kind === 'token') && result.coinType) {
      const { coinType, amountUsd } = result;
      return check({ text, claims: result.kind === 'post' ? result.claims : undefined, coin: { coinType, amountUsd } });
    }
    setChecked(null);
    setAnswer(next.status === 'done' ? { ...next, text } : next);
    const href = result && hrefFor(result);   // кошелёк или сделка
    if (href) router.push(href);
  }

  function pick(coinType: string) {
    if (answer?.status !== 'done' || answer.result.kind !== 'choose') return;
    const { claims, amountUsd } = answer.result;
    void check({ text: answer.text!, claims, coin: { coinType, amountUsd } });
  }

  function retry() {
    if (!checked) return;
    const { text, claims, coin } = checked;
    void (coin && claims ? check({ text, claims, coin }) : read(text));
  }

  // Как на старте: Enter отправляет, Shift+Enter — перенос строки.
  const enter = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void read(text);
  };

  return (
    <>
      <PostTitle checked={checked} />
      <form className="find big post-ask" onSubmit={(event) => { event.preventDefault(); void read(text); }}>
        <textarea
          ref={field} className="ti-input print-field" aria-label="Text of an X post" placeholder="Paste the text of the post" rows={3}
          autoComplete="off" spellCheck={false} value={text} onKeyDown={enter}
          onChange={(event) => {
            setText(event.target.value);
            setAnswer(null);
            if (!reading) return;
            pending.current?.abort();
            setChecked(null);
          }}
        />
        <Button type="submit" variant={checked?.coin ? 'default' : 'primary'} disabled={reading}>Check</Button>
        {answer && <div className="hint"><ResolveAnswer answer={answer} onRetry={() => void read(text)} onPick={pick} /></div>}
      </form>
      {checked && <PostView checked={checked} onRetry={retry} />}
      {/* Только на пустой странице: свой текст пример не затрёт. Кнопка уходит, фокус — в поле: Enter отправит. */}
      {!text && !checked && !answer && (
        <div className="btns after"><Button variant="text" onClick={() => { setText(POST_EXAMPLE); field.current?.focus(); }}>Try an example</Button></div>
      )}
    </>
  );
}
