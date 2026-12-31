'use client';
import { useState } from 'react';
import { priceBands, priceDropPct } from '../../lib/curve.ts';
import { CHART_SHORT_HOURS, HOUR_MS, PRICE_BAND_PCT, WEEK_HOURS } from '../../lib/thresholds.ts';
import type { Candle, Curves, LiquidityReport } from '../../src/contracts';
import type { runScenario, ScenarioEvent } from '../token-screen/scenario.ts';
import { utc } from '../ui';
import { byHour, merge, start } from './candles.ts';
import { Tabs } from './forms.tsx';
import { penWidth, printWidth, useFonts, useSize } from './marks.tsx';
import { leader, type Note, placeNotes } from './notes.ts';
import { backText, crossAt, curveDots, curvePath, cx, lossText, pct, penText, type Point, ringAt, sharePct, withShare } from './pen.ts';
import { hours, rulerPath, tagsHeight, TimeTags, type TimeTag } from './time.tsx';

export interface WhatIfChartProps {
  /** undefined: still loading. null or no candles: "Not checked", and prices are percentages. */
  liquidity?: Pick<LiquidityReport, 'candles' | 'entry' | 'stamp'> | null;
  curves?: Curves;
  /** undefined: still loading; null: nothing to calculate from. */
  scenario?: Pick<ReturnType<typeof runScenario>, 'frames' | 'exitUsd' | 'atMost' | 'blocked' | 'soldBefore' | 'stamp'> | null;
  /** The prices of every outcome on the screen: the scale has room for all of them and stays when another one is chosen. */
  range?: number[];
  events?: ScenarioEvent[];
  at?: Record<string, number>;
  sellAt?: number;
  holding?: boolean;
  notSent?: { pen: string; price: number | null };
  bare?: boolean;
  onMove?: (id: string, at: number) => void;
  onDrop?: (id: string) => void;
}

const NOT_CHECKED = 'Not checked';
const WOBBLE = [0, -4, 3, -4, 0, 4, -4, 3, 0, 4, -2, 3];
export const lastStep = WOBBLE.length - 1;

const tagWords: Record<string, string> = { sui: 'SUI', mint: 'mint', freeze: 'block', holder: 'holder' };
const tagOf = (e: ScenarioEvent) => tagWords[e.id] ?? (e.pen.startsWith('the creator') ? 'creator' : e.pen.split(', ').at(-1)!.replace(' wallets', ''));

/**
 * With two groups anything longer than "group 1" leaves no room for the second. Without a share the verb
 * stays, otherwise "390 linked wallets, price −99%" reads as a fact about the wallets.
 */
const caption = (e: ScenarioEvent, drawn: ScenarioEvent[]) => {
  const group = e.pen.match(/\bgroup \d+$/)?.[0];
  const words = group ? `${group} sells` : [e.pen, e.title.match(/\bsells?\b/)?.[0]].filter(Boolean).join(' ');
  if (!e.share) return words;
  if (!e.share.found && drawn.filter((o) => o.kind === 'sell').length < 2) return `${sharePct(e.share.pct)} of supply sells`;
  if (group) return `${e.share.found ? 'found ' : ''}${words} ${sharePct(e.share.pct)}`;
  const linked = (o: ScenarioEvent) => /^\d+ linked/.test(o.title);
  if (!linked(e)) return withShare(words.replace(/^the /, ''), e.share);
  return withShare(drawn.filter(linked).length > 1 ? e.title : e.title.replace(/^\d+ /, ''), e.share);
};
const spoken = (e: ScenarioEvent) => withShare(e.title, e.share, (pct) => `${pct} of supply`);

const wrap = (text: string, width: number, size: number) => penText(text).split(/ (?![\d.]+%)/).reduce((done, word) => {
  const line = `${done.slice(done.lastIndexOf('\n') + 1)} ${word}`;
  return `${done}${penWidth(line, size) > width ? '\n' : ' '}${word}`;
});

/** A bound can be above the previous step's price, but a sale never raises the price. */
export function heightsOf(frames: ReturnType<typeof runScenario>['frames']) {
  const heights: (number | null)[] = [];
  for (const { price: share, atMost } of frames) heights.push(share !== null && atMost ? Math.min(share, heights.at(-1) ?? share) : share);
  return heights;
}

export function WhatIfChart(props: WhatIfChartProps) {
  const [box, width, unsized] = useSize<HTMLDivElement>(1344);
  return <div className={cx('c-day', unsized)} ref={box}><Chart {...props} width={width} /></div>;
}

function Candles({ list, pitch, y }: { list: { x: number; from: number; to: number }[]; pitch: number; y: (price: number) => number }) {
  const width = pitch * 0.567;
  const bodies = (down: boolean) => list.map((c) => (c.to < c.from !== down ? '' :
    `M${c.x.toFixed(1)} ${y(Math.max(c.from, c.to)).toFixed(1)}h${width.toFixed(1)}`
    + `v${Math.max(2, Math.abs(y(c.from) - y(c.to))).toFixed(1)}h${(-width).toFixed(1)}z`)).join('');
  return <><path className="ti-candle" d={bodies(false)} /><path className="ti-candle ti-candle-down" d={bodies(true)} /></>;
}

export function Chart({ liquidity, curves, scenario, range, events = [], at = {}, sellAt = lastStep, holding, notSent, bare, onMove, onDrop, width: W }: WhatIfChartProps & { width: number }) {
  useFonts();
  const [span, setSpan] = useState('short');
  const small = W < 620;
  const nowX = Math.round(W * (small ? 0.31 : 0.549));
  const wide = nowX > 390;

  const known = (liquidity?.candles?.at(-1)?.close ?? 0) > 0 ? liquidity!.candles! : [];
  const { p0, price } = start(known);
  const say = (share: number | null | undefined, atMost?: boolean) => (share == null ? NOT_CHECKED : price(p0 * share, atMost));
  const week = liquidity ? byHour(known, WEEK_HOURS, liquidity.stamp.at) : [];
  const days = Math.round((week.length - 1) / 24);
  const tabs = !bare && wide && days * 24 > CHART_SHORT_HOURS;
  const past = merge(tabs && span === 'long' ? week : week.slice(-CHART_SHORT_HOURS), small ? 9 : W < 1000 ? 18 : 26)
    .map((c) => ({ from: c.open / p0, to: c.close / p0 }));

  const run = notSent ? undefined : scenario;
  const frames = run?.frames ?? [];
  const heights = heightsOf(frames);
  const priceAt = (step: number) => heights[step] ?? null;
  const sale = priceAt(sellAt);
  const told = (step: number) => {
    const { price: share, atMost } = frames[step] ?? {};
    const words = say(share, atMost);
    return !atMost ? words : known.length ? `under ${words}` : `${words} or worse`;
  };
  const drawn = run ? events.filter((e) => at[e.id] !== undefined).sort((a, b) => at[a.id]! - at[b.id]!) : [];
  const own = !!onMove && !!run;
  const tags: TimeTag[] = own ? [
    ...drawn.map((e) => ({ id: e.id, label: tagOf(e), at: at[e.id]!, says: `When: ${e.title}` })),
    { id: 'sell', label: 'You sell', at: sellAt, says: 'When you sell', drop: false },
  ] : [];

  // Counted from `at`, not from the drawn tags: before the curve arrives there are none, and the block must not jump.
  const base = small ? 400 : 450;
  const H = base + (onMove ? tagsHeight(Math.max(2, Object.keys(at).length + 1)) : 0);
  const [axis, bottom] = [H - 45, base - 45];
  const pool = !bare && W >= 1000;
  // Before the first outcomes the scale is unknown, and everything drawn in it would move with the answer. While one more
  // exact quote is awaited there are no outcomes either: the last scale stays.
  const [kept, setKept] = useState(range);
  if (range && range.join() !== kept?.join()) setKept(range);
  const room = range ?? kept;
  const scaled = !!room || !!notSent || scenario !== undefined;
  const bands = pool && curves && scaled ? priceBands(curves, PRICE_BAND_PCT) : [];
  const poolW = pool ? 150 : 0;
  const x0 = nowX + (small ? 16 : 38);
  const step = (W - (poolW || (small ? 18 : 60)) - x0) / lastStep;
  const X = (i: number) => x0 + i * step;

  const seen = [1, notSent?.price ?? 1, ...room ?? [], ...past.flatMap((c) => [c.from, c.to]), ...heights.flatMap((share) => share ?? [])];
  const [hi, low] = [Math.max(...seen), Math.min(...seen)];
  const lo = low < hi * 0.5 ? 0 : low - (hi - low || hi * 0.05) * 0.2;
  const top = hi + (hi - lo) * 0.34;
  const y = (share: number) => 34 + ((top - share) / (top - lo)) * (bottom - 50);

  const spot = (i: number, share: number): Point => [X(i), y(share) + (share > 0 ? WOBBLE[i]! * (small ? 0.6 : 1) : 0)];
  const now: Point = [nowX, y(1)];
  const path = (from: number, to: number) => heights.flatMap((share, i) => (share === null || i < from || i > to ? [] : [spot(i, share)]));
  const line = notSent?.price != null
    ? [now, [X(0.8), y((1 + notSent.price) / 2) - 3] as const, [X(1.6), y(notSent.price)] as const]
    : run ? [now, ...path(0, sellAt)] : [];
  const after = path(sellAt, lastStep);
  const broken = ([...line, ...after].at(-1) ?? now)[1];
  const end: Point = notSent ? [X(1.6), y(notSent.price ?? 1)] : sale === null ? [X(sellAt), broken] : spot(sellAt, sale);
  const parts = line.map((p, i) => (i ? Math.hypot(p[0] - line[i - 1]![0], p[1] - line[i - 1]![1]) : 0));
  const length = parts.reduce((sum, part) => sum + part, 0) || 1;
  const reach = (i: number) => parts.reduce((sum, part, n) => (line[n]![0] <= X(i) ? sum + part : sum), 0) / length;
  const cross: Point | null = notSent ? end : run?.blocked ? [Math.min(end[0] + 24, W - 18), end[1] + 2] : null;
  const ring = run && !cross && sale !== null;

  /** The purchase raised the price only briefly: it is back by the next step. */
  const before = (i: number) => (sellAt < i || drawn.some((e) => at[e.id]! < i) ? priceAt(i - 1) : 1);
  const marks = drawn.map((e) => {
    const [was, is] = [before(at[e.id]!), priceAt(at[e.id]!)];
    const x = X(at[e.id]!) - step * 0.6;
    // More is sold than the curve covers, so there is no height for this step.
    if (was === null || is === null) return { e, x, y: broken, fell: '' };
    // The previous price is itself a bound, so the drop from it is unknown.
    const alone = !frames[at[e.id]! - 1]?.atMost && at[e.id] !== sellAt && drawn.every((o) => o === e || at[o.id] !== at[e.id]);
    const change = lossText(is / was - 1, frames[at[e.id]!]!.atMost);
    return { e, x, y: y(was) + (y(is) - y(was)) * 0.4, fell: e.kind === 'sell' && alone && change !== '0%' ? change : '' };
  });

  const unknown = run?.exitUsd === null ? NOT_CHECKED : '';
  const size = small ? 27 : 36;
  const box = { x0: nowX + 6, x1: W - (poolW ? 158 : 0), y0: small ? 40 : 30, y1: bottom - 4 };
  const sized = (text: string, least = 0) => ({ text, w: Math.max(penWidth(text, size), least), h: size * 0.8 * text.split('\n').length + 4 });
  const note = (id: string, words: string, x: number, yy: number, side: Note['side'], more = ''): Note => ({
    id, x, y: yy, side, ...sized(wrap(words, box.x1 - box.x0, size) + (more && `\n${wrap(more, box.x1 - box.x0, size)}`), printWidth(id === 'sell' ? unknown : '')),
  });
  const back = run && (unknown || backText(run.exitUsd!, run.atMost));
  const sold = run?.blocked ? 'you can’t sell' : `you sell, ${back}`;
  const ink = [line, after, cross || ring ? [[end[0] - 13, end[1]], [(cross ?? end)[0] + 14, end[1]]] satisfies Point[] : []].flatMap((part) => curveDots(part, 6));
  const stems = tags.filter((t) => priceAt(t.at) !== null).flatMap((t) => curveDots([[X(t.at), y(priceAt(t.at)!)], [X(t.at), bottom]], 24));
  // The first notes get the best spots.
  const cause = (m: typeof marks[number]) => Number(!!run?.blocked && m.e.kind === 'block');
  const wanted = (falls: boolean) => (notSent ? [note('sent', notSent.pen, end[0] + 20, end[1], 'right')] : !run ? [] : [
    { ...note('sell', unknown ? 'you sell' : sold, end[0], end[1] - 14, 'over', unknown && ' '), narrow: unknown ? undefined : sized(sold.replace(', ', ',\n')) },
    ...[...marks].sort((a, b) => cause(b) - cause(a)).map(({ e, x, y, fell }) => {
      const words = caption(e, drawn), more = falls && fell ? `price ${fell}` : '';
      const whole = note(e.id, words, x, y, 'right', more);
      return more && words.length < 24 ? whole
        : { ...whole, narrow: sized(wrap(words, Math.min(penWidth(words, size) * 0.6, box.x1 - box.x0), size) + (more && `\n${penText(more)}`)) };
    }),
    ...(holding || priceAt(0) === null ? [] : [note('buy', 'you buy', X(0), spot(0, priceAt(0)!)[1] - 6, 'over')]),
  ]);
  // When space is tight the price lines go first: the price is also in the table.
  const falls = marks.some((m) => m.fell);
  const full = wanted(falls);
  let notes = placeNotes(full, box, ink, stems);
  if (falls && notes.length < full.length) notes = placeNotes(wanted(false), box, ink, stems);

  const reached = (id: string) => reach(id === 'buy' ? 0 : at[id] ?? sellAt);

  const thick = (b: typeof bands[number]) => b.usd / (b.toPct - b.fromPct);
  const most = Math.max(...bands.map(thick));
  const rows = Array.from({ length: Math.max(0, Math.floor((bottom - 64) / 7.5)) }, (_, i) => 60 + i * 7.5).flatMap((yy) => {
    const under = (1 - (top - ((yy - 34) / (bottom - 50)) * (top - lo))) * 100;
    const band = bands.find((b) => under >= b.fromPct && under < b.toPct);
    return band ? [{ y: Math.round(yy) + 0.5, under, w: 24 + (104 * thick(band)) / most }] : [];
  });
  const taken = run && curves && run.soldBefore > 0 ? (priceDropPct(curves, run.soldBefore) ?? Infinity) : 0;
  const bitten = rows.filter((r) => r.under < taken);
  const dumped = Math.max(0, ...drawn.filter((e) => e.kind === 'sell' && at[e.id]! <= sellAt).map((e) => at[e.id]!));

  const gap = small ? 10 : 18;
  const pitch = Math.min(44, (nowX - gap) / past.length);

  const move4h = liquidity?.entry.change4hPct;
  const today = past.length ? `${say(1)} now${move4h == null ? '' : `, ${pct(move4h / 100)} in 4 hours`}`
    : liquidity === undefined ? '' : `Price history: ${NOT_CHECKED}`;
  const label = [
    'What if', ...(today ? [today] : []),
    ...(notSent ? [`The trade was not sent: ${notSent.pen.replaceAll('\n', ' ')}`] : !run ? (run === null ? [`The next 24 hours: ${NOT_CHECKED}`] : []) : [
      ...drawn.map((e) => `After ${hours(at[e.id]!)}: ${spoken(e)}, price ${told(at[e.id]!)}`),
      `After ${hours(sellAt)}: ${sold}, price ${told(sellAt)}`,
    ]),
  ].join('. ');
  const stroke = (d: string, kind = 'pen', on?: number, key?: string) => d
    && <path key={key} className={`ti-stroke ti-stroke-${kind}`} d={d} pathLength={1} data-ink={on === undefined ? 'line' : 'strike'} data-ink-on={on} />;

  return (
    <>
      <div className="ti-chart print-base" style={{ height: H }}>
        <svg viewBox={`0 0 ${W} ${H}`} style={{ height: H }} role="img" aria-label={label}>
          <path className="ti-ink" d={rows.map((r) => `M${(W - r.w).toFixed(1)} ${r.y}H${W}`).join('')} />
          {bitten.length > 1 && stroke(bitten.filter((_, i) => i % 3 === 0).map((r, i) =>
            `${i ? 'L' : 'M'}${(W - r.w - 7 + (i % 2) * 3).toFixed(0)} ${r.y + 9}L${W + 3 - (i % 4)} ${r.y - 6}`).join(''), 'hatch', reach(dumped))}
          {scaled && <Candles list={past.map((c, i) => ({ ...c, x: nowX - gap + 1 - (past.length - i) * pitch }))} pitch={pitch} y={y} />}
          <path className="ti-ink ti-now" d={`M${nowX} 44V${axis}`} />
          {own && <path className="ti-candle" d={rulerPath(nowX, X, lastStep + 1, axis)} />}
          {tags.map((t) => priceAt(t.at) !== null && (
            <path key={t.id} className="ti-ink ti-now" d={`M${X(t.at).toFixed(1)} ${axis - 46}V${(spot(t.at, priceAt(t.at)!)[1] + 9).toFixed(1)}`} />
          ))}
          {stroke(curvePath(line))}
          {stroke(curvePath(after), 'hatch', 1)}
          {cross && stroke(crossAt(Math.round(cross[0]), Math.round(cross[1]), 15), 'pen', 1)}
          {ring && stroke(ringAt(end[0], end[1], 13, 11), 'ring', 1)}
          {!small && notes.map((n) => stroke(leader(n, notes, ink), 'hatch', reached(n.id), n.id))}
        </svg>
        <div className="ti-chart-head" style={{ width: nowX - 18 }}>
          <p>{past.length ? <><b>{say(1)}</b>{today.slice(say(1).length)}</> : today}</p>
          {tabs && (
            <div className="ti-chart-tools">
              <Tabs items={[{ id: 'short', label: `${CHART_SHORT_HOURS / 24} days` }, { id: 'long', label: `${days} days` }]} value={span} onChange={setSpan} label="Price history" />
            </div>
          )}
        </div>
        {rows.length > 0 && <p style={{ right: 0, top: rows[0]!.y - 32 }}>Money in the pool</p>}
        {own && wide && <p className="ti-chart-hint" style={{ right: W - nowX + 34, top: axis + 7 }}>Slide the black tags to change the time</p>}
        {notes.map((n) => (
          <p key={n.id} className="ti-pen pen-note ti-chart-note" style={{ left: n.left, top: n.top, fontSize: size }} data-ink="word" data-ink-on={reached(n.id)} aria-hidden="true">
            {n.text.trimEnd()}{n.id === 'sell' && unknown && <>{'\n'}<span className="print-base" style={{ color: 'var(--ink)' }}>{unknown}</span></>}
          </p>
        ))}
        <TimeTags {...{ tags, axis, step, onDrop }} onMove={onMove ?? (() => {})} x={X} max={lastStep} width={W}
          marks={[[nowX, 'now'], ...(small ? [5, 11] : [2, 5, 8, 11]).map((i) => [X(i), hours(i)] as const)]} />
      </div>
      {run && (
        // On the wrapper, because a table doesn't shrink to 1px and stretches the page on a phone.
        <div className="ti-sr">
          <table>
            <caption>What if: the price after each step</caption>
            <thead><tr><th scope="col">Time</th><th scope="col">What happens</th><th scope="col">Price</th></tr></thead>
            <tbody>
              {frames.map((f) => (
                <tr key={f.step}>
                  <th scope="row">{hours(f.step)}</th>
                  <td>{[
                    ...(f.step === 0 && !holding ? ['you buy'] : []),
                    ...drawn.filter((e) => at[e.id] === f.step).map(spoken),
                    ...(f.step === sellAt ? [sold] : []),
                  ].join(', ')}</td>
                  <td>{told(f.step)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

interface TradeChartProps {
  candles: Candle[];
  at: string;
  symbol: string;
  pen: string;
}

export function TradeChart(props: TradeChartProps) {
  const [box, width] = useSize<HTMLDivElement>(1344);
  return <div className="c-day" ref={box}><TradeDay {...props} width={width} /></div>;
}

export function TradeDay({ candles, at, symbol, pen, width: W }: TradeChartProps & { width: number }) {
  useFonts();
  const small = W < 620;
  const H = small ? 330 : 400;
  const axis = H - 45;

  // Placed by time: the source skips hours without trades.
  const hourOf = (time: string) => Math.floor(Date.parse(time) / HOUR_MS);
  const [first, last, hour] = [candles[0]!, candles.at(-1)!, hourOf(at)];
  const from = Math.min(hourOf(first.at), hour);
  const pitch = Math.min(44, W / (Math.max(hourOf(last.at), hour) - from + 1));
  const X = (time: string) => (hourOf(time) - from) * pitch + 1;
  const half = (pitch * 0.567) / 2;

  const seen = candles.flatMap((c) => [c.open, c.close]);
  const [hi, low] = [Math.max(...seen), Math.min(...seen)];
  const range = hi - low || hi * 0.05 || 1;
  const [lo, top] = [low - range * 0.15, hi + range * 0.28];
  const y = (price: number) => 20 + ((top - price) / (top - lo)) * (axis - 30);

  // No candle in the trade's hour: use the price that held before it.
  const near = candles.findLast((c) => hourOf(c.at) <= hour);
  const held = near?.close ?? first.open;
  const [a, b] = [y(near && hourOf(near.at) === hour ? near.open : held), y(held)];
  const [x, mid, rx, ry] = [X(at) + half, (a + b) / 2, Math.max(13, half + 9), Math.abs(a - b) / 2 + 16];

  const size = small ? 27 : 36;
  const text = penText(pen);
  const ink = [[[x - rx, mid], [x + rx, mid]] satisfies Point[], ...candles.map((c): Point[] => [[X(c.at) + half, y(c.open)], [X(c.at) + half, y(c.close)]])]
    .flatMap((body) => curveDots(body, 12));
  const notes = placeNotes([{ id: 'trade', text, x, y: mid - ry, w: penWidth(text, size), h: size * 0.8 + 4, side: 'over' }],
    { x0: Math.max(0, x - penWidth(text, size)), x1: Math.min(W, x + penWidth(text, size)), y0: 4, y1: axis - 4 }, ink, []);

  const { price } = start(candles);
  const day = (time: string) => time.slice(0, 10);
  const marks = [[x, `${at.slice(11, 16)} UTC`], [0, day(first.at)], [X(last.at) + half, day(last.at)]] as const;
  return (
    <div className="ti-chart print-base" style={{ height: H }}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ height: H }} role="img"
        aria-label={`${symbol} by the hour, ${utc(first.at)} to ${utc(last.at)}: price ${price(first.open)}, then ${price(last.close)}. ${pen}, ${utc(at)}`}>
        <Candles list={candles.map((c) => ({ x: X(c.at), from: c.open, to: c.close }))} pitch={pitch} y={y} />
        <path className="ti-stroke ti-stroke-ring" d={ringAt(x, mid, rx, ry)} />
        <path className="ti-stroke ti-stroke-hatch" d={notes.map((n) => leader(n.top + n.h / 2 > mid ? { ...n, y: mid + ry } : n, [], [], 20)).join('')} />
      </svg>
      {notes.map((n) => (
        <p key={n.id} className="ti-pen pen-note ti-chart-note" style={{ left: n.left, top: n.top, fontSize: size }} aria-hidden="true">{n.text}</p>
      ))}
      <TimeTags tags={[]} onMove={() => {}} axis={axis} x={() => 0} step={pitch} max={0} width={W}
        marks={day(first.at) === day(last.at) ? marks.slice(0, 2) : marks} />
    </div>
  );
}
