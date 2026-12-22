// Блок «Pools»: SPEC §5.5. report и error пустые — идёт загрузка.
import type { LiquidityReport } from '../../src/contracts';
import { Badge, Card, Notice, Skeleton } from '../ui';

const USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

export function Pools({ report, error }: { report?: LiquidityReport; error?: string }) {
  return (
    <Card title="Pools" stamp={report?.stamp}>
      {error !== undefined ? (
        <Notice kind="error" reason={error} />
      ) : !report ? (
        <Skeleton label="pools" />
      ) : report.pools.length === 0 ? (
        <Notice kind="unknown" reason={report.feeCheck.detail} />
      ) : (
        <>
          <div className="notice">
            <Badge kind={report.feeCheck.status} />
            <p>{report.feeCheck.detail}</p>
          </div>
          {/* tabIndex: на узком экране таблицу прокручивают и с клавиатуры */}
          <div className="table-scroll" role="region" aria-label="Pool list" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  <th scope="col">DEX</th>
                  <th scope="col">Pair</th>
                  <th scope="col">Fee</th>
                  <th scope="col">TVL</th>
                  <th scope="col">24h volume</th>
                </tr>
              </thead>
              <tbody>
                {report.pools.map((pool) => (
                  <tr key={pool.address}>
                    <th scope="row">{pool.address === report.mainPool ? `${pool.dex} (main)` : pool.dex}</th>
                    <td>{pool.pair}</td>
                    <td>{pool.feePct === null ? 'Not reported' : `${pool.feePct}%`}</td>
                    <td>{USD.format(pool.tvlUsd)}</td>
                    <td>{USD.format(pool.volume24hUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Card>
  );
}
