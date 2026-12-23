// «Check against live network state» (SPEC §6.4): симуляция, рядом кривая того же пула и чекпоинт.
import type { SimulateResponse } from '../../src/contracts';
import { Button, Card, Notice, Skeleton, StampLabel, usd } from '../ui';

const cents = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });

interface Props {
  asked: boolean;                                   // симуляцию для этой суммы и очереди уже запросили
  amountUsd: number;
  seller: string;                                   // чьи монеты проданы впереди
  waiting?: boolean;                                // очередь ещё не определена: кластеры считаются
  data?: SimulateResponse & { at: string };         // at — когда пришёл ответ
  error?: string;
  onCheck: () => void;
}

export function LiveProof({ asked, amountUsd, seller, waiting = false, data, error, onCheck }: Props) {
  let result = null;
  if (error !== undefined) result = <Notice kind="error" reason={error} />;
  else if (asked && !data) result = <Skeleton label="live simulation" />;
  else if (data && !data.ok) result = <Notice kind="unknown" reason={data.reason} />;
  else if (data?.ok) {
    result = (
      <>
        <p>For {usd(amountUsd)}, with {seller} sold first:</p>
        <p>Simulation: <strong>{data.leftUsd === null ? 'unknown' : cents(data.leftUsd)}</strong></p>
        <p>Curve of the same pool: <strong>{data.curveUsd === null ? 'unknown' : cents(data.curveUsd)}</strong></p>
        <p>Checkpoint {data.checkpoint.toLocaleString('en-US')} · pool <code>{data.pool}</code></p>
        <StampLabel stamp={{ source: 'Sui GraphQL simulation', at: data.at }} />
      </>
    );
  }
  return (
    <Card title="Live simulation">
      <Button onClick={onCheck} disabled={waiting || (asked && !data && error === undefined)}>Check against live network state</Button>
      {waiting && <p className="stamp">Checking linked wallets…</p>}
      {result}
    </Card>
  );
}
