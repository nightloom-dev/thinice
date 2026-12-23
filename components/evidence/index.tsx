// Строка доказательств (DESIGN.md «Доказательства»): вопрос, короткий ответ, по кнопке — подробности.
import type { ReactNode } from 'react';
import type { Risk } from '../token-screen/model';
import { BADGES, IceIcon } from '../ui';

export type RowId = Risk['row'] | 'proof' | 'explain';

/** Значок причины или строки; слово для него — BADGES[...].word. */
export const RISK_TONE = { bad: 'broken', warn: 'cracking', unknown: 'unknown', ok: 'solid' } as const;

interface Props {
  id: RowId;
  question: string;
  answer: string;
  tone?: Risk['tone'];                   // нет — строка ничего не оценивает, значка нет
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}

// Закрытое тело остаётся в разметке (подробности не теряют состояние), `hidden` прячет его и от скринридера.
export function Row({ id, question, answer, tone, open, onToggle, children }: Props) {
  return (
    <section className="row" id={`row-${id}`}>
      <button type="button" className="ask" aria-expanded={open} aria-controls={`p-${id}`} onClick={onToggle}>
        {tone ? <IceIcon tone={RISK_TONE[tone]} /> : <span />}
        <span className="q">{question}</span>
        <span className="a">
          {answer}
          {tone && <span className="sr"> {BADGES[RISK_TONE[tone]].word}</span>}
        </span>
        <svg className="chev" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="m3 6 5 5 5-5" />
        </svg>
      </button>
      <div className="body" id={`p-${id}`} hidden={!open}>{children}</div>
    </section>
  );
}
