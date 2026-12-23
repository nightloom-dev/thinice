'use client';
// Исходы плитками, график «что если» и «Customize scenario» (DESIGN.md «Исходы», «График», «Сценарий»).
// Только показывает: суммы и продавцов считает components/token-screen/model.
import { useState, type ReactNode } from 'react';
import {
  BROKEN_QUEUE_LOSS_PCT, CHART_SHORT_HOURS, CRACKING_QUEUE_LOSS_PCT, QUEUE_PRESETS_PCT, WEEK_HOURS,
} from '../../lib/thresholds';
import type { ClusterReport, Curves, LiquidityReport, Verdict } from '../../src/contracts';
import { lossLevel } from '../ink/pen.ts';
import type { model, OutcomeId } from '../token-screen/model';
import { Notice, Skeleton, StampLabel, usd, utc } from '../ui';
import { WhatIf } from '../what-if';

type Outcomes = ReturnType<typeof model>['outcomes'];
interface Shared { outcomes: Outcomes; shown: OutcomeId; onOutcome: (outcome: OutcomeId) => void }

const LEVELS: Verdict['level'][] = ['solid', 'cracking', 'broken'];

/**
 * Цвет линии исхода с чужими продажами: пороги очереди, но не мягче уровня собственного выхода (`own`).
 * Одна шкала на все исходы — меньшая потеря не краснее большей.
 */
function queueLevel(amountUsd: number, back: number, own: Verdict['level']): Verdict['level'] {
  const lossPct = (1 - back / amountUsd) * 100;
  const queue = lossPct >= BROKEN_QUEUE_LOSS_PCT ? 'broken' : lossPct >= CRACKING_QUEUE_LOSS_PCT ? 'cracking' : 'solid';
  return LEVELS[Math.max(LEVELS.indexOf(queue), LEVELS.indexOf(own))]!;
}

/** Исходы для графика, с цветом линии. */
export function chartOutcomes(amountUsd: number, outcomes: Outcomes) {
  const back = outcomes.find((o) => o.id === 'you')!.usd;
  const own = back === null ? 'solid' : lossLevel(amountUsd, back);
  return outcomes.map((o) => ({
    name: o.name,
    // NaN — продавцы есть, а сколько у них монет, неизвестно: для графика это null.
    tokens: Number.isFinite(o.tokens) ? o.tokens : null,
    usd: o.usd,
    level: o.usd === null ? undefined : o.id === 'you' ? own : queueLevel(amountUsd, o.usd, own),
  }));
}

interface WaysProps extends Shared {
  pricing: boolean;                       // кривая ещё в пути: сумм нет ни у кого
  loading: boolean;                       // продавцы ещё в пути
}

export function Ways({ outcomes, shown, pricing, loading, onOutcome }: WaysProps) {
  if (pricing) return <div className="ways" role="group" aria-label="Outcomes"><Skeleton label="outcomes" /></div>;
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
  shieldPct?: number;                     // открыт план: выбранный предел цены
  holding?: number;                       // монет на руках
}

export function Chart({ curves, error, noMarket, liquidity, amountUsd, outcomes, shown, shieldPct, holding, onOutcome }: ChartProps) {
  const [hours, setHours] = useState<number>(CHART_SHORT_HOURS);
  if (error !== undefined || !curves) {
    return (
      <div className="plot">
        {error !== undefined ? <Notice kind={noMarket ? 'unknown' : 'error'} reason={error} /> : <Skeleton label="chart" />}
      </div>
    );
  }
  const chosen = outcomes.find((o) => o.id === shown)!;
  const quoted = outcomes.filter((o) => o.quoted);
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
          {/* Котированные суммы — не из кривой: у них своё время. */}
          {quoted.map((o) => <span key={o.id}> · {o.name} <StampLabel stamp={o.stamp!} /></span>)}
        </p>
      </div>
      <WhatIf
        curves={curves}
        candles={liquidity?.candles}
        hours={hours}
        amountUsd={amountUsd}
        holding={holding}
        outcomes={chartOutcomes(amountUsd, outcomes)}
        chosen={chosen.name}
        shieldPct={shieldPct}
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
