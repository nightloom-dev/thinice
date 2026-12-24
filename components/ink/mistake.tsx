'use client';
// Ошибка в прошлой сделке: рисунок пером, название, что случилось и сколько это стоило.
import type { ReactNode } from 'react';
import type { Diagnosis } from '../../src/contracts';
import { DIAGNOSES } from '../wallet/diagnoses.ts';
import { Pen } from './marks.tsx';
import { inPen } from './pen.ts';

const DRAWINGS: Record<Diagnosis['kind'], string> = {
  // лёд треснул под стрелкой
  thin_ice: 'M4 48C14 46 24 48 34 47L42 62M88 47C78 49 68 46 58 48L50 63M46 12v26M37 30l9 10 9-11',
  // вершина графика в кольце
  fomo: 'M4 76C20 70 32 48 46 26C56 46 68 64 88 74M30 18C36 4 62 4 64 24C65 42 34 46 28 28C26 18 34 10 46 9',
  // разворот: продал и тут же купил снова
  tilt: 'M18 74C16 40 22 10 46 10C70 11 73 32 71 60M56 47C61 53 66 58 71 65C76 57 81 51 88 45',
  // знак процента: комиссия
  overpaid_pool: 'M24 14C10 14 10 34 24 34C38 34 38 14 23 14M70 50C56 50 56 72 70 72C84 72 84 50 69 50M74 8C58 32 38 54 18 78',
};

/** Потеря словами, без минуса: «$420 lost», меньше доллара — «under $1 lost», ноль — «cost nothing». */
export const lossInPen = (costUsd: number) => (costUsd === 0 ? 'cost nothing' : `${inPen(costUsd)} lost`);

/** Только найденная ошибка. `costUsd` — потеря положительным числом; `null` — убыток не посчитан (ADR-0028); нет — сумма уже названа рядом. */
export function Mistake({ kind, detail, costUsd }: { kind: Diagnosis['kind']; detail: ReactNode; costUsd?: number | null }) {
  return (
    <div className="ti-mistake print-base">
      <svg data-ink="ring" viewBox="0 0 92 84" aria-hidden="true"><path className="ti-stroke ti-stroke-pen" d={DRAWINGS[kind]} /></svg>
      <p>
        <b className="print-event">{DIAGNOSES[kind]}</b>
        {detail}
        {costUsd === null ? <><br />Cost not checked</> : costUsd !== undefined && <Pen>{lossInPen(costUsd)}</Pen>}
      </p>
    </div>
  );
}
