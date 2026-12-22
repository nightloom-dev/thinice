// Блок «права и продаваемость» (SPEC §5.1, §5.2). Тексты проверок приходят из маршрута, здесь только разметка.
import type { TokenResponse } from '../../src/contracts';
import { Badge, Card, Notice, Skeleton } from '../ui';

/** Без `data` и `error` — загрузка. `error` — причина, по которой маршрут не ответил. */
export function TokenRights({ data, error }: { data?: Pick<TokenResponse, 'rights' | 'sellable'>; error?: string }) {
  return (
    <Card title="Token rights" stamp={data?.rights.stamp}>
      {error ? (
        <Notice kind="error" reason={error} />
      ) : !data ? (
        <Skeleton label="token rights" />
      ) : (
        <>
          <ul className="list">
            {[...data.rights.checks, data.sellable].map((check) => (
              <li className="notice" key={check.id}>
                <div className="card-head">
                  <strong>{check.title}</strong> <Badge kind={check.status} />
                </div>
                <p>{check.detail}</p>
                <span className="stamp">Source: {check.source}</span>
              </li>
            ))}
          </ul>
          {data.rights.notes.map((note) => (
            <p key={note}>{note}</p>
          ))}
        </>
      )}
    </Card>
  );
}
