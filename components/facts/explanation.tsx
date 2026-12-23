import type { ExplainResponse } from '../../src/contracts';
import { Button } from '../ink/forms.tsx';
import { Pen } from '../ink/marks.tsx';
import { UNKNOWN } from '../smart-input';
import { BADGES, usdSmall } from '../ui';
import { BLANK, type FactProps } from './parts.tsx';

const LABEL: Record<ExplainResponse['by'], string> = { ai: 'written by AI', template: 'written by rules' };
/** The model's text has no digits: the code inserted every amount. */
const noCents = (text: string) => text.replace(/\$[\d,]+\.\d{2}\b/g, (sum) => usdSmall(Number(sum.replace(/[$,]/g, ''))));

export function Explanation({ state: { explain, amountUsd }, m: { verdict }, onExplain }: FactProps & { onExplain: () => void }) {
  const stale = !!explain && explain.amountUsd !== amountUsd;
  const data = stale ? undefined : explain?.data;
  const error = stale ? undefined : explain?.error;
  return (
    <section className="detail explained" tabIndex={-1} aria-label="Explanation" aria-busy={!stale && !data && !error}>
      <h2 className="print-row">Explanation <Pen size="small">{data ? LABEL[data.by] : BLANK}</Pen></h2>
      {stale && <Button onClick={onExplain}>Explain this amount</Button>}
      {!stale && !data && <p role="status">{error ? `No explanation. ${error.message}` : 'Writing…'}</p>}
      {error && !UNKNOWN.includes(error.code) && (
        <div className="btns">
          <Button size="sm" onClick={(event) => {
            event.currentTarget.closest<HTMLElement>('.explained')!.focus({ preventScroll: true });
            onExplain();
          }}>Try again</Button>
        </div>
      )}
      {/* The screen also uses exact quotes, so the two verdicts may differ. */}
      {data && verdict && verdict.level !== data.level && (
        <p role="note">
          The text says “{BADGES[data.level].word}”, the screen says “{BADGES[verdict.level].word}”: they were calculated separately.
        </p>
      )}
      {data && noCents(data.text).split('\n').map((line, i) => <p key={i}>{line}</p>)}
    </section>
  );
}
