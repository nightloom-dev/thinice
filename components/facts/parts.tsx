// Общие части раскрытой строки: ссылка в обозреватель, проверки списком, подпись источника.
import { isValidStructTag, isValidSuiAddress } from '@mysten/sui/utils';
import { type ReactNode, useState } from 'react';
import type { Check, Stamp } from '../../src/contracts';
import type { FactRow } from '../ink/lists.tsx';
import { NOT_CHECKED } from '../ink/lists.tsx';
import { Over, Tick } from '../ink/marks.tsx';
import { cx, shortAddress, STROKE } from '../ink/pen.ts';
import type { Remote } from '../load';
import type { model, ScreenState, Tone } from '../token-screen/model';
import { BADGES, StampLabel } from '../ui';

export { NOT_CHECKED };
/** Место под ответ: у пустой строки высоты нет. */
export const BLANK = '\u00a0';

export interface FactProps { state: ScreenState; m: ReturnType<typeof model> }

/**
 * Ответ для раскрытой строки. Спросили заново — прежний невидимо (`held` — класс) держит место до нового:
 * страница не прыгает. Источник отказал — прежнего больше нет.
 */
export function useHeld<T extends object>({ data, error }: Remote<T>) {
  const [last, setLast] = useState(data);
  if ((data || error) && last !== data) setLast(data);
  const kept = data ?? last;
  return { data: kept, held: kept !== data && 'is-empty' };
}

/** Ответ пером. Пусто — главное в строке не проверено; `none` — почему. */
export type Answer = Pick<FactRow, 'truth' | 'state' | 'none'>;
/** Чем зачеркнуть чужие слова. Галочка — только когда в строке проверено всё и всё хорошо. */
export const GESTURE = { bad: 'through', warn: 'cracks', unknown: 'cracks', ok: 'holds' } as const satisfies Record<Tone, FactRow['state']>;

export const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);
/** Коротко, как в трекере: «$120K». */
export const short = (n: number, digits = 3) =>
  `$${n.toLocaleString('en-US', { notation: 'compact', maximumSignificantDigits: digits })}`;

/** Адрес, объект или монета в обозревателе. Ссылка — только на настоящий адрес, иначе остаётся текст. Короткий адрес не переносится. */
export function Explorer({ kind, id, children }: { kind: 'account' | 'object' | 'coin'; id: string; children: ReactNode }) {
  if (!(kind === 'coin' ? isValidStructTag(id) : isValidSuiAddress(id))) return children;
  return (
    <a className={children === shortAddress(id) ? 'ti-nowrap' : undefined}
      href={`https://suiscan.xyz/mainnet/${kind}/${encodeURIComponent(id)}`} target="_blank" rel="noreferrer">{children}</a>
  );
}

export const Source = ({ stamp }: { stamp?: Stamp }) => <p className="fine">{stamp ? <StampLabel stamp={stamp} /> : BLANK}</p>;

/** Предложение на экране кончается точкой; в текстах `lib/` её может не быть. */
export const sentence = (words: string) => words.replace(/\.?$/, '.');

/**
 * Проверки списком. Без `status` — место под проверку: ждём — пусто, источник отказал (`error`) — «Not checked» и причина.
 * `none` — чем назвать `unknown`, если дело не в проверке. `held` — проверки прежние, ждём новых: видны только названия.
 * Источник у всех один — под списком его один раз называет `Source`, разные — он в каждой строке. `apart` — разные всегда:
 * место в строках занято и до ответа.
 */
export function Checks({ checks, error, held, apart }: {
  checks: (Pick<Check, 'title'> & Partial<Check> & { none?: string })[]; error?: string; held?: boolean; apart?: boolean;
}) {
  const own = apart || new Set(checks.map(({ source }) => source)).size > 1;
  const word = (status?: Check['status'], none = NOT_CHECKED) => {
    if (status === 'ok') return <>{BADGES.ok.word}<Tick /></>;
    if (status === 'warn' || status === 'danger') return <span className="ringed">{BADGES[status].word}<Over d={STROKE.ring} ring /></span>;
    return status || error !== undefined ? none : BLANK;
  };
  return (
    <ul className="rights">
      {checks.map(({ title, status, detail = error, source, none }) => (
        <li key={title}>
          <b>{title}</b>
          <span className={cx('ans', held && 'is-empty')}>{word(status, none)}</span>
          <div className={held ? 'is-empty' : undefined}>
            <p>{detail === undefined ? BLANK : sentence(detail)}</p>
            {own && <small>{source ? `Source: ${source}` : BLANK}</small>}
          </div>
        </li>
      ))}
    </ul>
  );
}
