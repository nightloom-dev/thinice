'use client';
// Ползунок суммы и лёд (SPEC §12, AC-4). В сеть не ходит: пока сумма меняется, считает по кривым.
import { useEffect, useRef } from 'react';
import { queueUsd, returnedUsd } from '../../lib/curve.ts';
import { BROKEN_LOSS_PCT, EXACT_QUOTE_DELAY_MS, SLIDER_MAX_USD, SLIDER_MIN_USD } from '../../lib/thresholds.ts';
import { decide } from '../../lib/verdict.ts';
import type { Check, Curves, Stamp, Verdict } from '../../src/contracts';
import { Badge, Card, NO_QUEUE_QUOTE, NO_SELL_ROUTE, Notice, Skeleton, usd } from '../ui';

// Логарифмическая шкала из круглых сумм: 100, 110 … 200, 220 … 500, 550 … 1,000 — и так в каждой декаде.
// Шаг — 4–10% суммы, от точного логарифма положение отходит меньше чем на 2% шкалы.
export const STOPS = [SLIDER_MIN_USD];
for (let at = SLIDER_MIN_USD; at < SLIDER_MAX_USD; STOPS.push(at)) {
  const decade = 10 ** Math.floor(Math.log10(at));
  at += decade / (at < 2 * decade ? 10 : at < 5 * decade ? 5 : 2);
}

// Стык половин: пока лёд цел, не нарисован; расколотому даёт край с обеих сторон.
const SEAM = 'M156 24l10 14-14 12 12 14-10 14';

function Ice({ level, lossPct }: { level: Verdict['level']; lossPct: number }) {
  // Трещина растёт с потерей; если причина не в потере, видна хотя бы её треть. У расколотого льда расходятся половины.
  const crack = { solid: 0, cracking: Math.max(1 / 3, lossPct / BROKEN_LOSS_PCT), broken: 1 }[level];
  const gap = level === 'broken' ? 4 + lossPct / 5 : 0;
  const line = { pathLength: 1, strokeDasharray: '1 2', strokeDashoffset: 1 - crack };
  return (
    <svg className={`ice tone-${level}`} viewBox="0 0 320 96" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
      <g style={{ transform: `translate(${gap}px, ${gap}px)` }}>
        <path className="ice-slab" stroke="none" d="M155 24h131l-6 40-16 14H153l10-14-12-14 14-12z" />
        <path d="M156 24h130l-6 40-16 14H154" />
        <path {...line} d={SEAM} />
        <path {...line} d="M166 38l30 10 26-10 32 12" />
        <path {...line} d="M196 48l10 18" />
      </g>
      <g style={{ transform: `translate(${-gap}px, ${gap / 2}px)` }}>
        <path className="ice-slab" stroke="none" d="M34 24h122l10 14-14 12 12 14-10 14H52L38 64z" />
        <path d="M156 24H34l4 40 14 14h102" />
        <path {...line} d={SEAM} />
        <path {...line} d="M152 50l-34-8-22 14-30-6" />
      </g>
    </svg>
  );
}

interface Props {
  curves?: Curves | null;               // нет ни кривых, ни ошибки — загрузка; null — рынка нет
  error?: string;                       // источник не ответил
  checks: Check[];                      // пришедшие к этому моменту, для decide()
  clusterTokens: number | null;         // X крупнейшего linked, целые монеты
  clustersSupplyPct: number | null;     // сумма по linked
  // /api/stress и сумма запроса. Нет поля — берём кривую; null — точный ответ «посчитать нельзя».
  exact?: { amountUsd: number; returnedUsd?: number | null; queueUsd?: number | null; stamp?: Stamp };
  // Цифры для вердикта и очереди, когда они не от выбранного источника; пустой объект — кривая. Нет поля — exact.
  judged?: { returnedUsd?: number | null; queueUsd?: number | null };
  amountUsd: number;                    // состояние экрана: из него же считаются вердикт и три цифры
  onAmount: (amountUsd: number) => void;    // каждое движение
  onSettled: (amountUsd: number) => void;   // один раз, когда ползунок простоял EXACT_QUOTE_DELAY_MS
}

export function AmountSlider({ curves, error, checks, clusterTokens, clustersSupplyPct, exact, judged, amountUsd, onAmount, onSettled }: Props) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // За время паузы экран мог перерисоваться (пришли кластеры) — зовём свежий обработчик.
  const settled = useRef(onSettled);
  useEffect(() => {
    settled.current = onSettled;
  });
  useEffect(() => () => clearTimeout(timer.current), []);

  function move(stop: number) {
    const amount = STOPS[stop] ?? SLIDER_MAX_USD;
    onAmount(amount);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => settled.current(amount), EXACT_QUOTE_DELAY_MS);
  }

  const answer = exact?.amountUsd === amountUsd ? exact : undefined;
  const returned = !curves ? null : answer?.returnedUsd !== undefined ? answer.returnedUsd : returnedUsd(curves, amountUsd);
  const basis = judged ?? answer;
  const judgedReturned = !curves ? null : basis?.returnedUsd !== undefined ? basis.returnedUsd : returnedUsd(curves, amountUsd);
  // Для decide() null — «кластера нет». Кластер есть, но кривая его не покрывает — NaN: лёд не зелёный.
  // Точная котировка своей суммы важнее кривой: кривая молчит, например, о кластере мельче первой точки сетки.
  const queue = curves && clusterTokens !== null
    ? (basis?.queueUsd !== undefined ? basis.queueUsd : queueUsd(curves, amountUsd, clusterTokens)) ?? NaN : null;
  const verdict = returned === null ? null : decide({
    checks, entryUsd: amountUsd, returnedUsd: judgedReturned, clusterQueueUsd: queue, clustersSupplyPct,
  });
  const lossUsd = Math.max(0, amountUsd - (returned ?? 0));
  const lossPct = (lossUsd * 100) / amountUsd;
  const stop = STOPS.findIndex((sum) => sum >= amountUsd);   // сумма из ссылки может быть и не круглой

  let ice;
  if (error !== undefined) ice = <Notice kind="error" reason={error} />;
  else if (curves === undefined) ice = <Skeleton label="exit prices" />;
  else if (curves === null) ice = <Notice kind="unknown" reason="No market found, so there is no exit price for this token." />;
  else if (!verdict) ice = <Notice kind="unknown" reason={answer?.returnedUsd === null ? NO_SELL_ROUTE : 'This amount is outside the measured range. It needs an exact quote.'} />;
  else ice = (
    <>
      <Ice level={verdict.level} lossPct={lossPct} />
      <div className="notice">
        <Badge kind={verdict.level} />
        {verdict.preliminary && <p className="stamp">Preliminary: still checking linked wallets</p>}
        <p>If price returns to where it was before you bought, you lose {lossUsd < 1 ? 'less than $1' : `about ${usd(lossUsd)}`} ({lossPct.toFixed(1)}%).</p>
      </div>
      {Number.isNaN(queue) && <Notice kind="unknown" reason={basis?.queueUsd === null ? NO_QUEUE_QUOTE : 'What you keep if linked wallets sell first is outside the measured range. It needs an exact quote.'} />}
    </>
  );

  return (
    <Card title="Your amount" stamp={error === undefined && curves ? answer?.stamp ?? curves.stamp : undefined}>
      <div className="slider">
        <strong>{usd(amountUsd)}</strong>
        <input type="range" min={0} max={STOPS.length - 1} step={1} value={stop < 0 ? STOPS.length - 1 : stop}
          aria-label="Amount in US dollars"
          aria-valuetext={error === undefined && verdict ? `${usd(amountUsd)}, ${verdict.level} ice` : usd(amountUsd)}
          onChange={(event) => move(Number(event.target.value))} />
        <div className="card-head stamp" aria-hidden="true">
          <span>{usd(SLIDER_MIN_USD)}</span>
          <span>{usd(SLIDER_MAX_USD)}</span>
        </div>
      </div>
      {ice}
    </Card>
  );
}
