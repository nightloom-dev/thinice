'use client';
// Ползунок $100–$20,000, логарифмический (SPEC §12, DESIGN.md «Ползунок», AC-4). Считают lib/curve и lib/verdict.
import { useEffect, useRef, type CSSProperties } from 'react';
import { returnedUsd } from '../../lib/curve.ts';
import {
  BROKEN_LOSS_PCT, CRACKING_LOSS_PCT, EXACT_QUOTE_DELAY_MS, SLIDER_MAX_USD, SLIDER_MIN_USD,
} from '../../lib/thresholds';
import type { CurveResponse, Verdict } from '../../src/contracts';
import { BADGES, StampLabel, usd, usdFloor } from '../ui';

// Логарифмическая шкала из круглых сумм: 100, 110 … 200, 220 … 500, 550 … 1,000 — и так в каждой декаде.
// Шаг — 4–10% суммы, от точного логарифма положение отходит меньше чем на 2% шкалы.
export const STOPS = [SLIDER_MIN_USD];
for (let at = SLIDER_MIN_USD; at < SLIDER_MAX_USD; STOPS.push(at)) {
  const decade = 10 ** Math.floor(Math.log10(at));
  at += decade / (at < 2 * decade ? 10 : at < 5 * decade ? 5 : 2);
}
const last = STOPS.length - 1;

const MARKS = [[100, '$100'], [500, '$500'], [2_000, '$2K'], [5_000, '$5K'], [20_000, '$20K']] as const;

/** Место суммы на дорожке в процентах: по тем же позициям, что и бегунок. */
function place(amountUsd: number): number {
  const i = STOPS.findIndex((sum) => sum >= amountUsd);
  if (i < 0) return 100;
  if (i === 0) return 0;
  return ((i - 1 + (amountUsd - STOPS[i - 1]!) / (STOPS[i]! - STOPS[i - 1]!)) * 100) / last;
}

/** Уровень по доле потери, без чужих продаж и проверок. */
export function lossLevel(amountUsd: number, back: number): Verdict['level'] {
  const lossPct = (1 - back / amountUsd) * 100;
  return lossPct >= BROKEN_LOSS_PCT ? 'broken' : lossPct > CRACKING_LOSS_PCT ? 'cracking' : 'solid';
}

const TRACK = { solid: 'var(--firm)', cracking: 'var(--crack)', broken: 'var(--break)' } as const;

/**
 * Дорожка окрашена уровнем собственной потери на каждой сумме, без чужих продаж.
 * `blocked` — безопасной суммы нет (noSafeAmount): зелёного на дорожке тоже нет.
 */
function track(curves: CurveResponse, blocked: boolean): string {
  const colors = STOPS.map((amountUsd) => {
    const back = returnedUsd(curves, amountUsd);
    if (back === null) return 'var(--line)';
    const level = lossLevel(amountUsd, back);
    return TRACK[blocked && level === 'solid' ? 'cracking' : level];
  });
  const parts = colors.map((color, i) => `${color} ${(i * 100) / colors.length}% ${((i + 1) * 100) / colors.length}%`);
  return `linear-gradient(to right,${parts.join(',')})`;
}

/**
 * Движение ползунка (сумма, пределы щита): `onAmount` сразу, `onSettled` — один раз, когда значение простояло EXACT_QUOTE_DELAY_MS.
 * Таймер один на ползунок и поле суммы во фразе.
 */
export function useMove<T = number>(onAmount: (value: T) => void, onSettled: (value: T) => void) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // За время паузы экран мог перерисоваться (пришли кластеры) — зовём свежий обработчик.
  const settled = useRef(onSettled);
  useEffect(() => {
    settled.current = onSettled;
  });
  useEffect(() => () => clearTimeout(timer.current), []);
  return (value: T) => {
    onAmount(value);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => settled.current(value), EXACT_QUOTE_DELAY_MS);
  };
}

/**
 * Причины без суммы, по которым ни одну сумму не называем безопасной, — для ползунка и плана покупки.
 * undefined — таких причин нет.
 */
export function noSafeAmount(safety?: 'danger' | 'unknown', sellFirst?: Verdict): { unknown?: true; reason?: string } | undefined {
  if (safety) return safety === 'unknown' ? { unknown: true } : {};
  return sellFirst && sellFirst.level !== 'solid' ? { reason: sellFirst.reason.text } : undefined;
}

interface Props {
  curves?: CurveResponse | null;              // undefined — загрузка или ошибка, null — рынка нет
  verdict?: Verdict;                          // вердикт экрана на эту сумму
  sellFirst?: Verdict;                        // только причины, не зависящие от суммы и очереди
  returnedUsd: number | null;                 // S(Q) выбранного источника
  dead?: boolean;                             // продать нельзя или рынка нет
  safety?: 'danger' | 'unknown';              // проверки не позволяют назвать сумму безопасной
  amountUsd: number;
  onMove: (amountUsd: number) => void;
}

export function AmountSlider({ curves, verdict, sellFirst, returnedUsd: back, dead, safety, amountUsd, onMove }: Props) {
  const word = dead ? 'No way out' : verdict && back !== null ? BADGES[verdict.level].word : undefined;
  const stop = STOPS.findIndex((sum) => sum >= amountUsd);   // сумма из ссылки может быть и не круглой
  const ice = curves?.iceHoldsUsd;
  // Вход у 24h high, доля группы: от суммы и очереди не зависит — безопасной суммы нет ни в тексте, ни засечкой.
  const blocked = noSafeAmount(safety, sellFirst);
  const trackFill = dead ? TRACK.broken : curves ? track(curves, !!blocked) : undefined;

  let safe;
  if (!curves) safe = null;
  else if (blocked?.unknown) safe = <p>Not everything is verified, so no amount is called safe.</p>;
  else if (blocked || ice == null) {
    const why = ice != null && blocked?.reason;
    safe = <p><b>No amount is safe here.</b>{why && ` ${why}.`} <StampLabel stamp={curves.stamp} /></p>;
  }
  else safe = (
    <p>
      Safe up to <b>{usdFloor(ice)}</b>
      {/* iceHoldsUsd чужих продаж не учитывает: не solid из-за очереди — предел только при продаже первым. */}
      {amountUsd > ice ? `, and yours is ${(amountUsd / ice).toFixed(1)}× that.`
        : verdict?.level === 'solid' ? ', and yours is within it.'
          // Отказ или расхождение точной котировки называем причиной: продажа первым тут ни при чём.
          : verdict?.reason.checkId === 'queue' ? ' if you sell first.' : `. ${verdict?.reason.text}.`}{' '}
      <StampLabel stamp={curves.stamp} />
    </p>
  );

  return (
    <div className="weight">
      <div className="kg">
        <label htmlFor="slide">Amount</label>
        <input id="slide" type="range" min={0} max={last} step={1} value={stop < 0 ? last : stop}
          style={trackFill ? { '--track': trackFill } as CSSProperties : undefined}
          aria-valuetext={word ? `${usd(amountUsd)}, ${word}` : usd(amountUsd)}
          onChange={(event) => onMove(STOPS[Number(event.target.value)] ?? SLIDER_MAX_USD)} />
        <div className="marks">
          {MARKS.map(([sum, label]) => (
            <button key={sum} type="button" style={{ left: `${place(sum)}%` }} aria-current={sum === amountUsd || undefined}
              onClick={() => onMove(sum)}>{label}</button>
          ))}
          {ice != null && !blocked && <i className="notch" style={{ left: `${place(ice)}%` }} aria-hidden="true" />}
        </div>
      </div>
      {safe}
    </div>
  );
}
