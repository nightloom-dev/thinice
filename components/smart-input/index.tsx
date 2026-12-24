'use client';
// Поиск в панели и большое поле старта (SPEC §4): спрашивает /api/resolve и ведёт на экран или объясняет, что ввести.
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { AI_MAX_CHARS, DEFAULT_AMOUNT_USD } from '../../lib/thresholds';
import type { ApiError, ErrorCode, ResolveResult } from '../../src/contracts';
import { Button, Field } from '../ink/forms';
import { load } from '../load';
import { POST_CUT, savePost } from '../post-memo';
import { DOT, StampLabel, tokenHref, typeParts } from '../ui';
import { usePush } from '../use-push';

export type Answer =
  | { status: 'loading' }
  | { status: 'failed'; error: ApiError['error'] }
  | { status: 'done'; result: ResolveResult; text?: string };

const LABEL = 'Token, wallet, trade or X post';
export const POST_EXAMPLE = '$LOFI going to 10x this week, no one can mint more. Aping $500';
// Кошелёк и сделка — настоящие, из docs/state/MILESTONES.md (M4 и M7).
const EXAMPLES = [
  ['A token and an amount', '$LOFI 500'],
  ['An X post', POST_EXAMPLE],
  ['A wallet', '0x1668ad69cc4ac889ce0c317ee21d7ff7dd57a698c7d41fea966b216f6bda34c9'],
  ['A past trade', '2BhoZW2HLKnxBEovPj6hG6LGnisuDF8fkFcBG6ZjQ45d'],
] as const;
export const TOKENS = {
  LOFI: '0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503::LOFI::LOFI',
  SUDENG: '0x8993129d72e733985f7f1a00396cbd055bad6f817fee36576ce483c8bbb8b87b::sudeng::SUDENG',
  WAL: '0x356a26eb9e012a68958082340d4c4116e7f55615cf27affcff209cf0ae544f59::wal::WAL',
  DEEP: '0xdeeb7a4662eec9f2f3def03fb937a663dddaa2e215b8078a284d026b7946c270::deep::DEEP',
};
// Источник ответил, но проверить нечего — unknown. Остальные коды — ошибка источника.
export const UNKNOWN: ErrorCode[] = ['INVALID_INPUT', 'TOKEN_NOT_FOUND', 'NO_MARKET'];
const PASTE_TEXT = 'We cannot read X links. Paste the text of the post instead.';
const UNCLEAR = 'We could not tell what this is. Enter a ticker with an amount, a coin type, a wallet address, a transaction digest or the text of a post.';

/** На что похож текст, пока Enter не нажали: только подпись строки. Что это на самом деле, решает /api/resolve. */
function looksLike(text: string) {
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

/** Примеры: в панели — под пустым полем, на старте — под большим. */
const Examples = ({ onPick }: { onPick: (text: string) => void }) => EXAMPLES.map(([what, text]) => (
  <button type="button" key={what} onClick={() => onPick(text)}><b>{what}</b><span>{text}</span></button>
));

/** Поле старта; `bar` — поле верхней панели: примеры и распознанная строка — в списке под ним. Ответ выпадает под полем в обоих. */
export function SmartInput({ bar = false }: { bar?: boolean }) {
  const push = usePush();
  const pathname = usePathname();
  const [text, setText] = useState('');
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [open, setOpen] = useState(false);
  const loading = answer?.status === 'loading';
  const pending = useRef<AbortController>(null);
  const field = useRef<HTMLInputElement>(null);

  // Убрать ответ — значит и отменить запрос: поздний ответ не уводит с экрана и не стирает новый ввод.
  function dismiss() {
    pending.current?.abort();
    setAnswer(null);
    setOpen(false);
  }

  // Ушли с экрана (размонтирование) или сменился путь под той же панелью — то же самое.
  useEffect(() => dismiss, [pathname]);

  async function submit(value: string) {
    if (loading || !value.trim()) return;
    setText(value);
    setAnswer({ status: 'loading' });
    setOpen(true);
    const { signal } = (pending.current = new AbortController());
    const next = await ask(value.trim(), (url, init) => fetch(url, { ...init, signal }));
    if (signal.aborted) return;
    setAnswer(next.status === 'done' ? { ...next, text: value.trim() } : next);
    if (next.status === 'done') remember(next.result, value.trim());
    const href = next.status === 'done' ? hrefFor(next.result) ?? lostHref(next.result, value.trim()) : null;
    if (!href) return;
    push(href);
    // Панель переживает переход между экранами одного вида: прошлый ответ убираем, клавиатуру телефона тоже.
    if (bar) {
      setText('');
      dismiss();
      field.current?.blur();
    }
  }

  const input = {
    placeholder: LABEL,
    autoComplete: 'off',
    spellCheck: false,
    value: text,
    onChange: (event: { target: { value: string } }) => {
      dismiss();   // ответ был про прежний текст
      setText(event.target.value);
      setOpen(true);
    },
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
  const typed = text.trim();

  const form = (
    <form
      className={bar ? 'find' : 'find big'}
      role="search"
      onSubmit={send}
      onKeyDown={(event) => { if (event.key === 'Escape') dismiss(); }}
      onBlur={(event) => { if (bar && !loading && !event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    >
      {bar
        ? <Field label={LABEL} hideLabel size="sm" ref={field} onFocus={() => setOpen(true)} {...input} />
        : <textarea className="ti-input print-field" aria-label={LABEL} rows={1} {...input} onKeyDown={enter} />}
      {!bar && <Button type="submit" variant="primary" disabled={loading}>Check</Button>}
      {(bar ? open : answer) && (
        <div
          className="hint"
          // Нажатие в списке панели не уводит фокус из поля: иначе Safari закроет список раньше, чем сработает кнопка.
          onMouseDown={(event) => { if (bar) event.preventDefault(); }}
          onClick={(event) => { if ((event.target as Element).closest('a')) dismiss(); }}
        >
          {answer ? <ResolveAnswer answer={answer} onRetry={() => void submit(text)} />
            : typed ? <button type="submit"><b>{looksLike(typed)}</b><span>{typed}</span></button>
            : (
              <>
                <Examples onPick={(example) => void submit(example)} />
                <div className="toks">
                  <b>Sample tokens</b>
                  {Object.entries(TOKENS).map(([symbol, coinType]) => (
                    <Link key={symbol} href={tokenHref(coinType, DEFAULT_AMOUNT_USD)} prefetch={false}>{symbol}</Link>
                  ))}
                </div>
              </>
            )}
        </div>
      )}
    </form>
  );
  if (bar) return form;

  return (
    <>
      {form}
      <div className="tries" role="group" aria-label="Examples"><Examples onPick={(example) => void submit(example)} /></div>
    </>
  );
}
