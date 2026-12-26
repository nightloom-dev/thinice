'use client';
// Большое поле старта (SPEC §4) и всё, что нужно полю верхней панели: спрашивает /api/resolve и ведёт на экран или объясняет, что ввести.
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { AI_MAX_CHARS } from '../../lib/thresholds';
import type { ApiError, ErrorCode, ResolveResult } from '../../src/contracts';
import { Button } from '../ink/forms';
import { load } from '../load';
import { POST_CUT, savePost } from '../post-memo';
import { DOT, StampLabel, tokenHref, typeParts } from '../ui';
import { usePush } from '../use-push';

export type Answer =
  | { status: 'loading' }
  | { status: 'failed'; error: ApiError['error'] }
  | { status: 'done'; result: ResolveResult; text?: string };

export const LABEL = 'Token, wallet, trade or X post';
export const POST_EXAMPLE = '$LOFI going to 10x this week, no one can mint more. Aping $500';
// Кошелёк и сделка — настоящие, из docs/state/MILESTONES.md (M4 и M7).
export const EXAMPLES = [
  ['A token and an amount', '$LOFI 500'],
  ['An X post', POST_EXAMPLE],
  ['A wallet', '0x1668ad69cc4ac889ce0c317ee21d7ff7dd57a698c7d41fea966b216f6bda34c9'],
  ['A past trade', 'Gob6GBobsjoonmPJj5ATFXZ7in9xmwqRJ3R4qTRpWKey'],
] as const;
// Четыре разные истории на $2,000 (сверено 2026-12-26): связанная группа продаёт первой, создатель держит 40%,
// эмитент может остановить продажи, всё хорошо.
export const TOKENS = {
  LOFI: '0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503::LOFI::LOFI',
  US: '0xee962a61432231c2ede6946515beb02290cb516ad087bb06a731e922b2a5f57a::us::US',
  XMN: '0x97c7571f4406cdd7a95f3027075ab80d3e9c937c2a567690d31e14ab1872ccee::xmn::XMN',
  MAGMA: '0x9f854b3ad20f8161ec0886f15f4a1752bf75d22261556f14cc8d3a1c5d50e529::magma::MAGMA',
};
// Источник ответил, но проверить нечего — unknown. Остальные коды — ошибка источника.
export const UNKNOWN: ErrorCode[] = ['INVALID_INPUT', 'TOKEN_NOT_FOUND', 'NO_MARKET'];
const PASTE_TEXT = 'We cannot read X links. Paste the text of the post instead.';
const UNCLEAR = 'We could not tell what this is. Enter a ticker with an amount, a coin type, a wallet address, a transaction digest or the text of a post.';

/** На что похож текст, пока Enter не нажали: только подпись строки. Что это на самом деле, решает /api/resolve. */
export function looksLike(text: string) {
  if (/^https?:/i.test(text)) return 'Link';
  if (/^0x\w+$/i.test(text)) return 'Address';
  if (/^\w{43,44}$/.test(text)) return 'Trade';
  return text.split(/\s+/).length > 6 ? 'X post' : 'Token';
}

/** Куда уходим сразу. null — остаёмся на месте: выбор или подсказка. */
export function hrefFor(result: ResolveResult): string | null {
  if (result.kind === 'token') return tokenHref(result.coinType, result.amountUsd);
  if (result.kind === 'post' && result.coinType) return tokenHref(result.coinType, result.amountUsd);
  if (result.kind === 'wallet') return `/w/${encodeURIComponent(result.address)}`;
  if (result.kind === 'trade') return `/w/tx/${encodeURIComponent(result.digest)}`;
  return null;
}

/** Тикер, которого нет ни у одной монеты с рынком, — на страницу «ничего не нашли». Пост и вопрос остаются на месте. */
const lostHref = (result: ResolveResult, text: string) => {
  const name = result.kind === 'choose' && !result.options.length && /^\$?([\p{L}\p{N}_]+)(?:\s+\$?[\d.,]+k?)?$/iu.exec(text)?.[1];
  return name ? `/t/${encodeURIComponent(name)}` : null;
};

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

/** `onPick` — монету выбирают на месте; без него выбор ведёт на экран токена. */
export function ResolveAnswer({ answer, onRetry, onPick }: { answer: Answer; onRetry?: () => void; onPick?: (coinType: string) => void }) {
  if (answer.status === 'loading') return <p role="status">Loading answer…</p>;
  if (answer.status === 'failed') {
    const { code, message } = answer.error;
    if (UNKNOWN.includes(code)) return <p role="status"><b>Nothing to check</b> {message}</p>;
    return (
      <>
        <p role="status"><b>Not checked</b> {message}</p>
        {onRetry && <button type="button" onClick={onRetry}><b>Try again</b></button>}
      </>
    );
  }

  const { result } = answer;
  if (result.kind === 'choose') {
    if (result.options.length === 0) return <p role="status"><b>Nothing to check</b> No token with a market matches this ticker.</p>;
    return (
      <>
        <p>Which token?</p>
        <ul className="options">
          {result.options.slice(0, 5).map((option) => (
            <li key={option.coinType}>
              <Link
                href={tokenHref(option.coinType, result.amountUsd)}
                onClick={(event) => {
                  rememberChoice(result, option.coinType, answer.text);
                  // Новая вкладка остаётся за браузером.
                  if (!onPick || event.metaKey || event.ctrlKey || event.shiftKey) return;
                  event.preventDefault();
                  onPick(option.coinType);
                }}
              >
                <strong>{option.symbol}</strong> <code>{typeParts(option.coinType)}</code>
              </Link>
              <small>
                Liquidity ${Math.round(option.liquidityUsd).toLocaleString('en-US')}{option.createdAt && `${DOT}created ${option.createdAt.slice(0, 10)}`}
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
        {result.truncated && ` ${POST_CUT}`}
      </p>
    );
  }
  return <p role="status">{UNCLEAR}</p>;
}

/** Текст в поле, ответ /api/resolve на него и отмена. Поле старта и поле верхней панели (../top-bar/find.tsx) спрашивают одинаково. */
export function useQuestion() {
  const push = usePush();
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
  /** Ответ был про прежний текст. */
  function type(value: string) {
    dismiss();
    setText(value);
  }

  // Ушли с экрана (размонтирование) или сменился путь под той же панелью — то же самое.
  useEffect(() => dismiss, [pathname]);

  /** `asked` — что спросить вместо показанного текста. true — ушли на экран ответа. */
  async function submit(value: string, asked = value): Promise<boolean> {
    if (loading || !value.trim()) return false;
    setText(value);
    setAnswer({ status: 'loading' });
    const { signal } = (pending.current = new AbortController());
    const next = await ask(asked.trim(), (url, init) => fetch(url, { ...init, signal }));
    if (signal.aborted) return false;
    setAnswer(next.status === 'done' ? { ...next, text: value.trim() } : next);
    if (next.status === 'done') remember(next.result, value.trim());
    const href = next.status === 'done' ? hrefFor(next.result) ?? lostHref(next.result, value.trim()) : null;
    if (href) push(href);
    return href !== null;
  }
  return { text, answer, loading, type, dismiss, submit };
}

/** Большое поле старта: ответ выпадает под ним, примеры стоят ниже. */
export function SmartInput() {
  const { text, answer, loading, type, dismiss, submit } = useQuestion();
  const send = (event: FormEvent) => {
    event.preventDefault();
    void submit(text);
  };
  // Поле — textarea: пост вставляют с переносами строк. Enter всё равно отправляет.
  const enter = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    send(event);
  };
  return (
    <>
      <form className="find big" role="search" onSubmit={send} onKeyDown={(event) => { if (event.key === 'Escape') dismiss(); }}>
        <textarea className="ti-input print-field" aria-label={LABEL} placeholder={LABEL} rows={1} autoComplete="off" spellCheck={false}
          value={text} onChange={(event) => type(event.target.value)} onKeyDown={enter} />
        <Button type="submit" variant="primary" disabled={loading}>Check</Button>
        {answer && (
          <div className="hint" onClick={(event) => { if ((event.target as Element).closest('a')) dismiss(); }}>
            <ResolveAnswer answer={answer} onRetry={() => void submit(text)} />
          </div>
        )}
      </form>
      <div className="tries" role="group" aria-label="Examples">
        {EXAMPLES.map(([what, sample]) => <button type="button" key={what} onClick={() => void submit(sample)}><b>{what}</b><span>{sample}</span></button>)}
      </div>
    </>
  );
}
