// Блок «Explanation» (SPEC §8.2, §8.3). Без data и error — загрузка.
import type { ExplainResponse, Verdict } from '../../src/contracts';
import { BADGES, Card, Notice, Skeleton, utc } from '../ui';

const LABEL: Record<ExplainResponse['by'], string> = { ai: 'written by AI', template: 'template' };

// Текст пишет сервер по своей кривой (ADR-0029): время цен — его. Вердикт экрана может отличаться: экран судит и по
// точным котировкам.
export function Explain({ data, level, error }: { data?: ExplainResponse; level?: Verdict['level']; error?: string }) {
  return (
    <Card title="Explanation">
      {error ? (
        <Notice kind="error" reason={error} />
      ) : !data ? (
        <Skeleton label="explanation" />
      ) : (
        <>
          {level && level !== data.level && (
            <p role="note">
              The text says “{BADGES[data.level].word}”, the screen says “{BADGES[level].word}”: they were calculated separately.
            </p>
          )}
          {/* Шаблон разделяет предложения переводом строки. */}
          {data.text.split('\n').map((line, i) => (
            <p key={i}>{line}</p>
          ))}
          <span className="stamp">Text: {LABEL[data.by]}</span>
          {data.pricesAt && (
            <span className="stamp">
              Prices in this text · <time dateTime={data.pricesAt}>{utc(data.pricesAt)}</time>
            </span>
          )}
        </>
      )}
    </Card>
  );
}
