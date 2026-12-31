'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { startTransition, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { AI_MAX_CHARS } from '../../lib/thresholds';
import type { ApiError, ErrorCode, ResolveResult } from '../../src/contracts';
import { warm } from '../early/here';
import { Button } from '../ink/forms';
import { cx } from '../ink/pen';
import { Line } from '../ink/wait';
import { load } from '../load';
import { POST_CUT, savePost } from '../post-memo';
import { DOT, tokenHref, typeParts, walletHref } from '../ui';
import { usePush } from '../use-push';

export type Answer =
  | { status: 'failed'; error: ApiError['error'] }
  | { status: 'done'; result: ResolveResult; text?: string };
interface Asking { status: 'loading' }

export const LABEL = 'Token, wallet, trade or X post';
export const POST_EXAMPLE = '$HIPPO going to 10x this week, no one can mint more. Aping $500';
export const EXAMPLES = [
  ['A token and an amount', '$HIPPO 500'],
  ['An X post', POST_EXAMPLE],
  ['A wallet', '0x1668ad69cc4ac889ce0c317ee21d7ff7dd57a698c7d41fea966b216f6bda34c9'],
  ['A past trade', 'Gob6GBobsjoonmPJj5ATFXZ7in9xmwqRJ3R4qTRpWKey'],
] as const;
// Four different stories at $2,000, checked 2026-12-30.
export const TOKENS = {
  UNI: '0xaf9e228fd0292e2a27b4859bc57a2f3a9faedb9341b6307c84fef163e44790cc::uni::UNI',
  US: '0xee962a61432231c2ede6946515beb02290cb516ad087bb06a731e922b2a5f57a::us::US',
  XMN: '0x97c7571f4406cdd7a95f3027075ab80d3e9c937c2a567690d31e14ab1872ccee::xmn::XMN',
  MAGMA: '0x9f854b3ad20f8161ec0886f15f4a1752bf75d22261556f14cc8d3a1c5d50e529::magma::MAGMA',
};
// The source answered, but there is nothing to check. Other codes are source failures.
export const UNKNOWN: ErrorCode[] = ['INVALID_INPUT', 'TOKEN_NOT_FOUND', 'NO_MARKET'];
const PASTE_TEXT = 'We cannot read X links. Paste the text of the post instead.';
const UNCLEAR = 'We could not tell what this is. Enter a ticker with an amount, a coin type, a wallet address, a transaction digest or the text of a post.';

/** Only for the caption: /api/resolve decides. */
export function looksLike(text: string) {
  if (/^https?:/i.test(text)) return 'Link';
  if (/^0x\w+$/i.test(text)) return 'Address';
  if (/^\w{43,44}$/.test(text)) return 'Trade';
  return text.split(/\s+/).length > 6 ? 'X post' : 'Token';
}

/** null: stay on the page. */
export function hrefFor(result: ResolveResult): string | null {
  if (result.kind === 'token') return tokenHref(result.coinType, result.amountUsd);
  if (result.kind === 'post' && result.coinType) return tokenHref(result.coinType, result.amountUsd);
  if (result.kind === 'wallet') return walletHref(result.address);
  if (result.kind === 'trade') return `/w/tx/${encodeURIComponent(result.digest)}`;
  return null;
}

const lostHref = (result: ResolveResult, text: string) => {
  const name = result.kind === 'choose' && !result.options.length && /^\$?([\p{L}\p{N}_]+)(?:\s+\$?[\d.,]+k?)?$/iu.exec(text)?.[1];
  return name ? `/t/${encodeURIComponent(name)}` : null;
};

export async function ask(text: string, request: typeof fetch = fetch): Promise<Answer> {
  const { data, error } = await load<ResolveResult>('/api/resolve', { text }, request);
  return error ? { status: 'failed', error } : { status: 'done', result: data! };
}

export function remember(result: ResolveResult, text?: string) {
  if (result.kind === 'token') savePost(result.coinType, undefined, result.amountUsd);
  if (result.kind === 'post' && result.coinType) savePost(result.coinType, { ...result, text: text?.slice(0, AI_MAX_CHARS) }, result.amountUsd);
}

export const rememberChoice = (result: Extract<ResolveResult, { kind: 'choose' }>, coinType: string, text?: string) =>
  savePost(coinType, result.claims && { claims: result.claims, truncated: result.truncated, text: text?.slice(0, AI_MAX_CHARS) }, result.amountUsd);

/** While the answer is on its way, the pen underlines the question. A field can't hold a drawing: the same text lies over it. */
export function Asked({ text, answer, className }: { text: string; answer: Asking | Answer | null; className?: string }) {
  const loading = answer?.status === 'loading';
  const ref = useRef<HTMLSpanElement>(null);
  // A long question is shown from its start: the line begins there.
  useLayoutEffect(() => { if (loading) ref.current!.previousElementSibling?.scrollTo(0, 0); }, [loading]);
  return answer && (
    <span ref={ref} className={cx('ti-asked', className)} aria-hidden="true"><span><span>{text}</span><Line usual={[1]} got={Number(!loading)} /></span></span>
  );
}

/** Only for what stays on the page: hrefFor() is empty. */
export function ResolveAnswer({ answer, onRetry, onPick }: { answer: Answer; onRetry?: () => void; onPick?: (coinType: string) => void }) {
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
      </>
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

export function useQuestion() {
  const push = usePush();
  const pathname = usePathname();
  const [text, setText] = useState('');
  const [answer, setAnswer] = useState<Asking | Answer | null>(null);
  const loading = answer?.status === 'loading';
  const pending = useRef<AbortController>(null);

  // Also cancels the request: a late answer must not navigate or erase new input.
  function dismiss() {
    pending.current?.abort();
    setAnswer(null);
  }
  function type(value: string) {
    dismiss();
    setText(value);
  }

  // unmounted, or the path changed under the same bar
  useEffect(() => dismiss, [pathname]);

  async function submit(value: string, asked = value, leave = () => type('')) {
    if (loading || !value.trim()) return;
    setText(value);
    setAnswer({ status: 'loading' });
    const { signal } = (pending.current = new AbortController());
    const next = await ask(asked.trim(), (url, init) => fetch(url, { ...init, signal }));
    if (signal.aborted) return;
    if (next.status === 'done') remember(next.result, value.trim());
    const href = next.status === 'done' ? hrefFor(next.result) ?? lostHref(next.result, value.trim()) : null;
    if (!href) return setAnswer(next.status === 'done' ? { ...next, text: value.trim() } : next);
    // One transition: the question stays in the field, underlined, until the page has opened.
    startTransition(() => {
      push(href);
      leave();
    });
  }
  return { text, answer, loading, type, dismiss, submit };
}

export function SmartInput() {
  const { text, answer, loading, type, dismiss, submit } = useQuestion();
  useEffect(warm, []);
  const send = (event: FormEvent) => {
    event.preventDefault();
    void submit(text);
  };
  const enter = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    send(event);
  };
  return (
    <>
      <form className="find big" role="search" onSubmit={send} onKeyDown={(event) => { if (event.key === 'Escape') dismiss(); }}>
        <textarea className="ti-input print-field" aria-label={LABEL} placeholder={LABEL} rows={1} autoComplete="off" spellCheck={false}
          value={text} onChange={(event) => type(event.target.value)} onKeyDown={enter} />
        <Asked className="print-field" text={text} answer={answer} />
        <Button type="submit" variant="primary" aria-disabled={loading}>Check</Button>
        <p role="status" className="ti-sr">{loading && 'Loading answer…'}</p>
        {answer && answer.status !== 'loading' && (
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
