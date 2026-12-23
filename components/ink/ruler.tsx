'use client';
import type { ComponentProps, CSSProperties, ReactNode } from 'react';
import { SLIDER_MAX_USD, SLIDER_MIN_USD } from '../../lib/thresholds.ts';
import { usdFloor } from '../ui';
import { Pen } from './marks.tsx';
import { usd } from './pen.ts';

/** Round amounts on a log scale; the last one is exactly max. A step is 4-10% of the amount but at least a dollar. */
export function stopsOf(min: number, max: number): number[] {
  const stops = [min];
  for (let at = min; at < max; stops.push(at)) {
    const decade = 10 ** Math.floor(Math.log10(at));
    const step = Math.max(1, decade / (at < 2 * decade ? 10 : at < 5 * decade ? 5 : 2));
    at = Math.min(max, (Math.floor(at / step) + 1) * step);
  }
  return stops;
}
export const STOPS = stopsOf(SLIDER_MIN_USD, SLIDER_MAX_USD);

/** An amount from the URL may be neither round nor within the scale. */
export function stopAt(amountUsd: number, stops: number[]): number {
  const i = stops.findIndex((sum) => sum >= amountUsd);
  return i < 0 ? stops.length - 1 : i;
}

export function place(amountUsd: number, stops: number[]): number {
  const i = stopAt(amountUsd, stops);
  if (i === 0) return 0;
  const share = Math.min(1, (amountUsd - stops[i - 1]!) / (stops[i]! - stops[i - 1]!));
  return ((i - 1 + share) * 100) / (stops.length - 1);
}

export const valueText = (amountUsd: number, word?: string) => (word ? `${usd(amountUsd)}, ${word}` : usd(amountUsd));

const axis = 956;

function ticks(stops: number[]): string {
  const [min, max] = [stops[0]!, stops.at(-1)!];
  let d = `M0 50H${axis}`;
  for (let decade = 10 ** Math.floor(Math.log10(min)); decade <= max; decade *= 10) {
    for (let n = 1; n < 10; n++) {
      const sum = n * decade;
      if (sum >= min && sum <= max) d += `M${((place(sum, stops) * axis) / 100).toFixed(1)} 50v${n === 1 ? -26 : n === 5 ? -18 : -10}`;
    }
  }
  return d;
}

function hatch(from: number, step: number): string {
  let d = `M${from.toFixed(0)} 66`;
  for (let x = from, i = 0; x < axis - 6; x += step, i++) {
    d += `L${(x + step * 1.15).toFixed(0)} ${(54 + ((i * 7) % 5) * 0.6).toFixed(1)}L${(x + step * 0.85).toFixed(0)} ${(67 - ((i * 3) % 4) * 0.7).toFixed(1)}`;
  }
  return d;
}

export function track(at: number, tag: string, drawing: ReactNode, range: Omit<ComponentProps<'input'>, 'type' | 'className'>) {
  const left = `calc(${at.toFixed(4)} * (100% - 44px) + 22px)`;
  const half = `calc(${(tag.length * 0.31).toFixed(2)}em + var(--tag-pad))`;
  return (
    <div className="ti-ruler-track">
      <svg viewBox={`0 0 ${axis} 70`} preserveAspectRatio="none" aria-hidden="true">{drawing}</svg>
      <span className="ti-ruler-tag print-text" aria-hidden="true"
        style={{ '--half': half, left: `clamp(var(--half), ${left}, 100% - var(--half))` } as CSSProperties}>{tag}</span>
      <svg className="ti-ruler-point" viewBox="0 0 22 21" style={{ left }} aria-hidden="true"><path d="M0 0H22L11 21z" /></svg>
      <input className="ti-range" type="range" {...range} />
    </div>
  );
}

interface Props {
  value: number;
  onChange: (amountUsd: number) => void;
  /** 0: none holds. null: not checked; missing: still loading. */
  safeUpTo?: number | null;
  min?: number;
  max?: number;
  label?: string;
  word?: string;
}

export function AmountRuler({ value, onChange, safeUpTo, min = SLIDER_MIN_USD, max = SLIDER_MAX_USD, label = 'Amount', word }: Props) {
  const stops = stopsOf(min, max);
  const known = safeUpTo != null;
  const from = known ? (place(safeUpTo, stops) * axis) / 100 : axis;
  const says = !known ? '\u00a0' : safeUpTo >= max ? 'any amount holds if you sell first' : safeUpTo >= min ? `ice holds up to ${usdFloor(safeUpTo)}` : 'no amount is safe here';
  return (
    <div className="ti-ruler print-base">
      {track(place(value, stops) / 100, usd(value), <>
        <path className="ti-candle" d={ticks(stops)} />
        {from < axis && <>
          <path className="ti-stroke ti-stroke-hatch ti-hatch-wide" d={hatch(from, 13)} />
          <path className="ti-stroke ti-stroke-hatch ti-hatch-narrow" d={hatch(from, 34)} />
        </>}
      </>, {
        min: 0, max: stops.length - 1, step: 1, value: stopAt(value, stops), 'aria-label': label, 'aria-valuetext': valueText(value, word),
        onChange: (event) => onChange(stops[Number(event.target.value)] ?? max),
      })}
      <div className="ti-ruler-ends">
        <span>{usd(min)}</span>
        {safeUpTo === null ? <span>Safe amount not checked</span> : <Pen size="small">{says}</Pen>}
        <span>{usd(max)}</span>
      </div>
    </div>
  );
}
