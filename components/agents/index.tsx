'use client';
// Страница «Для агентов» (docs/design/DESIGN.md): настоящий запрос POST /api/v1/check, сохранённый ответ и живой по кнопке.
import { useState, useSyncExternalStore, type FormEvent } from 'react';
import { GRID_MAX_USD, GRID_MIN_USD, RATE_CHECKS_PER_MIN } from '../../lib/thresholds';
import type { CheckResult, ErrorCode } from '../../src/contracts';
import { Button, Field } from '../ink/forms';
import { load, type Remote } from '../load';
import { usd } from '../ui';
import { Answer, Code, example, json, STILL_CHECKING } from './answer';

export const checkBody = (coinType: string, amount: string) => ({ coinType: coinType.trim(), amountUsd: Number(amount) });

export const askCheck = (body: ReturnType<typeof checkBody>, request: typeof fetch = fetch) =>
  load<CheckResult>('/api/v1/check', body, request);

/** Коды контракта с HTTP-статусом из lib/http.ts: сам файл серверный, экрану его брать нельзя (INV-20). */
export const ERRORS: Record<ErrorCode, readonly [status: number, meaning: string]> = {
  INVALID_INPUT: [400, `Not a coin type, or an amount outside ${usd(GRID_MIN_USD)}–${usd(GRID_MAX_USD)}.`],
  TOKEN_NOT_FOUND: [404, 'No such coin on Sui.'],
  NO_MARKET: [422, 'No exit price for this amount.'],
  RATE_LIMITED: [429, `More than ${RATE_CHECKS_PER_MIN} checks a minute from one IP address, HTTP and MCP together. Wait a minute.`],
  UPSTREAM_UNAVAILABLE: [503, 'Sui or a price source did not answer. Nothing was checked: ask again.'],
};

const subscribe = () => () => {};

export function Agents() {
  // Адрес сайта известен только в браузере.
  const origin = useSyncExternalStore(subscribe, () => window.location.origin, () => '');
  const [coinType, setCoinType] = useState(example.coinType);
  const [amount, setAmount] = useState(String(example.amountUsd));
  const [loading, setLoading] = useState(false);
  const [answer, setAnswer] = useState<Remote<CheckResult>>();
  const body = checkBody(coinType, amount);
  const request = `POST ${origin}/api/v1/check\ncontent-type: application/json\n\n${json(body)}`;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (loading) return;
    setLoading(true);
    setAnswer(undefined);
    setAnswer(await askCheck(body));
    setLoading(false);
  }

  // Ответ относится к прежним полям: после правки убираем, на его место возвращается подписанный пример.
  const edit = (set: (value: string) => void) => (value: string) => {
    set(value);
    setAnswer(undefined);
  };

  return (
    <main className="agents">
      <h1 className="print-title">A safety check for bots and agents</h1>
      <p className="print-lead">
        Before it sends money, a bot asks THINICE and gets the same math a person sees: go, be careful or stop. Read-only, no key.
      </p>
      <div className="two">
        <div>
          <form className="try-it" onSubmit={submit}>
            <Field label="Token (coin type)" size="sm" value={coinType} readOnly={loading} spellCheck={false} autoComplete="off" required
              onChange={(e) => edit(setCoinType)(e.target.value)} />
            <Field label="Amount, USD" size="sm" type="number" value={amount} readOnly={loading} min={GRID_MIN_USD} max={GRID_MAX_USD} step="any" required
              onChange={(e) => edit(setAmount)(e.target.value)} />
            <Button type="submit" variant="primary" aria-disabled={loading}>Check token</Button>
          </form>
          <Code title="Request" lines={request.split('\n').map((text) => ({ text }))} />
        </div>
        <Answer loading={loading} answer={answer} />
        <div>
          <h2 className="print-row">How to connect</h2>
          <ol className="print-text">
            <li>HTTP: send <code>POST {origin}/api/v1/check</code> with <code>coinType</code> and <code>amountUsd</code> as JSON.</li>
            <li>MCP: add the server <code>{origin}/api/mcp</code> and call the tool <code>check_token</code> with the same two fields.</li>
            <li>On <code>solid</code>, send. On <code>cracking</code>, read <code>checks</code> and <code>queue</code> first. On <code>broken</code>, don’t send.</li>
            <li>
              A check with <code>unknown</code> was not done: never read it as safe. The reason is in its <code>detail</code>. Ask again
              a little later only if the <code>detail</code> of <code>clusters</code> says “{STILL_CHECKING}”.
            </li>
          </ol>
          <h2 className="print-row">Errors and limits</h2>
          <table className="codes print-base">
            <thead><tr><th scope="col">Code</th><th scope="col">HTTP</th><th scope="col">What it means</th></tr></thead>
            <tbody>
              {Object.entries(ERRORS).map(([code, [status, meaning]]) => (
                <tr key={code}><th scope="row"><code>{code}</code></th><td>{status}</td><td>{meaning}</td></tr>
              ))}
            </tbody>
          </table>
          <p className="fine">The body is <code>error</code> with <code>code</code> and <code>message</code>. MCP returns the same codes with <code>isError</code>.</p>
        </div>
      </div>
    </main>
  );
}
