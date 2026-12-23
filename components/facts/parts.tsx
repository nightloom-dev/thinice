import { isValidStructTag, isValidSuiAddress } from '@mysten/sui/utils';
import { type ReactNode, useState } from 'react';
import type { Check } from '../../src/contracts';
import type { FactRow } from '../ink/lists.tsx';
import { NOT_CHECKED } from '../ink/lists.tsx';
import { Over, Tick } from '../ink/marks.tsx';
import { cx, shortAddress, STROKE } from '../ink/pen.ts';
import type { Remote } from '../load';
import type { model, ScreenState, Tone } from '../token-screen/model';
import { BADGES } from '../ui';

export { NOT_CHECKED };
export const BLANK = '\u00a0';

export interface FactProps { state: ScreenState; m: ReturnType<typeof model> }

/** After a retry the previous answer stays, hidden, and keeps the space. */
export function useHeld<T extends object>({ data, error }: Remote<T>) {
  const [last, setLast] = useState(data);
  if ((data || error) && last !== data) setLast(data);
  const kept = data ?? last;
  return { data: kept, held: kept !== data && 'is-empty' };
}

export type Answer = Pick<FactRow, 'truth' | 'state' | 'none'>;
/** holds: only when everything in the row was checked and is fine. */
export const GESTURE = { bad: 'through', warn: 'cracks', unknown: 'cracks', ok: 'holds' } as const satisfies Record<Tone, FactRow['state']>;

export const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);
export const short = (n: number, digits = 3) =>
  `$${n.toLocaleString('en-US', { notation: 'compact', maximumSignificantDigits: digits })}`;

export function Explorer({ kind, id, children }: { kind: 'account' | 'object' | 'coin'; id: string; children: ReactNode }) {
  if (!(kind === 'coin' ? isValidStructTag(id) : isValidSuiAddress(id))) return children;
  return (
    <a className={children === shortAddress(id) ? 'ti-nowrap' : undefined}
      href={`https://suiscan.xyz/mainnet/${kind}/${encodeURIComponent(id)}`} target="_blank" rel="noreferrer">{children}</a>
  );
}

export const sentence = (words: string) => words.replace(/\.?$/, '.');

/**
 * No `status`: loading or, with `error`, failed. `none`: what to call `unknown`. `held`:
 * old checks, only their names are visible.
 */
export function Checks({ checks, error, held }: {
  checks: (Pick<Check, 'title'> & Partial<Check> & { none?: string })[]; error?: string; held?: boolean;
}) {
  const word = (status?: Check['status'], none = NOT_CHECKED) => {
    if (status === 'ok') return <>{BADGES.ok.word}<Tick /></>;
    if (status === 'warn' || status === 'danger') return <span className="ringed">{BADGES[status].word}<Over d={STROKE.ring} ring /></span>;
    return status || error !== undefined ? none : BLANK;
  };
  return (
    <ul className="rights">
      {checks.map(({ title, status, detail = error, none }) => (
        <li key={title}>
          <b>{title}</b>
          <span className={cx('ans', held && 'is-empty')}>{word(status, none)}</span>
          <div className={held ? 'is-empty' : undefined}>
            <p>{detail === undefined ? BLANK : sentence(detail)}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}
