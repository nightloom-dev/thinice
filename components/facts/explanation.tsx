// Абзац Explanation под фактами (SPEC §8.2, §8.3). Текст пишет сервер по своей кривой (ADR-0029): время цен — его.
import type { ExplainResponse } from '../../src/contracts';
import { Button } from '../ink/forms.tsx';
import { Pen } from '../ink/marks.tsx';
import { UNKNOWN } from '../smart-input';
import { BADGES, DOT, usdSmall, utc } from '../ui';
import { BLANK, type FactProps } from './parts.tsx';

const LABEL: Record<ExplainResponse['by'], string> = { ai: 'written by AI', template: 'written by rules' };
/** Суммы в ответе сервера — с центами, на экране они без центов. Цифр от модели в тексте нет (INV-15): все суммы вставил код. */
const noCents = (text: string) => text.replace(/\$[\d,]+\.\d{2}\b/g, (sum) => usdSmall(Number(sum.replace(/[$,]/g, ''))));

export function Explanation({ state: { explain, amountUsd }, m: { verdict }, onExplain }: FactProps & { onExplain: () => void }) {
  // Объяснение другой суммы не показываем: в тексте её цифры.
  const stale = !!explain && explain.amountUsd !== amountUsd;
  const data = stale ? undefined : explain?.data;
  const error = stale ? undefined : explain?.error;
  return (
    <section className="detail explained" tabIndex={-1} aria-label="Explanation" aria-busy={!stale && !data && !error}>
      <h2 className="print-row">Explanation <Pen size="small">{data ? LABEL[data.by] : BLANK}</Pen></h2>
      {stale && <Button onClick={onExplain}>Explain this amount</Button>}
      {!stale && !data && <p role="status">{error ? `No explanation. ${error.message}` : 'Writing…'}</p>}
      {/* Высота абзаца занята заранее: кнопка появляется и исчезает, а страница стоит. */}
      {error && !UNKNOWN.includes(error.code) && (
        <div className="btns">
          <Button size="sm" onClick={(event) => {
            // Кнопка исчезнет на время загрузки: фокус переходит на сам абзац.
            event.currentTarget.closest<HTMLElement>('.explained')!.focus({ preventScroll: true });
            onExplain();
          }}>Try again</Button>
        </div>
      )}
      {/* Экран судит и по точным котировкам, поэтому вердикты могут разойтись. */}
      {data && verdict && verdict.level !== data.level && (
        <p role="note">
          The text says “{BADGES[data.level].word}”, the screen says “{BADGES[verdict.level].word}”: they were calculated separately.
        </p>
      )}
      {/* Шаблон разделяет предложения переводом строки. */}
      {data && noCents(data.text).split('\n').map((line, i) => <p key={i}>{line}</p>)}
      {data?.pricesAt && <p className="fine">Prices in this text{DOT}<time dateTime={data.pricesAt}>{utc(data.pricesAt)}</time></p>}
    </section>
  );
}
