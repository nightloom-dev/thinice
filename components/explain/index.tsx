// Блок «Explanation» (SPEC §8.2, §8.3). Без data и error — загрузка.
import type { Explanation, Stamp } from '../../src/contracts';
import { Card, Notice, Skeleton } from '../ui';

const LABEL: Record<Explanation['by'], string> = { ai: 'written by AI', template: 'template' };

// stamp приходит от вызывающего: в Explanation по контракту его нет, цифры в тексте — из расчёта сервера.
export function Explain({ data, stamp, error }: { data?: Explanation; stamp?: Stamp; error?: string }) {
  return (
    <Card title="Explanation" stamp={data && stamp}>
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
        </>
      )}
    </Card>
  );
}
