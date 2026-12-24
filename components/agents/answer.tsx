'use client';
import { Fragment, useEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { Check, CheckId, CheckResult } from '../../src/contracts';
import { Button } from '../ink/forms';
import { Over, Pen } from '../ink/marks';
import { cx, STROKE } from '../ink/pen';
import type { Remote } from '../load';
import { safetyOf } from '../safe';
import { BADGES, typeParts, usdCents } from '../ui';
import recorded from './example.json';

/**
 * A real response. To record it again: curl -X POST <site>/api/v1/check -H 'content-type: application/json'
 * -d '{"coinType":"…","amountUsd":2000}' > example.json
 */
export const example = recorded as CheckResult;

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

const parts = (text: string) =>
  text.split(/(?<=\w)(?=\/\w)/).map((part, i) => <Fragment key={i}>{i > 0 && <wbr />}{typeParts(part)}</Fragment>);
export const breakable = (text: string) =>
  text.split(/(\d{4}-\d\d-\d\dT[\d:.]+Z)/).map((part, i) => (i % 2 ? <time key={i}>{part}</time> : <Fragment key={i}>{parts(part)}</Fragment>));

interface Line { text: string; note?: string; ring?: string }

export function Code({ title, lines, folds, children }: { title: string; lines: Line[]; folds?: boolean; children?: ReactNode }) {
  const text = lines.map((line) => line.text).join('\n');
  const block = useRef<HTMLPreElement>(null);
  const [open, setOpen] = useState(false);
  const [short, setShort] = useState(false);
  useEffect(() => {
    const el = block.current;
    if (!folds || !el) return;
    // The folded height is the block's min-height, so this also holds when it is open. One
    // pixel for the rounding of scrollHeight.
    const measure = () => setShort(el.scrollHeight <= parseFloat(getComputedStyle(el).minHeight) + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [folds, text]);
  const toggle = ({ currentTarget }: MouseEvent<HTMLButtonElement>) => {
    flushSync(() => setOpen(!open));
    // Otherwise the focused button would end up far above.
    if (open) currentTarget.scrollIntoView({ block: 'nearest' });
  };
  return (
    <>
      <div className="code-head">
        <h2 className="print-row">{title}</h2>
        <Copy key={text} text={text} what={title.toLowerCase()} />
      </div>
      {children}
      {/* The block scrolls sideways, so the keyboard has to reach it. */}
      <pre ref={block} className={cx('json', open && 'is-open')} tabIndex={0} role="region" aria-label={title}>
        {lines.map((line, i) => {
          const [before, after] = line.ring ? line.text.split(line.ring) : [line.text];
          return (
            <div key={i} style={{ '--pad': line.text.search(/\S|$/) } as CSSProperties}>
              <code>
                {before ? breakable(before) : ' '}
                {line.ring && <><span className="ringed"><b>{line.ring}</b><Over d={STROKE.ring} ring /></span>{after}</>}
              </code>
              {line.note && <Pen size="small">{line.note}</Pen>}
            </div>
          );
        })}
      </pre>
      {folds && (
        <div className="more">
          {!short && <Button variant="text" aria-expanded={open} onClick={toggle}>{open ? 'Show less' : `Show all ${lines.length} lines`}</Button>}
        </div>
      )}
    </>
  );
}

const SAY = { solid: 'go', cracking: 'be careful', broken: 'stop' };
const DANGER: Partial<Record<CheckId, string>> = {
  mint: 'can mint more', freeze: 'can freeze your tokens', upgrade: 'the contract can change', sellable: 'you can’t sell',
};
const statusNote = ({ id, status }: Check) =>
  status === 'danger' ? DANGER[id] ?? 'a reason to stop' : { ok: undefined, warn: 'be careful', unknown: 'not checked, not safe' }[status];

/** The words come from app/api/full.ts when the cluster search ran out of time. Any other unknown is final. */
export const STILL_CHECKING = 'still checking';

/** Only while the search is running: otherwise a bot would ask in a loop. */
function noQueue(checks: Check[]) {
  const clusters = checks.find((check) => check.id === 'clusters');
  if (clusters?.status !== 'unknown') return 'nobody found ahead of you';
  return clusters.detail.includes(STILL_CHECKING) ? 'still looking, ask again' : 'not checked, see clusters below';
}

/** A field is found by its indent: JSON escapes line breaks, so foreign text can't imitate one. */
export function noted(answer: CheckResult): Line[] {
  const { exit, iceHoldsUsd, queue, checks } = answer;
  const notes: Record<string, string | undefined> = {
    'exit.expectedUsd': `out of ${usdCents(answer.amountUsd)}`,
    'exit.breakevenPct': exit.breakevenPct > 0 ? 'to get it all back if you sell first' : undefined,
    // The limit doesn't include other people's sales, so the condition is needed.
    iceHoldsUsd: iceHoldsUsd > 0 ? 'holds if you sell first'
      // Zero also happens when a check is unfinished.
      : safetyOf(checks) === 'unknown' ? 'not checked, no safe size' : 'no amount is safe here',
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

export function Answer({ loading, answer }: { loading?: boolean; answer?: Remote<CheckResult> }) {
  const status = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (loading) status.current?.scrollIntoView({ block: 'nearest' });
  }, [loading]);
  const error = loading ? undefined : answer?.error;
  const shown = answer?.data ?? example;
  const about = <>answer for {usdCents(shown.amountUsd)} of {shown.symbol}.</>;
  return (
    <div className={cx('reply', loading && 'is-busy')}>
      <Code title="Answer" folds lines={error ? json({ error }).split('\n').map((text) => ({ text })) : noted(shown)}>
        {error ? <p role="alert">Error: {error.message}</p> : (
          <p role="status" ref={status}>
            {loading ? `Checking… this can take up to a minute. Until then, the ${answer?.data ? 'last answer' : 'example'} stays below.`
              : answer ? <>Live {about}</>
              : <>Example: a real {about} Press “Check token” to see a live response.</>}
          </p>
        )}
      </Code>
      <div className="fine">
        On screen <code>solid</code> is “{BADGES.solid.word}”, <code>cracking</code> is “{BADGES.cracking.word}”, <code>broken</code> is “{BADGES.broken.word}”.
      </div>
    </div>
  );
}
