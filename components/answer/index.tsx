// Ответ и причины (DESIGN.md «Ответ и причины»). Только показывает: считает components/token-screen/model.
import { useRef, type ReactNode } from 'react';
import type { Verdict } from '../../src/contracts';
import { RISK_TONE } from '../evidence';
import { REASON_NAMES } from '../figures';
import type { model, OutcomeId, Risk } from '../token-screen/model';
import { BADGES, IceIcon, lossText, NO_QUEUE_QUOTE, Notice, outcomeText, Skeleton, StampLabel, usd } from '../ui';

export const LEVEL_CLASS = { solid: 'solid', cracking: 'crack', broken: 'broken' } as const;

interface Props {
  verdict?: Verdict;                                       // нет — загрузка
  dead: boolean;                                           // продать нельзя или рынка нет
  answer: ReturnType<typeof model>['answer'];
  amountUsd: number;
  checking: boolean;                                       // кластеры ещё могут прийти
  error?: string;                                          // цен нет: причина
  noMarket: boolean;
  holding?: boolean;                                       // монеты уже на руках: покупки нет
  onOutcome: (outcome: OutcomeId) => void;
  children?: ReactNode;                                    // главная кнопка
}

export function Answer({ verdict, dead, answer, amountUsd, checking, error, noMarket, holding = false, onOutcome, children }: Props) {
  const how = useRef<HTMLDialogElement>(null);
  const { shown, sumUsd, reason, estimate, worst, stamp, queueGap, analysedOnly } = answer;
  const level = verdict && (dead ? 'broken' : verdict.level);

  let sum: ReactNode;
  if (error !== undefined) sum = <Notice kind={noMarket ? 'unknown' : 'error'} reason={error} />;
  else if (!verdict) sum = null;
  else if (sumUsd === null) {
    sum = shown === 'linked' && queueGap ? null : <Notice kind="unknown" reason={reason!} />;
  } else {
    sum = (
      <p className="big">
        <b>{usd(sumUsd)}</b>
        <span className="beside">
          <span>comes back <strong>−{lossText(sumUsd, amountUsd)}%</strong></span>
          {/* Равные на экране суммы — это тоже худший случай: кнопка обещала бы разницу, которой не видно. */}
          {worst && (usd(worst.usd) === usd(sumUsd)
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
          <p className="fine">{sumUsd !== null && shown && <>{estimate && 'estimate · '}{outcomeText(shown, analysedOnly, holding)} · </>}{stamp && <StampLabel stamp={stamp} />}</p>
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
        <p><b>You sell first:</b> {holding ? 'you sell everything you hold now. The loss is against these coins at the middle between the buy and the sell price.'
          : 'you buy, the price returns to where it was, you sell everything you bought.'}</p>
        <p><b>Linked wallets dump first:</b> the largest linked group sells all it holds, then you sell.</p>
        <p><b>Largest holder dumps first:</b> the same for the largest holder {analysedOnly && 'among analysed wallets '}outside the groups.</p>
        <p><b>All of them dump first:</b> every group found and that holder sell, then you. It is an estimate from the curve.</p>
        <p>The level compares the loss with fixed limits and with the checks of token rights and linked wallets. Anything we could not check is never Safe.</p>
        {!holding && <p>After the slider stops, the router quotes your exact amount, and that replaces the curve numbers.</p>}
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
