'use client';
// Блоки кода страницы «Для агентов»: код печатью, пометки у полей ответа пером. Кнопка копирует код без пометок.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CRACKING_LOSS_PCT } from '../../lib/thresholds';
import type { Check, CheckId, CheckResult } from '../../src/contracts';
import { Button } from '../ink/forms';
import { Over, Pen } from '../ink/marks';
import { cx, STROKE } from '../ink/pen';
import type { Remote } from '../load';
import { usdCents, utc } from '../ui';
import recorded from './example.json';

/**
 * Настоящий ответ маршрута как есть, числа руками не правим. Перезаписать:
 * curl -X POST <сайт>/api/v1/check -H 'content-type: application/json' -d '{"coinType":"…","amountUsd":2000}' > example.json
 */
export const example = recorded as CheckResult;

// Пять пробелов: в пропорциональном шрифте они узкие.
const indent = 5;
export const json = (value: unknown) => JSON.stringify(value, null, indent);

export function Copy({ text, what }: { text: string; what: string }) {
  const [said, setSaid] = useState('');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setSaid('Copied');
    } catch {
      setSaid('Could not copy. Select the text instead.');
    }
  };
  return (
    <p>
      <span role="status">{said}</span>{' '}
      <Button variant="text" aria-label={`Copy ${what}`} onClick={copy}>Copy</Button>
    </p>
  );
}

/** `ring` — кусок строки, который обведён. */
interface Line { text: string; note?: string; ring?: string }

export function Code({ title, lines, children }: { title: string; lines: Line[]; children?: ReactNode }) {
  const text = lines.map((line) => line.text).join('\n');
  return (
    <>
      <div className="code-head">
        <h2 className="print-row">{title}</h2>
        <Copy key={text} text={text} what={title.toLowerCase()} />
      </div>
      {children}
      {/* Блок прокручивается вбок сам, поэтому до него доходит и клавиатура. */}
      <pre className="json" tabIndex={0} role="region" aria-label={title}>
        {lines.map((line, i) => {
          const [before, after] = line.ring ? line.text.split(line.ring) : [line.text];
          return (
            <div key={i}>
              <code>
                {before || ' '}
                {line.ring && <><span className="ringed"><b>{line.ring}</b><Over d={STROKE.ring} ring /></span>{after}</>}
              </code>
              {line.note && <Pen size="small">{line.note}</Pen>}
            </div>
          );
        })}
      </pre>
    </>
  );
}

const SAY = { solid: 'go', cracking: 'be careful', broken: 'stop' };
const DANGER: Partial<Record<CheckId, string>> = {
  mint: 'can mint more', freeze: 'can freeze your tokens', upgrade: 'the contract can change', sellable: 'you can’t sell',
};
const statusNote = ({ id, status }: Check) =>
  status === 'danger' ? DANGER[id] ?? 'a reason to stop' : { ok: undefined, warn: 'be careful', unknown: 'not checked, not safe' }[status];

/** Слова из detail проверки clusters, когда поиск не уложился в срок (app/api/full.ts). Любой другой unknown — уже итог поиска. */
export const STILL_CHECKING = 'still checking';

/** Почему очереди нет. Повторять запрос советуем, только пока поиск идёт: иначе бот спрашивал бы по кругу. */
function noQueue(checks: Check[]) {
  const clusters = checks.find((check) => check.id === 'clusters');
  if (clusters?.status !== 'unknown') return 'nobody found ahead of you';
  return clusters.detail.includes(STILL_CHECKING) ? 'still looking, ask again' : 'not checked, see clusters below';
}

/** Ответ построчно. Поле ищем по отступу: перевод строки внутри значения JSON экранирует, чужой текст поле не подделает. */
export function noted(answer: CheckResult): Line[] {
  const { exit, iceHoldsUsd, queue, checks } = answer;
  const notes: Record<string, string | undefined> = {
    'exit.expectedUsd': `out of ${usdCents(answer.amountUsd)}`,
    'exit.breakevenPct': exit.breakevenPct > 0 ? 'to get it all back' : undefined,
    // Порог не знает о чужих продажах: без условия он спорил бы с «no amount is safe» на экране монеты.
    iceHoldsUsd: iceHoldsUsd > 0 ? `if you sell first, losing ${CRACKING_LOSS_PCT}% or less` : 'no size holds',
    queue: queue ? undefined : noQueue(checks),
    'queue.source': queue?.source === 'cluster' ? 'linked wallets' : 'largest among analysed wallets',
    'queue.leftUsd': queue?.leftUsd === null ? 'not counted, not zero' : 'if they sell first',
    pricesAt: 'when prices were read',
  };
  let section = '';
  let check = 0;
  return json(answer).split('\n').map((text) => {
    const [, pad = '', key = ''] = /^( *)"(\w+)":/.exec(text) ?? [];
    const depth = pad.length / indent;
    if (depth === 1) section = key;
    if (depth === 1 && key === 'verdict') return { text, note: SAY[answer.verdict], ring: `"${answer.verdict}"` };
    if (depth === 3 && key === 'status') return { text, note: statusNote(checks[check++]!) };
    return { text, note: depth === 1 ? notes[key] : depth === 2 ? notes[`${section}.${key}`] : undefined };
  });
}

/** Ответ на запрос. Без answer — кнопку ещё не нажимали: стоит сохранённый пример. Пока ждём, прежний ответ или пример остаётся на месте. */
export function Answer({ loading, answer }: { loading?: boolean; answer?: Remote<CheckResult> }) {
  const status = useRef<HTMLParagraphElement>(null);
  // Запрос ушёл — подводим экран к этой строке: в одной колонке она далеко под кнопкой. Сколько должно быть видно, решает
  // scroll-margin в screens.css; строка уже видна — экран стоит. Фокус остаётся на кнопке.
  useEffect(() => {
    if (loading) status.current?.scrollIntoView({ block: 'nearest' });
  }, [loading]);
  const error = loading ? undefined : answer?.error;
  const shown = answer?.data ?? example;
  const about = `answer for ${usdCents(shown.amountUsd)} of ${shown.symbol}, ${utc(shown.generatedAt)}.`;
  return (
    <div className={cx('reply', loading && 'is-busy')}>
      <Code title="Answer" lines={error ? json({ error }).split('\n').map((text) => ({ text })) : noted(shown)}>
        {error ? <p role="alert">Error: {error.message}</p> : (
          <p role="status" ref={status}>
            {loading ? `Checking… this can take up to a minute. Until then, the ${answer?.data ? 'last answer' : 'example'} stays below.`
              : answer ? `Live ${about}`
              : `Example: a real ${about} Press “Check token” to see a live response.`}
          </p>
        )}
      </Code>
    </div>
  );
}
