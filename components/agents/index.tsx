'use client';
// Страница «Для агентов» (docs/design/DESIGN.md): настоящий запрос POST /api/v1/check, сохранённый ответ и живой по кнопке.
import { useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { GRID_MAX_USD, GRID_MIN_USD, RATE_CHECKS_PER_MIN } from '../../lib/thresholds';
import type { CheckResult, ErrorCode } from '../../src/contracts';
import { Button, Field, Triangle } from '../ink/forms';
import { Sum } from '../ink/text';
import { load, type Remote } from '../load';
import { TOKENS } from '../smart-input';
import { tokenHref, usd } from '../ui';
import { Answer, breakable, Code, example, json, STILL_CHECKING } from './answer';

export const checkBody = (coinType: string, amountUsd: number) => ({ coinType: coinType.trim(), amountUsd });

/** Имя монеты для фразы — из её типа: `0x2::sui::SUI` — SUI. Не похоже на тип монеты — undefined. */
export const coinName = (coinType: string) => /^\w+::\w+::(\w+)/.exec(coinType.trim())?.[1];

/** Тот же запрос командой для терминала. Монету вводит человек: кавычка в ней не должна закрыть строку shell. */
export const curlCheck = (origin: string, body: ReturnType<typeof checkBody>) =>
  `curl -X POST ${origin}/api/v1/check \\\n-H 'content-type: application/json' \\\n-d '${json(body).replaceAll("'", "'\\''")}'`;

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
  const [amount, setAmount] = useState(example.amountUsd);
  const [open, setOpen] = useState(false);
  const coin = useRef<HTMLButtonElement>(null);
  const [loading, setLoading] = useState(false);
  const [answer, setAnswer] = useState<Remote<CheckResult>>();
  const body = checkBody(coinType, amount);
  const name = coinName(coinType);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (loading) return;
    if (!coinType) return setOpen(true);   // поле закрыто, и браузер про пустое не скажет
    setLoading(true);
    setAnswer(await askCheck(body));
    setLoading(false);
  }

  // Ответ относится к прежней фразе: после правки убираем, на его место возвращается подписанный пример.
  const edit = <T,>(set: (value: T) => void) => (value: T) => {
    set(value);
    setAnswer(undefined);
  };
  const close = () => {
    setOpen(false);
    coin.current?.focus();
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
            <p className="print-field ask-line">
              Check{' '}
              <button type="button" className="pick" ref={coin} aria-expanded={open} aria-controls={open ? 'agents-coin' : undefined}
                aria-label={`Token, ${name ?? 'not chosen'}. Change`} onClick={() => setOpen(!open)}>{name ?? 'token'}<Triangle /></button>
              {' '}for <Sum label="Amount, USD" value={amount} onChange={edit(setAmount)} readOnly={loading} />
            </p>
            {open && (
              <div id="agents-coin" onKeyDown={(event) => { if (event.key === 'Escape') close(); }}>
                <Field label="Token (coin type)" size="sm" value={coinType} readOnly={loading} spellCheck={false} autoComplete="off" required
                  autoFocus onFocus={(event) => event.target.select()} onChange={(event) => edit(setCoinType)(event.target.value)} />
                <div className="toks">
                  <b>Sample tokens</b>
                  {Object.entries(TOKENS).map(([symbol, type]) => (
                    <Button key={symbol} variant="text" aria-disabled={loading}
                      onClick={() => { if (!loading) { edit(setCoinType)(type); close(); } }}>{symbol}</Button>
                  ))}
                </div>
              </div>
            )}
            <Button type="submit" variant="primary" aria-disabled={loading}>Check token</Button>
          </form>
          <Code title="Request" lines={curlCheck(origin, body).split('\n').map((text) => ({ text }))} />
          <h2 className="print-row">How to connect</h2>
          <ol className="print-text">
            <li>HTTP: send <code>{breakable(`POST ${origin}/api/v1/check`)}</code> with <code>coinType</code> and <code>amountUsd</code> as JSON.</li>
            <li>MCP: add the server <code>{breakable(`${origin}/api/mcp`)}</code> and call the tool <code>check_token</code> with the same two fields.</li>
            <li>On <code>solid</code>, send. On <code>cracking</code>, read <code>checks</code> and <code>queue</code> first. On <code>broken</code>, don’t send.</li>
            <li>
              A check with <code>unknown</code> was not done: never read it as safe. The reason is in its <code>detail</code>. Ask again
              a little later only if the <code>detail</code> of <code>clusters</code> says “{STILL_CHECKING}”.
            </li>
          </ol>
          {name && <Button href={tokenHref(body.coinType, amount)} prefetch={false}>Open this check</Button>}
        </div>
        <Answer loading={loading} answer={answer} />
      </div>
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
    </main>
  );
}
