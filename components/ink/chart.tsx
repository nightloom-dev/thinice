'use client';
// График «что если» (ADR-0031): слева от «сейчас» настоящие свечи печатью, справа пером цена по 12 шагам сценария.
// Только рисует: цены по шагам и сумма — готовые из runScenario(). Перо — только посчитанное, нет данных — «Not checked».
// Здесь же `TradeChart` — свечи вокруг прошлой сделки (ADR-0032).
import { useState } from 'react';
import { priceBands, priceDropPct } from '../../lib/curve.ts';
import { CHART_SHORT_HOURS, HOUR_MS, PRICE_BAND_PCT, WEEK_HOURS } from '../../lib/thresholds.ts';
import type { Candle, Curves, LiquidityReport } from '../../src/contracts';
import type { runScenario, ScenarioEvent } from '../token-screen/scenario.ts';
import { utc } from '../ui';
import { merge, recent, start } from './candles.ts';
import { Tabs } from './forms.tsx';
import { penWidth, printWidth, useFonts, useSize } from './marks.tsx';
import { leader, type Note, placeNotes } from './notes.ts';
import { backText, crossAt, curveDots, curvePath, cx, lossText, pct, penText, type Point, ringAt, sharePct, withShare } from './pen.ts';
import { hours, rulerPath, tagsHeight, TimeTags, type TimeTag } from './time.tsx';

export interface WhatIfChartProps {
  /** undefined — ещё в пути: слева пусто. null (отказ) или нет свечей — «Not checked», справа проценты от цены «сейчас». */
  liquidity?: Pick<LiquidityReport, 'candles' | 'entry' | 'stamp'> | null;
  /** Глубина пула. */
  curves?: Curves;
  /** undefined — ещё в пути, null — посчитать не из чего. Место занято, справа пусто. */
  scenario?: Pick<ReturnType<typeof runScenario>, 'frames' | 'exitUsd' | 'atMost' | 'blocked' | 'soldBefore' | 'stamp'> | null;
  /** События и их шаги — те же, что ушли в runScenario(). События без шага на графике нет. */
  events?: ScenarioEvent[];
  at?: Record<string, number>;
  sellAt?: number;
  /** Монеты уже на руках: покупки в сценарии нет. */
  holding?: boolean;
  /** Сделка не отправлена: крест на цене, которая помешала (доля от цены «сейчас»), и слова пером. */
  notSent?: { pen: string; price: number | null };
  /** Только свечи и линия: без вкладок и столбца пула. */
  bare?: boolean;
  /** Свой сценарий: линейка и чёрные метки. `id` — событие или «sell». */
  onMove?: (id: string, at: number) => void;
  onDrop?: (id: string) => void;
}

const NOT_CHECKED = 'Not checked';
/** Рука: дрожание линии постоянное, при перерисовке она не скачет. */
const WOBBLE = [0, -4, 3, -4, 0, 4, -4, 3, 0, 4, -2, 3];
/** Последний шаг графика; на нём продаёшь ты, если шаг не выбран. */
export const lastStep = WOBBLE.length - 1;

/** Одно-два слова на чёрную метку: целиком событие названо в списке и для чтения с экрана. */
const tagWords: Record<string, string> = { sui: 'SUI', mint: 'mint', freeze: 'block', holder: 'holder' };
const tagOf = (e: ScenarioEvent) => tagWords[e.id] ?? (e.pen.startsWith('the creator') ? 'creator' : e.pen.split(', ').at(-1)!.replace(' wallets', ''));

/**
 * Подпись события: сколько выпуска продают. Продавцов несколько — каждый назван; число кошельков — только рядом с другой
 * группой. Кошельков поровну — только номер группы, «found group 2 sells 6.66%»: длиннее — второй группе не хватает места.
 * Доли нет — кто и что делает: без глагола «390 linked wallets, price −99%» читалось как факт о кошельках.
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
/** Событие вслух и в таблице: и кто, и сколько выпуска. */
const spoken = (e: ScenarioEvent) => withShare(e.title, e.share, (pct) => `${pct} of supply`);

/** Подпись пером, разбитая на строки не шире `width`. Процент остаётся в строке со своим словом: «sells 6.66%». */
const wrap = (text: string, width: number, size: number) => penText(text).split(/ (?![\d.]+%)/).reduce((done, word) => {
  const line = `${done.slice(done.lastIndexOf('\n') + 1)} ${word}`;
  return `${done}${penWidth(line, size) > width ? '\n' : ' '}${word}`;
});

/** Сколько дней истории есть на самом деле, до ближайшего целого: у молодого пула недели нет. */
const daysOf = (candles: Candle[]) =>
  candles.length ? Math.round((Date.parse(candles.at(-1)!.at) - Date.parse(candles[0]!.at)) / HOUR_MS / 24) : 0;

export function WhatIfChart(props: WhatIfChartProps) {
  const [box, width, unsized] = useSize<HTMLDivElement>(1344);
  return <div className={cx('c-day', unsized)} ref={box}><Chart {...props} width={width} /></div>;
}

/** Тела свечей: растущие белые, падающие чёрные. `x` — левый край, `pitch` — место под одну свечу. */
function Candles({ list, pitch, y }: { list: { x: number; from: number; to: number }[]; pitch: number; y: (price: number) => number }) {
  const width = pitch * 0.567;
  const bodies = (down: boolean) => list.map((c) => (c.to < c.from !== down ? '' :
    `M${c.x.toFixed(1)} ${y(Math.max(c.from, c.to)).toFixed(1)}h${width.toFixed(1)}`
    + `v${Math.max(2, Math.abs(y(c.from) - y(c.to))).toFixed(1)}h${(-width).toFixed(1)}z`)).join('');
  return <><path className="ti-candle" d={bodies(false)} /><path className="ti-candle ti-candle-down" d={bodies(true)} /></>;
}

/** График в известной ширине: всё считается в настоящих пикселях. */
export function Chart({ liquidity, curves, scenario, events = [], at = {}, sellAt = lastStep, holding, notSent, bare, onMove, onDrop, width: W }: WhatIfChartProps & { width: number }) {
  useFonts();
  const [span, setSpan] = useState('short');
  const small = W < 620;
  const nowX = Math.round(W * (small ? 0.31 : 0.549));
  const wide = nowX > 390;                          // над свечами есть место вкладкам, под ними — подсказке

  // Слева. Цены — доли от цены «сейчас», как и в frames.
  const known = (liquidity?.candles?.at(-1)?.close ?? 0) > 0 ? liquidity!.candles! : [];
  const { p0, price } = start(known);
  const say = (share: number | null | undefined, atMost?: boolean) => (share == null ? NOT_CHECKED : price(p0 * share, atMost));
  const week = recent(known, WEEK_HOURS);
  const days = daysOf(week);
  const tabs = !bare && wide && days * 24 > CHART_SHORT_HOURS;
  const past = merge(tabs && span === 'long' ? week : recent(known, CHART_SHORT_HOURS), small ? 9 : W < 1000 ? 18 : 26)
    .map((c) => ({ from: c.open / p0, to: c.close / p0 }));

  // Справа. Шага без цены на линии нет: продавец есть, а сколько у него монет, неизвестно.
  const run = notSent ? undefined : scenario;
  const frames = run?.frames ?? [];
  // Предел за сеткой бывает выше цены шагом раньше, а продажа цену не поднимает: линия остаётся на прежней высоте.
  const heights: (number | null)[] = [];
  for (const { price: share, atMost } of frames) heights.push(share !== null && atMost ? Math.min(share, heights.at(-1) ?? share) : share);
  /** Цена для рисунка. Словами её говорит `told`: там сам предел. */
  const priceAt = (step: number) => heights[step] ?? null;
  const sale = priceAt(sellAt);
  /** Цена словами; за краем сетки она — предел: «under $0.0002», а в процентах — «−41.6% or worse». */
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

  // Свой сценарий добавляет место под метки ниже графика: масштаб цены от этого не меняется. Место считаем по `at`, а не
  // по нарисованным меткам: до ответа кривой и после отказа в сделке меток нет, а блок прыгать не должен.
  const base = small ? 400 : 450;
  const H = base + (onMove ? tagsHeight(Math.max(2, Object.keys(at).length + 1)) : 0);
  const [axis, bottom] = [H - 45, base - 45];
  const pool = !bare && W >= 1000;
  const bands = pool && curves ? priceBands(curves, PRICE_BAND_PCT) : [];
  const poolW = pool ? 150 : 0;                    // место занято и до ответа кривой
  const x0 = nowX + (small ? 16 : 38);
  const step = (W - (poolW || (small ? 18 : 60)) - x0) / lastStep;
  const X = (i: number) => x0 + i * step;

  const seen = [1, notSent?.price ?? 1, ...past.flatMap((c) => [c.from, c.to]), ...heights.flatMap((share) => share ?? [])];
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
  const after = path(sellAt, lastStep);             // после твоей продажи — уже не твои деньги, линия тоньше
  const broken = ([...line, ...after].at(-1) ?? now)[1];   // высота, на которой линия обрывается
  const end: Point = notSent ? [X(1.6), y(notSent.price ?? 1)] : sale === null ? [X(sellAt), broken] : spot(sellAt, sale);
  // Внутри `Writing` линию ведёт перо, а подписи и штрихи появляются, когда она до них дошла.
  const parts = line.map((p, i) => (i ? Math.hypot(p[0] - line[i - 1]![0], p[1] - line[i - 1]![1]) : 0));
  const length = parts.reduce((sum, part) => sum + part, 0) || 1;
  /** Какая доля линии нарисована к этому шагу. */
  const reach = (i: number) => parts.reduce((sum, part, n) => (line[n]![0] <= X(i) ? sum + part : sum), 0) / length;
  const cross: Point | null = notSent ? end : run?.blocked ? [Math.min(end[0] + 24, W - 18), end[1] + 2] : null;
  const ring = run && !cross && sale !== null;

  /** Цена прямо перед шагом. Покупка на первом шаге подняла её ненадолго: к следующему она вернулась. */
  const before = (i: number) => (sellAt < i || drawn.some((e) => at[e.id]! < i) ? priceAt(i - 1) : 1);
  const marks = drawn.map((e) => {
    const [was, is] = [before(at[e.id]!), priceAt(at[e.id]!)];
    const x = X(at[e.id]!) - step * 0.6;
    // Продают больше, чем видит кривая: событие подписано там, где линия оборвалась.
    if (was === null || is === null) return { e, x, y: broken, fell: '' };
    // Цена до шага сама предел — на сколько процентов упала от неё, сказать нельзя.
    const alone = !frames[at[e.id]! - 1]?.atMost && at[e.id] !== sellAt && drawn.every((o) => o === e || at[o.id] !== at[e.id]);
    const change = lossText(is / was - 1, frames[at[e.id]!]!.atMost);
    return { e, x, y: y(was) + (y(is) - y(was)) * 0.4, fell: e.kind === 'sell' && alone && change !== '0%' ? change : '' };
  });

  const unknown = run?.exitUsd === null ? NOT_CHECKED : '';       // не посчитали — печатью: перо только для своих чисел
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
  // Важное первым: ему достаётся лучшее место. Почему продать нельзя — сразу после своей продажи.
  const cause = (m: typeof marks[number]) => Number(!!run?.blocked && m.e.kind === 'block');
  const wanted = (falls: boolean) => (notSent ? [note('sent', notSent.pen, end[0] + 20, end[1], 'right')] : !run ? [] : [
    // Цена упала незадолго до продажи: между линией и краем целой строке тесно, а в две она у своей точки.
    { ...note('sell', unknown ? 'you sell' : sold, end[0], end[1] - 14, 'over', unknown && ' '), narrow: unknown ? undefined : sized(sold.replace(', ', ',\n')) },
    ...[...marks].sort((a, b) => cause(b) - cause(a)).map(({ e, x, y, fell }) => {
      const words = caption(e, drawn), more = falls && fell ? `price ${fell}` : '';
      const whole = note(e.id, words, x, y, 'right', more);
      // Длинной строке рядом с другими подписями хватает места только в две; короткая с ценой — уже две.
      return more && words.length < 24 ? whole
        : { ...whole, narrow: sized(wrap(words, Math.min(penWidth(words, size) * 0.6, box.x1 - box.x0), size) + (more && `\n${penText(more)}`)) };
    }),
    ...(holding || priceAt(0) === null ? [] : [note('buy', 'you buy', X(0), spot(0, priceAt(0)!)[1] - 6, 'over')]),
  ]);
  // Тесно — сначала уходят вторые строки «price −17%»: цена есть в таблице, а событие без подписи не узнать.
  const falls = marks.some((m) => m.fell);
  const full = wanted(falls);
  let notes = placeNotes(full, box, ink, stems);
  if (falls && notes.length < full.length) notes = placeNotes(wanted(false), box, ink, stems);

  const reached = (id: string) => reach(id === 'buy' ? 0 : at[id] ?? sellAt);

  // Глубина пула: чем длиннее печатная строка, тем больше денег стоит у этой цены. Кривая знает только цены ниже нынешней.
  const thick = (b: typeof bands[number]) => b.usd / (b.toPct - b.fromPct);
  const most = Math.max(...bands.map(thick));
  const rows = Array.from({ length: Math.max(0, Math.floor((bottom - 64) / 7.5)) }, (_, i) => 60 + i * 7.5).flatMap((yy) => {
    const under = (1 - (top - ((yy - 34) / (bottom - 50)) * (top - lo))) * 100;
    const band = bands.find((b) => under >= b.fromPct && under < b.toPct);
    return band ? [{ y: Math.round(yy) + 0.5, under, w: 24 + (104 * thick(band)) / most }] : [];
  });
  // Сколько из этого заберут те, кто продаёт раньше тебя. Неизвестно сколько — не штрихуем.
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
          <Candles list={past.map((c, i) => ({ ...c, x: nowX - gap + 1 - (past.length - i) * pitch }))} pitch={pitch} y={y} />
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
        {/* Рядом с ценой вкладкам тесно — они уходят на вторую строку: свечи начинаются ниже неё при любой высоте графика. */}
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
        {/* Подписи повторяют aria-label и таблицу: вслух — один раз. */}
        {notes.map((n) => (
          <p key={n.id} className="ti-pen pen-note ti-chart-note" style={{ left: n.left, top: n.top, fontSize: size }} data-ink="word" data-ink-on={reached(n.id)} aria-hidden="true">
            {n.text.trimEnd()}{n.id === 'sell' && unknown && <>{'\n'}<span className="print-base" style={{ color: 'var(--ink)' }}>{unknown}</span></>}
          </p>
        ))}
        <TimeTags {...{ tags, axis, step, onDrop }} onMove={onMove ?? (() => {})} x={X} max={lastStep} width={W}
          marks={[[nowX, 'now'], ...(small ? [5, 11] : [2, 5, 8, 11]).map((i) => [X(i), hours(i)] as const)]} />
      </div>
      {run && (
        // Прячем обёртку: сама таблица не сжимается до 1px и растягивает страницу на телефоне.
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
  /** Часовые свечи вокруг сделки, старые впереди, хотя бы одна. */
  candles: Candle[];
  /** Время сделки. */
  at: string;
  symbol: string;
  /** Что случилось, пером: «you bought, $500». */
  pen: string;
}

/** Прошлая сделка: часы вокруг неё, час сделки в кольце. */
export function TradeChart(props: TradeChartProps) {
  const [box, width] = useSize<HTMLDivElement>(1344);
  return <div className="c-day" ref={box}><TradeDay {...props} width={width} /></div>;
}

/** То же в известной ширине. */
export function TradeDay({ candles, at, symbol, pen, width: W }: TradeChartProps & { width: number }) {
  useFonts();
  const small = W < 620;
  const H = small ? 330 : 400;
  const axis = H - 45;

  // Место свечи — по времени: часы без сделок источник пропускает, на графике они пустые.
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

  // В час сделки свечи нет — кольцо на цене, которая держалась до него.
  const near = candles.findLast((c) => hourOf(c.at) <= hour);
  const held = near?.close ?? first.open;
  const [a, b] = [y(near && hourOf(near.at) === hour ? near.open : held), y(held)];
  const [x, mid, rx, ry] = [X(at) + half, (a + b) / 2, Math.max(13, half + 9), Math.abs(a - b) / 2 + 16];

  const size = small ? 27 : 36;
  const text = penText(pen);
  const ink = [[[x - rx, mid], [x + rx, mid]] satisfies Point[], ...candles.map((c): Point[] => [[X(c.at) + half, y(c.open)], [X(c.at) + half, y(c.close)]])]
    .flatMap((body) => curveDots(body, 12));
  const notes = placeNotes([{ id: 'trade', text, x, y: mid - ry, w: penWidth(text, size), h: size * 0.8 + 4, side: 'over' }],
    // Подпись — только над кольцом или под ним: столбец часа сделки свободен, и штрих в нём чужих свечей не касается.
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
        {/* Штриха нет, только когда подпись вплотную к кольцу. Подпись снизу — ведём к низу кольца. */}
        <path className="ti-stroke ti-stroke-hatch" d={notes.map((n) => leader(n.top + n.h / 2 > mid ? { ...n, y: mid + ry } : n, [], [], 20)).join('')} />
      </svg>
      {/* Подпись повторяет aria-label: вслух — один раз. */}
      {notes.map((n) => (
        <p key={n.id} className="ti-pen pen-note ti-chart-note" style={{ left: n.left, top: n.top, fontSize: size }} aria-hidden="true">{n.text}</p>
      ))}
      {/* Меток нет, только подписи под осью. Весь график в одном дне — дата одна. */}
      <TimeTags tags={[]} onMove={() => {}} axis={axis} x={() => 0} step={pitch} max={0} width={W}
        marks={day(first.at) === day(last.at) ? marks.slice(0, 2) : marks} />
    </div>
  );
}
