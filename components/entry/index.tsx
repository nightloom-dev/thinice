// Блок «Entry timing»: SPEC §5.6. report и error пустые — идёт загрузка.
import type { LiquidityReport } from '../../src/contracts';
import { Badge, Card, Notice, Skeleton } from '../ui';

const signed = (pct: number) => `${pct > 0 ? '+' : ''}${pct.toFixed(1)}%`;

export function Entry({ report, error }: { report?: LiquidityReport; error?: string }) {
  return (
    <Card title="Entry timing" stamp={report?.stamp}>
      {error !== undefined ? (
        <Notice kind="error" reason={error} />
      ) : !report ? (
        <Skeleton label="entry timing" />
      ) : report.entry.check.status === 'unknown' ? (
        <Notice kind="unknown" reason={report.entry.check.detail} />
      ) : (
        <Timing entry={report.entry} />
      )}
    </Card>
  );
}

function Timing({ entry: { check, range24hPct, range7dPct, change4hPct } }: { entry: LiquidityReport['entry'] }) {
  return (
    <>
      <div className="notice">
        <Badge kind={check.status} />
        <p>{check.detail}</p>
      </div>
      {/* Цена без движения: диапазона нет, полосу не рисуем. */}
      {range24hPct !== null && (
        <div>
          <svg className="range-bar" viewBox="0 0 100 12" preserveAspectRatio="none" role="img" aria-label={`Price at ${range24hPct.toFixed(0)}% of the 24h range`}>
            <rect className="range-track" x="0" y="3" width="100" height="6" />
            <rect className="range-mark" x={range24hPct * 0.98} y="0" width="2" height="12" />
          </svg>
          <div className="range-ends" aria-hidden="true">
            <span>24h low</span>
            <span>24h high</span>
          </div>
        </div>
      )}
      <p>4h change: {change4hPct === null ? 'not available' : signed(change4hPct)}</p>
      <p>7d range: {range7dPct === null ? 'not available' : `price at ${range7dPct.toFixed(0)}%`}</p>
    </>
  );
}
