'use client';
// График «что если» (ADR-0027, DESIGN.md «График»): слева настоящие свечи и объём, справа четыре шага сделки и
// линии исходов. Только рисует: цены — из кривых, суммы исходов — готовыми из props.
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { buy, priceBands, priceDropPct, priceRisePct } from '../../lib/curve.ts';
import { CHART_SHORT_HOURS, HOUR_MS, PRICE_BAND_PCT } from '../../lib/thresholds.ts';
import type { Candle, Curves, Verdict } from '../../src/contracts';
import { usd } from '../ui';

export interface Outcome {
  name: string;
  tokens: number | null;            // X, проданные раньше; 0 — «You sell first»; null — продавцы неизвестны
  usd: number | null;               // returnedUsd / queueUsd; null — unknown
  level?: Verdict['level'];
}

export interface ChartData {
  curves: Curves;
  candles?: Candle[];               // нет — левая половина unknown, цены в процентах
  hours?: number;                   // CHART_SHORT_HOURS или WEEK_HOURS
  amountUsd: number;
  holding?: number;                 // монет на руках: покупки нет, шаги — только «They sell», «You sell»
  outcomes: Outcome[];
  chosen: string;                   // name выбранного исхода
  shieldPct?: number;               // открыт план: slippagePct
  onChoose?: (name: string) => void;
}

const STEPS = ['You buy', 'Price returns', 'They sell', 'You sell'] as const;

/**
 * Цена после каждого из четырёх шагов от p0. null — за сеткой или продавцы неизвестны,
 * undefined — шага нет (до вас никто не продаёт; в «Holding» нет покупки и возврата цены).
 */
export function steps(c: Curves, amountUsd: number, tokens: number | null, p0: number, holding?: number) {
  const after = (pct: number | null, sign: 1 | -1) => (pct === null ? null : p0 * (1 + (sign * pct) / 100));
  const q = holding ?? buy(c, amountUsd);
  return [
    holding === undefined ? after(priceRisePct(c, amountUsd), 1) : undefined,
    holding === undefined ? p0 : undefined,
    tokens === 0 ? undefined : after(tokens === null ? null : priceDropPct(c, tokens), -1),
    after(tokens === null || q === null ? null : priceDropPct(c, tokens + q), -1),
  ] as const;
}

/** P0 — close последней свечи; без свечей 100, и цены пишутся процентами от него. */
function start(candles: Candle[] | undefined) {
  const close = candles?.at(-1)?.close;
  const p0 = close ?? 100;
  const price = (p: number) => {
    if (close !== undefined) return `$${p.toLocaleString('en-US', { maximumSignificantDigits: 4 })}`;
    const change = p - p0;
    return `${change > 0 ? '+' : change < 0 ? '−' : ''}${Math.abs(change).toFixed(1)}%`;
  };
  return { p0, price };
}

/** Свечи за последние `hours` часов от последней. По времени: часов без сделок в ряду нет. */
function recent(candles: Candle[], hours: number): Candle[] {
  const since = Date.parse(candles.at(-1)?.at ?? '') - hours * HOUR_MS;
  return candles.filter((c) => Date.parse(c.at) > since);
}

/** Соседние часы в одну свечу, чтобы их было не больше `most`. */
function merge(candles: Candle[], most: number): Candle[] {
  const size = Math.max(1, Math.ceil(candles.length / most));
  const merged: Candle[] = [];
  // С конца: последняя свеча всегда полная и кончается на P0.
  for (let end = candles.length; end > 0; end -= size) {
    const group = candles.slice(Math.max(0, end - size), end);
    merged.unshift({
      at: group[0]!.at,
      open: group[0]!.open,
      close: group.at(-1)!.close,
      high: Math.max(...group.map((c) => c.high)),
      low: Math.min(...group.map((c) => c.low)),
      volumeUsd: group.reduce((sum, c) => sum + (c.volumeUsd ?? 0), 0),
    });
  }
  return merged;
}

/** Подписи высотой `gap` рядом со своими концами линий, но не друг на друге и не за краями. */
function spread(wanted: number[], gap: number, top: number, bottom: number): number[] {
  const order = wanted.map((_, i) => i).sort((a, b) => wanted[a]! - wanted[b]!);
  const placed = [...wanted];
  let floor = top + gap / 2;
  for (const i of order) {
    placed[i] = Math.max(wanted[i]!, floor);
    floor = placed[i] + gap;
  }
  let ceiling = bottom - gap / 2;
  for (const i of order.reverse()) {
    placed[i] = Math.min(placed[i]!, ceiling);
    ceiling = placed[i] - gap;
  }
  return placed;
}

const LEVEL_CLASS = { solid: 'solid', cracking: 'crack', broken: 'broken' } as const;
const sum = (n: number | null) => (n === null ? 'unknown' : usd(n));

/** (данные, ширина, высота) → разметка svg. */
export function draw(data: ChartData, width: number, height: number) {
  const { curves, amountUsd, holding, outcomes, chosen, shieldPct, onChoose, hours = CHART_SHORT_HOURS } = data;
  const narrow = width < 900;
  const nowX = width * (narrow ? 0.28 : 0.42);
  const ordersW = narrow ? 24 : 96;
  const labelW = narrow ? 76 : 210;
  const endX = width - ordersW - labelW;
  const first = holding === undefined ? 0 : 2;      // первый из STEPS, который есть на графике
  const stepW = (endX - nowX) / (STEPS.length - first);
  const stepX = (i: number) => nowX + stepW * (i - first + 0.5);

  const top = 44;
  const floor = height - 38;          // ниже — названия шагов
  const bottom = floor - 40;          // между bottom и floor — объём

  const candles = recent(data.candles ?? [], hours);
  const { p0, price } = start(candles);
  const shown = merge(candles, Math.max(1, Math.floor(nowX / 3)));
  const paths = outcomes.map((o) => steps(curves, amountUsd, o.tokens, p0, holding));
  const selected = Math.max(0, outcomes.findIndex((o) => o.name === chosen));
  const shield = shieldPct === undefined ? undefined : p0 * (1 - shieldPct / 100);

  const prices = [p0, shield, ...shown.flatMap((c) => [c.high, c.low]), ...paths.flat()]
    .filter((p): p is number => typeof p === 'number');
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const pad = (max - min) * 0.06 || p0 * 0.01;
  const y = (p: number) => bottom - ((p - min + pad) / (max - min + 2 * pad)) * (bottom - top);

  const slot = nowX / (shown.length || 1);
  const maxVolume = Math.max(0, ...shown.map((c) => c.volumeUsd ?? 0));

  // Свечи шагов выбранного исхода: от цены до шага к цене после. Нет одной из цен — нет свечи.
  const path = paths[selected];
  let before: number | null = p0;
  const bars = (path ?? []).map((after, i) => {
    if (after === undefined) return null;
    // Без цены «You buy» (плоский хвост B) «Price returns» всё равно стоит на P0.
    const from: number | null = i === 1 ? (before ?? p0) : before;
    before = after;
    return from === null || after === null ? null : { i, from, to: after };
  });

  // Заявки пула: то, что съедят продавцы выбранного исхода, выделено.
  const tokens = outcomes[selected]?.tokens ?? 0;
  const eaten = tokens === 0 ? 0 : (priceDropPct(curves, tokens) ?? Infinity);
  const bands = priceBands(curves, PRICE_BAND_PCT);
  const maxBand = Math.max(0, ...bands.map((b) => b.usd));

  const ends = paths.map((p, i) => {
    const points = [[nowX, p0], ...p.flatMap((v, step) => (typeof v === 'number' ? [[stepX(step), v]] : []))];
    const whole = typeof p[3] === 'number';
    return { i, points: points.map(([x, v]) => [x!, y(v!)] as const), whole };
  });
  const labelY = spread(ends.map((e) => e.points.at(-1)![1]), 44, top, floor);

  const summary = outcomes.map((o) => `${o.name}: ${sum(o.usd)}`).join('; ');
  const letter = (cx: number, cy: number, text: string | null, kind: 'me' | 'them') => (
    <g className={`mark ${kind}`}>
      <circle cx={cx} cy={cy} r={narrow ? 8 : 10} />
      {text && <text className={narrow ? 'letter thin' : 'letter'} x={cx} y={cy} textAnchor="middle" dominantBaseline="central">{text}</text>}
    </g>
  );

  return (
    <svg width="100%" height="100%" viewBox={`0 0 ${width} ${height}`} role="group" aria-label={`What if. ${summary}`}>
      <rect className="ahead" x={nowX} y={0} width={width - nowX} height={height} />

      {[0, 0.5, 1].map((share) => {
        const p = min + (max - min) * share;
        return (
          <g key={share}>
            <line className="grid" x1={0} x2={width - ordersW} y1={y(p)} y2={y(p)} />
            <text className="tick halo" x={4} y={y(p) - 4}>{price(p)}</text>
          </g>
        );
      })}

      {shown.map((c, i) => {
        const x = slot * (i + 0.5);
        const dir = c.close >= c.open ? 'up' : 'down';
        const volume = maxVolume ? ((c.volumeUsd ?? 0) / maxVolume) * (floor - bottom - 4) : 0;
        return (
          <g key={c.at}>
            <line className={`wick ${dir}`} x1={x} x2={x} y1={y(c.high)} y2={y(c.low)} />
            <rect className={dir} x={x - slot * 0.35} width={slot * 0.7} y={y(Math.max(c.open, c.close))} height={Math.max(1, Math.abs(y(c.open) - y(c.close)))} />
            {volume > 0 && <rect className={`vol ${dir}`} x={x - slot * 0.35} width={slot * 0.7} y={floor - volume} height={volume} />}
          </g>
        );
      })}
      {maxVolume > 0 && <text className="tick halo" x={4} y={bottom + 12}>Volume</text>}
      {shown.length === 0 && (
        <g textAnchor="middle">
          <text className="strong" x={nowX / 2} y={(top + bottom) / 2}>unknown</text>
          <text className="dim" x={nowX / 2} y={(top + bottom) / 2 + 18}>no candles</text>
        </g>
      )}

      {bands.map((b) => {
        const w = maxBand ? (b.usd / maxBand) * ordersW : 0;
        const from = y(p0 * (1 - b.fromPct / 100));
        // Ниже шкалы заявки не рисуются.
        const to = Math.min(bottom, y(p0 * (1 - b.toPct / 100)));
        return to > from && (
          <rect key={b.fromPct} className={b.fromPct < eaten ? 'order hit' : 'order'} x={width - w} width={w} y={from} height={Math.max(1, to - from - 1)}>
            <title>{`${usd(b.usd)} from −${b.fromPct.toFixed(0)}% to −${b.toPct.toFixed(0)}%`}</title>
          </rect>
        );
      })}
      {!narrow && bands.length > 0 && (
        <g textAnchor="end">
          <text className="tick" x={width - 4} y={14}>Orders in the pool,</text>
          <text className="tick" x={width - 4} y={30}>money at each price</text>
        </g>
      )}

      <line className="level" x1={0} x2={width - ordersW} y1={y(p0)} y2={y(p0)} />
      <line className="today" x1={nowX} x2={nowX} y1={top - 12} y2={floor} />
      <text className="dim" x={nowX - 6} y={top - 16} textAnchor="end">Now</text>
      <text className="strong" x={nowX + 8} y={top - 16}>What if</text>

      {shield !== undefined && (
        <g className="shield off">
          <line x1={nowX} x2={endX} y1={y(shield)} y2={y(shield)} />
          <text x={nowX + 4} y={y(shield) + 16}>{`shield −${shieldPct}%`}</text>
        </g>
      )}

      {/* Выбранная линия — последней, поверх остальных. */}
      {[...ends].sort((a, b) => Number(a.i === selected) - Number(b.i === selected)).map(({ i, points, whole }) => {
        const o = outcomes[i]!;
        const state = i === selected ? ` on ${o.level ? LEVEL_CLASS[o.level] : ''}` : '';
        const [lastX, lastY] = points.at(-1)!;
        return (
          <g key={o.name}>
            <path className={`fan${state}`} d={`M${points.join('L')}`} />
            {/* Линия за сеткой обрывается: пунктира к сумме у неё нет. */}
            {whole && <path className={`fan lead${state}`} d={`M${lastX},${lastY}L${endX},${labelY[i]}`} />}
          </g>
        );
      })}

      {bars.map((bar) => {
        if (!bar) return null;
        const { i, from, to } = bar;
        const dir = to >= from ? 'up' : 'down';
        const w = Math.min(stepW * 0.45, 22);
        return <rect key={i} className={`nx ${dir}`} x={stepX(i) - w / 2} width={w} y={y(Math.max(from, to))} height={Math.max(2, Math.abs(y(from) - y(to)))} />;
      })}
      {bars[0] && letter(stepX(0), y(bars[0].to), 'B', 'me')}
      {bars[2] && letter(stepX(2), y(bars[2].to), null, 'them')}
      {bars[3] && letter(stepX(3), y(bars[3].to), 'S', 'me')}

      {STEPS.map((step, i) => i >= first && (
        <text key={step} className="tick lit" textAnchor="middle">
          {step.split(' ').map((word, line) => (
            <tspan key={word} x={stepX(i)} y={floor + 15 + line * 15}>{word}</tspan>
          ))}
        </text>
      ))}

      {outcomes.map((o, i) => {
        const choose = () => onChoose?.(o.name);
        const x = endX + 2;
        const cy = labelY[i]!;
        const pill = { x, width: labelW - 4, y: cy - (narrow ? 13 : 20), height: narrow ? 26 : 40 };
        return (
          <g
            key={o.name}
            className={`end${i === selected ? ` on ${o.level ? LEVEL_CLASS[o.level] : ''}` : ''}`}
            role="button"
            tabIndex={0}
            aria-pressed={i === selected}
            aria-label={`${o.name}: ${sum(o.usd)}`}
            onClick={choose}
            onKeyDown={(event: KeyboardEvent) => {
              if (event.key !== 'Enter' && event.key !== ' ') return;
              event.preventDefault();
              choose();
            }}
          >
            {/* Цель нажатия — 44 px, подложка меньше. */}
            <rect className="hit" x={x} width={labelW - 4} y={cy - 22} height={44} />
            <rect className="pill" rx={6} {...pill} />
            <text className={narrow ? 'cash thin' : 'cash'} x={x + 6} y={narrow ? cy : cy - 8} dominantBaseline="central">{sum(o.usd)}</text>
            {/* На узком экране имя не помещается: оно в aria-label, таблице и плитках исходов. */}
            {!narrow && <text className="name" x={x + 6} y={cy + 10} dominantBaseline="central">{o.name}</text>}
          </g>
        );
      })}
    </svg>
  );
}

/** Тот же график таблицей: для скринридера. */
function Table({ data }: { data: ChartData }) {
  const { p0, price } = start(data.candles);
  const first = data.holding === undefined ? 0 : 2;
  return (
    // Прячем обёртку: таблица не сжимается до width: 1px и растягивает страницу на телефоне.
    <div className="sr">
      <table>
        <caption>What if: price after each step and the money you get</caption>
        <thead>
          <tr>
            <th scope="col">Outcome</th>
            {STEPS.slice(first).map((step) => <th key={step} scope="col">{step}</th>)}
            <th scope="col">You get</th>
          </tr>
        </thead>
        <tbody>
          {data.outcomes.map((o) => (
            <tr key={o.name}>
              <th scope="row">{o.name}</th>
              {steps(data.curves, data.amountUsd, o.tokens, p0, data.holding).slice(first).map((p, i) => (
                <td key={STEPS[first + i]}>{p === undefined ? 'no sale' : p === null ? 'unknown' : price(p)}</td>
              ))}
              <td>{sum(o.usd)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Рисует в размере своего блока `.plot`. */
export function WhatIf(data: ChartData) {
  const box = useRef<HTMLDivElement>(null);
  const [{ width, height }, setSize] = useState({ width: 1200, height: 460 });
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const rect = entry?.contentRect;
      if (rect?.width && rect.height) setSize({ width: rect.width, height: rect.height });
    });
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="plot" ref={box}>
      {draw(data, width, height)}
      <Table data={data} />
    </div>
  );
}
