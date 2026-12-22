import { returnedUsd } from '../lib/curve.ts';
import type { Curves } from '../src/contracts/curve.ts';

export const LOFI = {
  type: '0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503::LOFI::LOFI',
  decimals: 9,
  supply: 1_000_000_000,
};

// Reference values from 2026-12-22.
export const REFERENCE: [usd: number, lossPct: number][] = [
  [100, 1.6], [500, 3.1], [1_000, 4.5], [2_000, 7.3], [5_000, 14.9], [10_000, 25.3], [20_000, 41.2],
];

/**
 * In percentage points of loss: max(absolutePp, relative × reference). The route fee hardly changes, while
 * the price impact grows with the entry.
 */
export const TOLERANCE = { absolutePp: 0.6, relative: 0.1 };

export function compare(curves: Curves): { ok: boolean; report: string } {
  let ok = true;
  const lines = REFERENCE.map(([usd, expected]) => {
    const back = returnedUsd(curves, usd);
    const loss = back === null ? null : (1 - back / usd) * 100;
    const allowed = Math.max(TOLERANCE.absolutePp, TOLERANCE.relative * expected);
    const fits = loss !== null && Math.abs(loss - expected) <= allowed;
    ok &&= fits;
    return [
      `$${usd}`,
      back === null ? '—' : `$${back.toFixed(2)}`,
      `${expected.toFixed(1)}%`,
      loss === null ? '—' : `${loss.toFixed(1)}%`,
      loss === null ? '—' : (loss - expected).toFixed(1),
      `±${allowed.toFixed(1)}`,
      fits ? 'ok' : 'MISMATCH',
    ];
  });
  const head = ['Entry', 'Returned', 'Reference', 'Loss', 'Diff, pp', 'Tolerance', 'Result'];
  const report = [head, ...lines].map((row) => row.map((cell, i) => cell.padEnd(i ? 13 : 8)).join(' ').trimEnd());
  return { ok, report: report.join('\n') };
}
