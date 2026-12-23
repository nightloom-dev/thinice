// Строка Pool: сколько денег держит цену, пулы, LP, объём и момент входа (SPEC §5.5, §5.6).
import { priceBands } from '../../lib/curve.ts';
import { GRID_MIN_USD } from '../../lib/thresholds.ts';
import type { Curves } from '../../src/contracts';
import { Pen } from '../ink/marks.tsx';
import { pct, usd } from '../ink/pen.ts';
import { type Answer, BLANK, Checks, Explorer, type FactProps, GESTURE, NOT_CHECKED, short, Source } from './parts.tsx';

/** Сколько долларов продаж опускают цену на dropPct. null — глубже сетки, 0 — раньше первой её точки (ADR-0012). */
export function sinksUsd(c: Curves, dropPct: number): number | null {
  const band = priceBands(c, dropPct)[0];
  if (!band || band.toPct < dropPct) return null;
  return band.usd < c.sell[0]!.usd ? 0 : band.usd;
}
/** Слово и сумма: между точками сетки глубина — оценка, за её краями — граница. */
function sinks(c: Curves, dropPct: number): ['about' | 'over' | 'under', number] {
  const sold = sinksUsd(c, dropPct);
  if (sold === null) return ['over', c.sell.at(-1)!.usd];
  return sold === 0 ? ['under', GRID_MIN_USD] : ['about', sold];
}

export function poolAnswer({ curves, noMarket, rows }: FactProps['m']): Answer {
  if (noMarket) return { truth: 'no exit market', state: 'through' };
  if (!curves?.sell.length) return {};
  const [word, sum] = sinks(curves, 20);
  return { truth: `${word} ${short(sum, 2)} moves it 20%`, state: GESTURE[rows.money.tone] };
}

const range = (at: number | null) => (at === null ? 'not available' : `price at ${at.toFixed(0)}%`);

export function Pool({ state: { token, curve, holding }, m }: FactProps) {
  const curves = m.curves?.sell.length ? m.curves : undefined;
  const report = token.data?.liquidity;
  const pools = report?.pools ?? [];
  const tvlUsd = pools.length ? report!.tvlUsd : undefined;
  const missing = (failed: boolean) => (failed ? NOT_CHECKED : BLANK);
  // Полоса — доля от объявленного TVL; глубже сетки — вся.
  const width = (sold: number | null) => (sold === null ? 100 : Math.min(100, (sold / tvlUsd!) * 100 || 0));
  // Момент входа — про покупку: держателю он не нужен.
  const entry = holding === undefined ? report?.entry : undefined;
  const checks = token.data
    ? [report!.feeCheck, token.data.lp, token.data.volume, entry?.check].filter((check) => check !== undefined)
    : ['Pool fee', 'Liquidity concentration', 'Volume quality', ...(holding === undefined ? ['Entry timing'] : [])].map((title) => ({ title }));
  return (
    <div className="detail">
      <div className="two">
        <div>
          <h3>How much selling moves the price</h3>
          <ul className="deep">
            <li>
              Shown by trackers <i>{tvlUsd === undefined ? missing(!!(report || token.error)) : usd(tvlUsd)}</i>
              <u className="hollow" aria-hidden="true" />
            </li>
            {[10, 20, 50].map((dropPct) => (
              <li key={dropPct}>
                Price falls {dropPct}%{' '}
                {curves ? <span>{sinks(curves, dropPct)[0]} <Pen size="value">{usd(sinks(curves, dropPct)[1])}</Pen></span> : <span>{missing(!!(curve.error || m.curves))}</span>}
                <u aria-hidden="true" style={{ width: `${curves && tvlUsd ? width(sinksUsd(curves, dropPct)) : 0}%` }} />
              </li>
            ))}
          </ul>
          {curve.error && !curves ? <p className="fine" role="status">{curve.error.message}</p> : <Source stamp={curves?.stamp} />}
        </div>
        <div>
          <h3>Pools</h3>
          {pools.length > 0 ? (
            // tabIndex: на узком экране таблицу прокручивают и с клавиатуры.
            <div className="pools-box" role="region" aria-label="Pool list" tabIndex={0}>
              <table className="pools">
                <thead>
                  <tr>{['DEX', 'Pair', 'Fee', 'TVL', '24h volume'].map((name) => <th key={name} scope="col">{name}</th>)}</tr>
                </thead>
                <tbody>
                  {pools.map((pool) => (
                    <tr key={pool.address}>
                      <th scope="row"><Explorer kind="object" id={pool.address}>{pool.dex}</Explorer>{pool.address === report!.mainPool && ' (main)'}</th>
                      <td>{pool.pair}</td>
                      <td>{pool.feePct === null ? 'Not reported' : `${pool.feePct}%`}</td>
                      <td>{usd(pool.tvlUsd)}</td>
                      <td>{usd(pool.volume24hUsd)}</td>
                    </tr>
                  ))}
                </tbody>
                {pools.length > 1 && (
                  <tfoot>
                    <tr><th scope="row" colSpan={3}>All pools</th><td>{usd(report!.tvlUsd)}</td><td>{usd(pools.reduce((sum, pool) => sum + pool.volume24hUsd, 0))}</td></tr>
                  </tfoot>
                )}
              </table>
            </div>
          ) : <p role="status">{token.error ? `${NOT_CHECKED}. ${token.error.message}` : report ? report.feeCheck.detail : 'Reading the pools…'}</p>}
          <Source stamp={report?.stamp} />
        </div>
      </div>
      <Checks checks={checks} error={token.error?.message} />
      {entry && entry.check.status !== 'unknown' && (
        <p className="fine">
          24h range: {range(entry.range24hPct)} · 7d range: {range(entry.range7dPct)} · 4h change: {entry.change4hPct === null ? 'not available' : pct(entry.change4hPct / 100)}
        </p>
      )}
    </div>
  );
}
