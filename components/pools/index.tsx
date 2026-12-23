// Блок «Pools»: SPEC §5.5. report и error пустые — идёт загрузка.
import { depthUsd } from '../../lib/curve.ts';
import type { Check, Curves, LiquidityReport } from '../../src/contracts';
import { LiquidityChecks } from '../liquidity';
import { Badge, Card, depthText, Notice, Skeleton, StampLabel, usd } from '../ui';

const USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

// Рабочая глубина рядом с заявленным TVL.
function Depth({ curves, error, tvlUsd }: { curves?: Curves | null; error?: string; tvlUsd: number }) {
  if (error !== undefined) return <Notice kind="error" reason={error} />;
  if (curves === undefined) return <Skeleton label="working depth" />;
  const last = curves?.sell.at(-1);
  if (!curves || !last) return <Notice kind="unknown" reason="No exit price curve, so working depth is not measured." />;
  const bars = [
    { name: 'Shown by trackers', text: usd(tvlUsd), value: tvlUsd, real: false },
    ...([2, 10] as const).map((dropPct) => {
      const value = depthUsd(curves, dropPct);
      return { name: `Holds a ${dropPct}% drop`, text: depthText(value, last.usd), value, real: true };
    }),
  ];
  return (
    <div role="group" aria-label="Working depth">
      <ul className="bars">
        {bars.map(({ name, text, value, real }) => (
          <li key={name} className={real ? 'real' : undefined}>
            <span>{name}</span> <strong>{text}</strong>
            {/* Ширина — доля от заявленного TVL; глубже сетки (null) — вся полоса. */}
            <span className="bar" aria-hidden="true">
              <i style={{ width: `${value === null ? 100 : Math.min(100, (value / tvlUsd) * 100 || 0)}%` }} />
            </span>
          </li>
        ))}
      </ul>
      <StampLabel stamp={curves.stamp} />
    </div>
  );
}

interface Props {
  report?: LiquidityReport;
  error?: string;
  curves?: Curves | null;               // нет ни кривых, ни ошибки — загрузка; null — рынка нет
  curvesError?: string;
  lp?: Check;
  volume?: Check;
}

export function Pools({ report, error, curves, curvesError, lp, volume }: Props) {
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
          <Depth curves={curves} error={curvesError} tvlUsd={report.tvlUsd} />
          <div className="notice">
            <Badge kind={report.feeCheck.status} />
            <p>{report.feeCheck.detail}</p>
          </div>
          {/* tabIndex: на узком экране таблицу прокручивают и с клавиатуры */}
          <div className="table-scroll" role="region" aria-label="Pool list" tabIndex={0}>
            <table className="pools">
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
      <LiquidityChecks lp={lp} volume={volume} />
    </Card>
  );
}
