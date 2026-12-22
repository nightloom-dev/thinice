'use client';
// Умная строка главной (SPEC §4): спрашивает /api/resolve и ведёт на экран или объясняет, что ввести.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { ApiError, ErrorCode, ResolveResult } from '../../src/contracts';
import { Button, Card, Notice, Skeleton } from '../ui';

export type Answer =
  | { status: 'loading' }
  | { status: 'failed'; error: ApiError['error'] }
  | { status: 'done'; result: ResolveResult; at: string };

const EXAMPLES = ['$LOFI 500', 'lofi 2k', '$LOFI going to 10x this week, no one can mint more. Aping $500'];
// Источник ответил, но проверить нечего — unknown. Остальные коды — ошибка источника.
export const UNKNOWN: ErrorCode[] = ['INVALID_INPUT', 'TOKEN_NOT_FOUND', 'NO_MARKET'];
const PASTE_TEXT = 'We cannot read X links. Paste the text of the post instead.';
const UNCLEAR = 'We could not tell what this is. Enter a ticker with an amount, a coin type, a wallet address or the text of a post.';

const tokenHref = (coinType: string, amountUsd: number) => `/t/${encodeURIComponent(coinType)}?amount=${amountUsd}`;

/** Куда уходим сразу. null — остаёмся на главной: выбор или подсказка. */
export function hrefFor(result: ResolveResult): string | null {
  if (result.kind === 'token') return tokenHref(result.coinType, result.amountUsd);
  if (result.kind === 'post' && result.coinType) return tokenHref(result.coinType, result.amountUsd);
  if (result.kind === 'wallet') return `/w/${encodeURIComponent(result.address)}`;
  return null;
}

export async function ask(text: string, request: typeof fetch = fetch): Promise<Answer> {
  try {
    const response = await request('/api/resolve', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    const body: unknown = await response.json();
    if (!response.ok) return { status: 'failed', error: (body as ApiError).error };
    return { status: 'done', result: body as ResolveResult, at: new Date().toISOString() };
  } catch {
    return { status: 'failed', error: { code: 'UPSTREAM_UNAVAILABLE', message: 'The server did not answer. Try again.' } };
  }
}

export function ResolveAnswer({ answer }: { answer: Answer }) {
  if (answer.status === 'loading') return <Skeleton label="answer" />;
  if (answer.status === 'failed') {
    const { code, message } = answer.error;
    return <Notice kind={UNKNOWN.includes(code) ? 'unknown' : 'error'} reason={message} />;
  }

  const { result, at } = answer;
  if (result.kind === 'choose') {
    if (result.options.length === 0) return <Notice kind="unknown" reason="No token with a market matches this ticker." />;
    return (
      // ponytail: в ResolveResult нет stamp — источник по A-22, время получения ответа; точнее — поле в контракте api.
      <Card title="Which token?" stamp={{ source: 'GeckoTerminal', at }}>
        <ul className="options">
          {result.options.slice(0, 5).map((option) => (
            <li key={option.coinType}>
              <Link href={tokenHref(option.coinType, result.amountUsd)}>
                <strong>{option.symbol}</strong> <code>{option.coinType}</code>
              </Link>
              <span className="stamp">
                Liquidity ${Math.round(option.liquidityUsd).toLocaleString('en-US')}{option.createdAt && ` · created ${option.createdAt.slice(0, 10)}`}
              </span>
            </li>
          ))}
        </ul>
      </Card>
    );
  }

  const href = hrefFor(result);
  if (href) {
    const address = result.kind === 'wallet' ? result.address : 'coinType' in result ? result.coinType : null;
    return (
      <p role="status">
        Opening <Link href={href}><code>{address}</code></Link>
      </p>
    );
  }
  if (result.kind === 'paste_text') return <p role="status">{PASTE_TEXT}</p>;
  if (result.kind === 'post') return <p role="status">We found no token in this post. Add its ticker or coin type.</p>;
  return <p role="status">{UNCLEAR}</p>;
}

export function SmartInput() {
  const router = useRouter();
  const [text, setText] = useState('');
  const [answer, setAnswer] = useState<Answer | null>(null);
  const loading = answer?.status === 'loading';

  async function submit(value: string) {
    if (loading || !value.trim()) return;
    setText(value);
    setAnswer({ status: 'loading' });
    const next = await ask(value.trim());
    setAnswer(next);
    const href = next.status === 'done' ? hrefFor(next.result) : null;
    if (href) router.push(href);
  }

  return (
    <>
      <form className="smart-input" onSubmit={(event) => { event.preventDefault(); void submit(text); }}>
        <input
          className="input"
          type="text"
          aria-label="Token, wallet or post"
          placeholder="$LOFI 500, a wallet address or a post"
          autoComplete="off"
          spellCheck={false}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <Button type="submit" primary disabled={loading}>Check</Button>
      </form>
      <div className="examples">
        <span className="stamp">Try:</span>
        {EXAMPLES.map((example) => (
          <Button key={example} disabled={loading} onClick={() => void submit(example)}>{example}</Button>
        ))}
      </div>
      {answer && <ResolveAnswer answer={answer} />}
    </>
  );
}
