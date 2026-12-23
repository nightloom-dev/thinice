'use client';
// Исходы плитками, график «что если» и «Customize scenario» (DESIGN.md «Исходы», «График», «Сценарий»).
// Только показывает: суммы и продавцов считает components/token-screen/model.
import { useState, type ReactNode } from 'react';
import { CHART_SHORT_HOURS, QUEUE_PRESETS_PCT, SLIPPAGE_PCT, WEEK_HOURS } from '../../lib/thresholds';
import type { ClusterReport, Curves, LiquidityReport, Verdict } from '../../src/contracts';
import { lossLevel } from '../slider';
import type { model, OutcomeId } from '../token-screen/model';
import { Notice, Skeleton, StampLabel, usd, utc } from '../ui';
import { WhatIf } from '../what-if';

type Outcomes = ReturnType<typeof model>['outcomes'];
interface Shared { outcomes: Outcomes; shown: OutcomeId; onOutcome: (outcome: OutcomeId) => void }

export function Ways({ outcomes, shown, loading, onOutcome }: Shared & { loading: boolean }) {
  return (
    <div className="ways" role="group" aria-label="Outcomes">
      {/* Доля выпуска — только в «Customize scenario» и на графике. */}
      {outcomes.filter((o) => typeof o.id !== 'number').map((o) => (
        <button key={o.id} type="button" aria-pressed={o.id === shown} onClick={() => onOutcome(o.id)}>
          <span>{o.name}</span>
          <b>{o.usd === null ? 'unknown' : usd(o.usd)}</b>
        </button>
      ))}
      {loading && <Skeleton label="exit queue" />}
    </div>
  );
}

interface ChartProps extends Shared {
  curves?: Curves;                        // нет — загрузка или error
  error?: string;
  noMarket: boolean;
  liquidity?: LiquidityReport;            // свечи
  amountUsd: number;
  initial: OutcomeId;                     // этот исход красится вердиктом
  level?: Verdict['level'];
  planOpen: boolean;
}

export function Chart({ curves, error, noMarket, liquidity, amountUsd, outcomes, shown, initial, level, planOpen, onOutcome }: ChartProps) {
  const [hours, setHours] = useState<number>(CHART_SHORT_HOURS);
  if (error !== undefined || !curves) {
    return (
      <div className="plot">
        {error !== undefined ? <Notice kind={noMarket ? 'unknown' : 'error'} reason={error} /> : <Skeleton label="chart" />}
      </div>
    );
  }
  const chosen = outcomes.find((o) => o.id === shown)!;
  return (
    <>
      <div className="now">
        <div className="seg" role="group" aria-label="Price history">
          {([[CHART_SHORT_HOURS, '48 hours'], [WEEK_HOURS, '7 days']] as const).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={hours === value} onClick={() => setHours(value)}>{label}</button>
          ))}
        </div>
        <p className="fine">
          {liquidity?.candles && <>Candles <StampLabel stamp={liquidity.stamp} /> · </>}Curve <StampLabel stamp={curves.stamp} />
        </p>
      </div>
      <WhatIf
        curves={curves}
        candles={liquidity?.candles}
        hours={hours}
        amountUsd={amountUsd}
        outcomes={outcomes.map((o) => ({
          name: o.name,
          tokens: o.tokens,
          usd: o.usd,
          level: o.id === initial ? level : o.usd === null ? undefined : lossLevel(amountUsd, o.usd),
        }))}
        chosen={chosen.name}
        shieldPct={planOpen ? SLIPPAGE_PCT : undefined}
        onChoose={(name) => onOutcome(outcomes.find((o) => o.name === name)!.id)}
      />
    </>
  );
}

/** `report` нет — кластеры ещё считаются или отказали: переключатели продавцов выключены. */
export function Scenario({ outcomes, shown, report, onOutcome, children }: Shared & { report?: ClusterReport; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const scannedAt = report?.largestHolder?.scannedAt; // есть — держатель из полного обхода (ADR-0024)
  const has = (id: OutcomeId) => outcomes.some((o) => o.id === id);
  const switches: [OutcomeId, string, boolean][] = [
    ['linked', 'Linked wallets', has('linked')],
    ['holder', scannedAt ? `Largest holder · ${utc(scannedAt)}` : 'Largest among analysed wallets', has('holder')],
    ['all', 'All of them', has('all')],
    ...QUEUE_PRESETS_PCT.map((pct): [OutcomeId, string, boolean] => [pct, `${pct}% of supply`, true]),
  ];
  const assumed = typeof shown === 'number' ? `${shown}% of supply is sold`
    : shown === 'holder' ? (scannedAt ? 'the largest holder sells' : 'the largest holder among analysed wallets sells') : undefined;
  return (
    <div className="who">
      <button type="button" className="ghost" aria-expanded={open} aria-controls="mix" onClick={() => setOpen(!open)}>Customize scenario</button>
      <div className="mix" id="mix" hidden={!open}>
        <h2>Who sells</h2>
        <div className="switches" role="group" aria-label="Who sells">
          {switches.map(([id, label, enabled]) => (
            <button key={id} type="button" aria-pressed={id === shown} disabled={!enabled} onClick={() => onOutcome(id)}>
              <i aria-hidden="true" />{label}
            </button>
          ))}
        </div>
      </div>
      {report && !has('linked') && report.check.status !== 'unknown' && <p className="fine">No linked wallets found.</p>}
      {assumed && <p className="fine">Hypothetical: assumes {assumed} before you.</p>}
      {children}
    </div>
  );
}
