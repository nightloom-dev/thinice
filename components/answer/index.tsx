// Ответ и причины (DESIGN.md «Ответ и причины»). Только показывает: считает components/token-screen/model.
import { useRef, type ReactNode } from 'react';
import type { Verdict } from '../../src/contracts';
import { RISK_TONE } from '../evidence';
import { REASON_NAMES } from '../figures';
import type { model, Outcome, Risk } from '../token-screen/model';
import { BADGES, IceIcon, NO_QUEUE_QUOTE, NO_SELL_ROUTE, Notice, Skeleton, StampLabel, usd } from '../ui';

const NAMES: Record<Outcome, string> = {
  you: 'If price returns to where it was before you bought and you sell first',
  linked: 'If price returns to where it was before you bought and linked wallets sell first',
};
const LEVEL_CLASS = { solid: 'solid', cracking: 'crack', broken: 'broken' } as const;

interface Props {
  verdict?: Verdict;                                       // нет — загрузка
  dead: boolean;                                           // продать нельзя или рынка нет
  answer: ReturnType<typeof model>['answer'];
  amountUsd: number;
  checking: boolean;                                       // кластеры ещё могут прийти
  quoted: boolean;                                         // есть точный ответ на эту сумму
  error?: string;                                          // цен нет: причина
  noMarket: boolean;
  onOutcome: (outcome: Outcome) => void;
  children?: ReactNode;                                    // главная кнопка
}

export function Answer({ verdict, dead, answer, amountUsd, checking, quoted, error, noMarket, onOutcome, children }: Props) {
  const how = useRef<HTMLDialogElement>(null);
  const { shown, sumUsd, worst, stamp, queueGap } = answer;
  const lossPct = sumUsd === null ? 0 : Math.max(0, (1 - sumUsd / amountUsd) * 100);
  const level = verdict && (dead ? 'broken' : verdict.level);

  let sum: ReactNode;
  if (error !== undefined) sum = <Notice kind={noMarket ? 'unknown' : 'error'} reason={error} />;
  else if (!verdict) sum = null;
  else if (sumUsd === null) {
    sum = shown === 'linked' && queueGap ? null
      : <Notice kind="unknown" reason={quoted ? NO_SELL_ROUTE : 'This amount is outside the measured range. It needs an exact quote.'} />;
  } else {
    sum = (
      <p className="big">
        <b>{usd(sumUsd)}</b>
        <span className="beside">
          <span>comes back <strong>−{lossPct > 0 && lossPct < 1 ? '<1' : Math.round(lossPct)}%</strong></span>
          {worst && (worst.outcome === shown
            ? <small className="worst">this is the worst case</small>
            : <button type="button" className="worst" onClick={() => onOutcome(worst.outcome)}>worst case <b>{usd(worst.usd)}</b></button>)}
        </span>
      </p>
    );
  }

  return (
    <div className="answer">
      <div className={`verdict ${level ? LEVEL_CLASS[level] : ''}${dead ? ' dead' : ''}`} role="status" aria-label="Verdict">
        {level ? (
          <p className="state"><IceIcon tone={level} />{dead ? 'No way out' : BADGES[level].word}</p>
        ) : error === undefined && <Skeleton label="verdict" />}
        {sum}
        {queueGap && (
          <Notice kind="unknown" reason={queueGap === 'refused' ? NO_QUEUE_QUOTE
            : 'What you keep if linked wallets sell first is outside the measured range. It needs an exact quote.'} />
        )}
        {/* Время — у любого числа: и у суммы, и у потери в причине. */}
        {verdict && error === undefined && (sumUsd !== null || verdict.reason.lossUsd !== null) && (
          <p className="fine">{sumUsd !== null && <>{NAMES[shown]} · </>}{stamp && <StampLabel stamp={stamp} />}</p>
        )}
        {verdict && <p className="why"><strong>{REASON_NAMES[verdict.reason.checkId]}:</strong> {verdict.reason.text}</p>}
        {verdict?.preliminary && (
          <p className="stamp">Preliminary verdict: {checking ? 'still checking linked wallets.' : 'linked wallets were not checked.'}</p>
        )}
      </div>
      <div className="do">
        {children}
        <button type="button" className="quiet" onClick={() => how.current?.showModal()}>How it’s calculated</button>
      </div>
      <dialog ref={how} aria-label="How it’s calculated">
        <h2>How it’s calculated</h2>
        <p>We ask a swap router what buying and selling would give at twelve sizes, and read the sums between them off that curve.</p>
        <p><b>You sell first:</b> you buy, the price returns to where it was, you sell everything you bought.</p>
        <p><b>Linked wallets dump first:</b> the largest linked group sells all it holds, then you sell.</p>
        <p>The level compares the loss with fixed limits and with the checks of token rights and linked wallets. Anything we could not check is never Safe.</p>
        <p>After the slider stops, the router quotes your exact amount, and that replaces the curve numbers.</p>
        {stamp && <p><StampLabel stamp={stamp} /></p>}
        <form method="dialog"><button className="ghost">Close</button></form>
      </dialog>
    </div>
  );
}

// «Why it looks safe» — только при solid: пока вердикта нет или он мягче, список не успокаивает.
export function Risks({ risks, dead, level, onOpen }: {
  risks: Risk[]; dead: boolean; level?: Verdict['level']; onOpen?: (row: Risk['row']) => void;
}) {
  if (!risks.length) return <div className="risks"><Skeleton label="reasons" /></div>;
  const title = dead ? 'Why it’s a trap'
    : risks.some((r) => r.tone === 'bad') ? 'Why it’s risky'
      : level !== 'solid' || risks.some((r) => r.tone !== 'ok') ? 'What to watch' : 'Why it looks safe';
  return (
    <div className="risks">
      <h2>{title}</h2>
      <ul aria-label={title}>
        {risks.map((r) => (
          <li key={r.title} className={r.tone}>
            <a href={`#row-${r.row}`} onClick={() => onOpen?.(r.row)}>
              <IceIcon tone={RISK_TONE[r.tone]} />
              <span><b>{r.title}</b> {r.detail}</span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
