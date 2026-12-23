'use client';
// Страница «Для агентов» (docs/design/DESIGN.md): настоящий запрос POST /api/v1/check и живой ответ по кнопке.
import { useState, useSyncExternalStore, type FormEvent } from 'react';
import type { CheckResult } from '../../src/contracts';
import { load, type Remote } from '../load';

const LOFI = '0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503::LOFI::LOFI';

export const checkBody = (coinType: string, amount: string) => ({ coinType: coinType.trim(), amountUsd: Number(amount) });

export const askCheck = (body: ReturnType<typeof checkBody>, request: typeof fetch = fetch) =>
  load<CheckResult>('/api/v1/check', body, request);

const json = (value: unknown) => JSON.stringify(value, null, 2);

/** Правая колонка: запрос, который уйдёт, и ответ на него. Без answer — кнопку ещё не нажимали. */
export function Exchange({ origin, body, loading, answer }: {
  origin: string; body: ReturnType<typeof checkBody>; loading?: boolean; answer?: Remote<CheckResult>;
}) {
  return (
    <div className="code">
      <h2>Request</h2>
      <pre>
        <i>{`POST ${origin}/api/v1/check\ncontent-type: application/json`}</i>
        {`\n\n${json(body)}`}
      </pre>
      <h2>Response</h2>
      {loading ? (
        <p role="status">Checking… this can take up to a minute.</p>
      ) : !answer ? (
        <p>Press “Check token” to see a live response.</p>
      ) : (
        <>
          {answer.error && <p role="alert">Error: {answer.error.message}</p>}
          <pre>{json(answer.error ? { error: answer.error } : answer.data)}</pre>
        </>
      )}
    </div>
  );
}

const subscribe = () => () => {};

export function Agents() {
  // Адрес сайта известен только в браузере.
  const origin = useSyncExternalStore(subscribe, () => window.location.origin, () => '');
  const [coinType, setCoinType] = useState(LOFI);
  const [amount, setAmount] = useState('500');
  const [loading, setLoading] = useState(false);
  const [answer, setAnswer] = useState<Remote<CheckResult>>();
  const body = checkBody(coinType, amount);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (loading) return;
    setLoading(true);
    setAnswer(await askCheck(body));
    setLoading(false);
  }

  // Ответ относится к прежним полям: после правки убираем.
  const edit = (set: (value: string) => void) => (value: string) => {
    set(value);
    setAnswer(undefined);
  };

  return (
    <main className="bots">
      <div>
        <h1>A safety check for bots and agents</h1>
        <p>Ask how much of a position can be sold back now, before your bot buys. Read-only, no key.</p>
        <form className="form" onSubmit={submit}>
          <label>
            Token (coin type)
            <input value={coinType} readOnly={loading} spellCheck={false} autoComplete="off" required
              onChange={(e) => edit(setCoinType)(e.target.value)} />
          </label>
          <label>
            Amount, USD
            <input type="number" value={amount} readOnly={loading} min="0" step="any" required
              onChange={(e) => edit(setAmount)(e.target.value)} />
          </label>
          <button type="submit" className="fill" aria-disabled={loading}>Check token</button>
        </form>
        <h2>How to connect</h2>
        <ol className="how">
          <li>HTTP: send <code>POST {origin}/api/v1/check</code> with <code>coinType</code> and <code>amountUsd</code> as JSON.</li>
          <li>MCP: add the server <code>{origin}/api/mcp</code> and call the tool <code>check_token</code> with the same two fields.</li>
        </ol>
      </div>
      <Exchange origin={origin} body={body} loading={loading} answer={answer} />
    </main>
  );
}
