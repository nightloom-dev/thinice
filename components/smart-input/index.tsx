'use client';
// Умная строка главной (SPEC §4): спрашивает /api/resolve и ведёт на экран или объясняет, что ввести.
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { AI_MAX_CHARS } from '../../lib/thresholds';
import type { ApiError, ErrorCode, ResolveResult } from '../../src/contracts';
import { load } from '../load';
import { savePost } from '../post-memo';
import { Notice, Skeleton, StampLabel, tokenHref } from '../ui';

export type Answer =
  | { status: 'loading' }
  | { status: 'failed'; error: ApiError['error'] }
  | { status: 'done'; result: ResolveResult; text?: string };

const EXAMPLES = ['$LOFI 500', 'lofi 2k', '$LOFI going to 10x this week, no one can mint more. Aping $500'];
// Источник ответил, но проверить нечего — unknown. Остальные коды — ошибка источника.
export const UNKNOWN: ErrorCode[] = ['INVALID_INPUT', 'TOKEN_NOT_FOUND', 'NO_MARKET'];
const PASTE_TEXT = 'We cannot read X links. Paste the text of the post instead.';
const UNCLEAR = 'We could not tell what this is. Enter a ticker with an amount, a coin type, a wallet address, a transaction digest or the text of a post.';

/** Куда уходим сразу. null — остаёмся на главной: выбор или подсказка. */
export function hrefFor(result: ResolveResult): string | null {
  if (result.kind === 'token') return tokenHref(result.coinType, result.amountUsd);
  if (result.kind === 'post' && result.coinType) return tokenHref(result.coinType, result.amountUsd);
  if (result.kind === 'wallet') return `/w/${encodeURIComponent(result.address)}`;
  if (result.kind === 'trade') return `/w/tx/${encodeURIComponent(result.digest)}`;
  return null;
}

export async function ask(text: string, request: typeof fetch = fetch): Promise<Answer> {
  const { data, error } = await load<ResolveResult>('/api/resolve', { text }, request);
  return error ? { status: 'failed', error } : { status: 'done', result: data! };
}

/** Пост и обещания запоминаем до ухода на экран токена; из текста — только прочитанное начало. */
export function remember(result: ResolveResult, text?: string) {
  if (result.kind === 'token') savePost(result.coinType, undefined, result.amountUsd);
  if (result.kind === 'post' && result.coinType) savePost(result.coinType, { ...result, text: text?.slice(0, AI_MAX_CHARS) }, result.amountUsd);
}

/** Выбор монеты из списка: claims есть, только когда вход был постом. */
export const rememberChoice = (result: Extract<ResolveResult, { kind: 'choose' }>, coinType: string, text?: string) =>
  savePost(coinType, result.claims && { claims: result.claims, truncated: result.truncated, text: text?.slice(0, AI_MAX_CHARS) }, result.amountUsd);

export function ResolveAnswer({ answer }: { answer: Answer }) {
  if (answer.status === 'loading') return <Skeleton label="answer" />;
  if (answer.status === 'failed') {
    const { code, message } = answer.error;
    return <Notice kind={UNKNOWN.includes(code) ? 'unknown' : 'error'} reason={message} />;
  }

  const { result } = answer;
  if (result.kind === 'choose') {
    if (result.options.length === 0) return <Notice kind="unknown" reason="No token with a market matches this ticker." />;
    return (
      <>
        <p>Which token?</p>
        <ul className="options">
          {result.options.slice(0, 5).map((option) => (
            <li key={option.coinType}>
              <Link href={tokenHref(option.coinType, result.amountUsd)} onClick={() => rememberChoice(result, option.coinType, answer.text)}>
                <strong>{option.symbol}</strong> <code>{option.coinType}</code>
              </Link>
              <small>
                Liquidity ${Math.round(option.liquidityUsd).toLocaleString('en-US')}{option.createdAt && ` · created ${option.createdAt.slice(0, 10)}`}
              </small>
            </li>
          ))}
        </ul>
        <p><StampLabel stamp={result.stamp} /></p>
      </>
    );
  }

  const href = hrefFor(result);
  if (href) {
    const address = result.kind === 'wallet' ? result.address : result.kind === 'trade' ? result.digest : 'coinType' in result ? result.coinType : null;
    return (
      <p role="status">
        Opening <Link href={href}><code>{address}</code></Link>
      </p>
    );
  }
  if (result.kind === 'paste_text') return <p role="status">{PASTE_TEXT}</p>;
  if (result.kind === 'post') {
    return (
      <p role="status">
        We found no token in this post. Add its ticker or coin type.
        {result.truncated && ` The post is longer than ${AI_MAX_CHARS.toLocaleString('en-US')} characters. Only its beginning was read.`}
      </p>
    );
  }
  return <p role="status">{UNCLEAR}</p>;
}

/** Строка старта; `bar` — строка верхней панели: без примеров и кнопки. Ответ в обеих выпадает под полем. */
export function SmartInput({ bar = false }: { bar?: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const [text, setText] = useState('');
  const [answer, setAnswer] = useState<Answer | null>(null);
  const loading = answer?.status === 'loading';
  const pending = useRef<AbortController>(null);

  // Убрать ответ — значит и отменить запрос: поздний ответ не уводит с экрана и не стирает новый ввод.
  function dismiss() {
    pending.current?.abort();
    setAnswer(null);
  }

  // Ушли с экрана (размонтирование) или сменился путь под той же панелью — то же самое.
  useEffect(() => dismiss, [pathname]);

  async function submit(value: string) {
    if (loading || !value.trim()) return;
    setText(value);
    setAnswer({ status: 'loading' });
    const { signal } = (pending.current = new AbortController());
    const next = await ask(value.trim(), (url, init) => fetch(url, { ...init, signal }));
    if (signal.aborted) return;
    setAnswer(next.status === 'done' ? { ...next, text: value.trim() } : next);
    if (next.status === 'done') remember(next.result, value.trim());
    const href = next.status === 'done' ? hrefFor(next.result) : null;
    if (!href) return;
    router.push(href);
    // Панель переживает переход между экранами одного вида: прошлый ответ убираем.
    if (bar) {
      setText('');
      setAnswer(null);
    }
  }

  const field = {
    'aria-label': 'Token, wallet, transaction digest or post',
    placeholder: '$LOFI 500, a wallet, a transaction digest or a post',
    autoComplete: 'off',
    spellCheck: false,
    value: text,
    onChange: (event: { target: { value: string } }) => setText(event.target.value),
  };
  const send = (event: FormEvent) => {
    event.preventDefault();
    void submit(text);
  };
  // Поле старта — textarea: пост вставляют с переносами строк. Enter всё равно отправляет.
  const enter = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    send(event);
  };

  const form = (
    <form className={bar ? 'find' : 'find big'} role="search" onSubmit={send} onKeyDown={(event) => { if (event.key === 'Escape') dismiss(); }}>
      {bar ? <input type="text" {...field} /> : <textarea rows={1} {...field} onKeyDown={enter} />}
      {!bar && <button type="submit" className="fill" disabled={loading}>Check</button>}
      {answer && (
        <div className="hint" onClick={(event) => { if ((event.target as Element).closest('a')) setAnswer(null); }}>
          <ResolveAnswer answer={answer} />
        </div>
      )}
    </form>
  );
  if (bar) return form;

  return (
    <>
      {form}
      <p className="tries">
        <span>Try:</span>
        {EXAMPLES.map((example) => (
          <button type="button" key={example} disabled={loading} onClick={() => void submit(example)}>{example}</button>
        ))}
      </p>
    </>
  );
}
