// Блок «Explanation» (SPEC §8.2, §8.3). Без data и error — загрузка.
import type { Explanation } from '../../src/contracts';
import { Card, Notice, Skeleton, utc } from '../ui';

const LABEL: Record<Explanation['by'], string> = { ai: 'written by AI', template: 'template' };

// В Explanation по контракту stamp нет (ADR-0021): `checkedAt` — время ответа /api/token того же экрана.
export function Explain({ data, checkedAt, error }: { data?: Explanation; checkedAt?: string; error?: string }) {
  return (
    <Card title="Explanation">
      {error ? (
        <Notice kind="error" reason={error} />
      ) : !data ? (
        <Skeleton label="explanation" />
      ) : (
        <>
          {/* Шаблон разделяет предложения переводом строки. */}
          {data.text.split('\n').map((line, i) => (
            <p key={i}>{line}</p>
          ))}
          <span className="stamp">Text: {LABEL[data.by]}</span>
          {checkedAt && (
            <span className="stamp">
              Numbers come from the checks on this screen · <time dateTime={checkedAt}>{utc(checkedAt)}</time>
            </span>
          )}
        </>
      )}
    </Card>
  );
}
