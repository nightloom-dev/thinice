// Блок «Claims in the post» (SPEC §8.2, AC-6). Без data и error — загрузка.
import type { Explanation, Stamp } from '../../src/contracts';
import { Badge, Card, Notice, Skeleton } from '../ui';

// Слово статуса — из ТЗ, цвет и иконка — от бейджа.
const KIND = { supported: 'ok', contradicted: 'danger', 'not checkable': 'unknown' } as const;

export function Claims({ data, stamp, error }: { data?: Explanation['claims']; stamp?: Stamp; error?: string }) {
  return (
    <Card title="Claims in the post" stamp={data && stamp}>
      {error ? (
        <Notice kind="error" reason={error} />
      ) : !data ? (
        <Skeleton label="claims" />
      ) : data.length === 0 ? (
        <p>No claims found in the post.</p>
      ) : (
        <ul className="list">
          {data.map(({ quote, status }, i) => (
            <li className="notice" key={i}>
              <q>{quote}</q>
              <Badge kind={KIND[status]} word={status} />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
