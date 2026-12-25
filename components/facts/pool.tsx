// Строка Pool: сколько денег держит цену, пулы, LP, объём и момент входа (SPEC §5.5, §5.6).
import { useState } from 'react';
import { priceBands } from '../../lib/curve.ts';
import { GRID_MIN_USD } from '../../lib/thresholds.ts';
import type { Curves } from '../../src/contracts';
import { Button } from '../ink/forms.tsx';
import { Pen } from '../ink/marks.tsx';
import { cx, usd } from '../ink/pen.ts';
import type { ScreenState } from '../token-screen/model';
import { type Answer, BLANK, Checks, Explorer, type FactProps, GESTURE, NOT_CHECKED, short, Source, useHeld } from './parts.tsx';

/** Сколько долларов продаж опускают цену на dropPct. null — глубже сетки, 0 — раньше первой её точки (ADR-0012). */
export function sinksUsd(c: Curves, dropPct: number): number | null {
  const band = priceBands(c, dropPct)[0];
  if (!band || band.toPct < dropPct) return null;
  return band.usd < c.sell[0]!.usd ? 0 : band.usd;
}
/** Слово и сумма: между точками сетки глубина — оценка, за её краями — граница. */
export function sinks(c: Curves, dropPct: number): ['about' | 'over' | 'under', number] {
  const sold = sinksUsd(c, dropPct);
  if (sold === null) return ['over', c.sell.at(-1)!.usd];
  return sold === 0 ? ['under', GRID_MIN_USD] : ['about', sold];
}

export function poolAnswer({ curves, noMarket, rows }: FactProps['m']): Answer {
  if (noMarket) return { truth: 'no exit market', state: 'through' };
  if (!curves?.sell.length) return {};
  const [word, sum] = sinks(curves, 20);
  return { truth: `${word} ${short(sum, 2)} sold drops it 20%`, state: GESTURE[rows.money.tone] };
}

/** Проверки строки по ответу о монете. Момент входа — про покупку: держателю он не нужен. */
export const poolChecks = ({ token: { data }, holding }: ScreenState) => (data
  ? [data.liquidity.feeCheck, data.lp, data.volume, holding === undefined ? data.liquidity.entry?.check : undefined].filter((check) => check !== undefined)
  : []);

export function Pool({ state, m }: FactProps) {
  const { token, curve, holding } = state;
  const [all, setAll] = useState(false);
  const { data, held } = useHeld(token);
  const curves = m.curves?.sell.length ? m.curves : undefined;
  const report = data?.liquidity;
  const pools = [...(report?.pools ?? [])].sort((a, b) => b.tvlUsd - a.tvlUsd);
  const first = 5;
  const largest = pools.filter(({ address }, i) => i < first || address === report!.mainPool);
  const tvlUsd = !held && pools.length ? report!.tvlUsd : undefined;
  const missing = (failed: boolean) => (failed ? NOT_CHECKED : BLANK);
  // Полоса — доля от объявленного TVL; глубже сетки — вся.
  const width = (sold: number | null) => (sold === null ? 100 : Math.min(100, (sold / tvlUsd!) * 100 || 0));
  const entry = holding === undefined ? report?.entry : undefined;
  // Комиссии нет у самого источника: в таблице пулов и в проверке это одно слово.
  const noFee = pools.some(({ address, feePct }) => address === report!.mainPool && feePct === null);
  const checks = data
    ? poolChecks({ ...state, token: { data } }).map((check) => ({ ...check, none: check.id === 'pool_fee' && noFee ? 'Not reported' : undefined }))
    : ['Pool fee', 'Liquidity concentration', 'Volume quality', ...(holding === undefined ? ['Entry timing'] : [])].map((title) => ({ title }));
  return (
    <div className="detail">
      <div className="two">
        <div>
          <h3>How much selling moves the price</h3>
          {/* Округление то же, что в самой строке: одна глубина — одно число. */}
          <ul className="deep">
            <li>
              Shown by trackers <i>{tvlUsd === undefined ? missing(!!(token.data || token.error)) : usd(tvlUsd)}</i>
              <u className="hollow" aria-hidden="true" />
            </li>
            {[10, 20, 50].map((dropPct) => (
              <li key={dropPct}>
                Price falls {dropPct}%{' '}
                {curves ? <span>{sinks(curves, dropPct)[0]} <Pen size="value">{short(sinks(curves, dropPct)[1], 2)}</Pen></span> : <span>{missing(!!(curve.error || m.curves))}</span>}
                <u aria-hidden="true" style={{ width: `${curves && tvlUsd ? width(sinksUsd(curves, dropPct)) : 0}%` }} />
              </li>
            ))}
          </ul>
          {curve.error && !curves ? <p className="fine" role="status">{curve.error.message}</p> : <Source stamp={curves?.stamp} />}
        </div>
        <div>
          <h3>Pools</h3>
          <div className="pools-at">
            {(held || !pools.length) && (
              <p role="status">{token.error ? `${NOT_CHECKED}. ${token.error.message}` : token.data ? report!.feeCheck.detail : 'Reading the pools…'}</p>
            )}
            {pools.length > 0 && (
              // tabIndex: на узком экране таблицу прокручивают и с клавиатуры.
              <div className={cx('pools-box', held)} role="region" aria-label="Pool list" tabIndex={0}>
                <table className="pools">
                  <thead>
                    <tr>{['DEX', 'Pair', 'Fee', 'TVL', '24h volume'].map((name) => <th key={name} scope="col">{name}</th>)}</tr>
                  </thead>
                  <tbody>
                    {(all ? pools : largest).map((pool) => (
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
            )}
          </div>
          {pools.length > largest.length && (
            <Button variant="text" className={held || undefined} aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${pools.length} pools`}</Button>
          )}
          <Source stamp={token.data?.liquidity.stamp} />
        </div>
      </div>
      <Checks checks={checks} error={token.error?.message} held={!!held} apart />
      {/* Сутки и 4 часа уже названы в «Entry timing». */}
      {entry && entry.check.status !== 'unknown' && (
        <p className={cx('fine', held)}>
          {entry.range7dPct === null ? '7-day range: not available.' : `Price is at ${entry.range7dPct.toFixed(0)}% of its 7-day range (0% is the low, 100% is the high).`}
        </p>
      )}
    </div>
  );
}
