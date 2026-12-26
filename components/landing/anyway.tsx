'use client';
// «Buy it anyway» (docs/design/DESIGN.md «Лендинг `/`»): деньги идут к покупке за прокруткой или за бегунком, у конца цена прыгает
// выше лимита, тот же штрих заворачивается и зачёркивает заголовок. Всё, что видно, — функция одного числа: доли пути денег.
import './anyway.css';
import { type KeyboardEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { SLIPPAGE_PCT } from '../../lib/thresholds.ts';
import { Pen } from '../ink/marks';
import { curveDots, type Point, usd } from '../ink/pen.ts';
import { track } from '../ink/ruler';
import { high, useAnew, useScroll } from '../ink/scroll';
import { reducedMotion } from '../ink/writing';
import { Raised } from './fall';
import { coins, putUsd } from './model.ts';

/** Пример, а не запись рынка: на экране подписан «Example». */
const jumpPct = 6;
/** Цена по дороге: доля пути и доля лимита. */
const price: Point[] = [[0, 0], [0.1, 0.24], [0.21, -0.14], [0.33, 0.3], [0.46, 0], [0.6, 0.42], [0.75, 0.1], [0.9, 0.55], [1, 1]];
/** Что пишет перо на каждой попытке и во сколько раз слово мельче первого: длинное встаёт на то же место. */
const answers = [['cancelled', 1], ['cancelled again', 0.6], ['still no', 1]] as const;
const keys: Record<string, number> = { ArrowRight: 0.1, ArrowUp: 0.1, ArrowLeft: -0.1, ArrowDown: -0.1 };
const clamp = (share: number) => Math.min(1, Math.max(0, share));

/** Размеры в пикселях: график, заголовок (ширина и высота), на сколько заголовок выше графика, поле линейки до начала оси. */
interface Size { width: number; height: number; head: number; line: number; up: number; pad: number }
/** Окно 1200×800. Сервер своего размера не знает: рисует такой и растягивает его под место. */
const guess: Size = { width: 1120, height: 216, head: 933, line: 122, up: 158, pad: 33 };
const narrow = ({ width }: Size) => width <= 660;

/** Два штриха одной руки в координатах графика: цена до лимита и прыжок, который кончается на заголовке. */
export function strokes(size: Size) {
  const { width, height, head, line, up, pad } = size, small = narrow(size);
  const base = height - 12, unit = (base - (small ? 34 : 52)) / jumpPct, run = width - 2 * pad, y = (pct: number) => base - pct * unit;
  // Линия идёт ровно над деньгами, поэтому до конца оси они не доходят: прыжок встаёт справа от заголовка.
  const stop = Math.min(0.98, (head + (small ? 14 : 44) - pad) / run), turn = pad + stop * run, limit = y(SLIPPAGE_PCT);
  const dots = curveDots(price.map(([t, share]): Point => [pad + t * stop * run, y(share * SLIPPAGE_PCT)]), 6);
  let length = 0;
  const way = dots.map(([x, at], i) => ({ x, long: length += i && Math.hypot(x - dots[i - 1]![0], at - dots[i - 1]![1]) }));
  const f = (...n: number[]) => n.map((v) => v.toFixed(1)).join(' ');
  const side = turn + (small ? 5 : 14), over = line * 0.47 - up, bend = line * 0.14, on = (share: number) => line * share - up;
  return {
    stop, turn, limit, length,
    /** Сколько линии нарисовано, когда деньги прошли долю `at`. */
    drawn: (at: number) => way.find(({ x }) => x >= pad + at * stop * run)?.long ?? length,
    price: `M${dots.map((dot) => f(...dot)).join('L')}`,
    jump: `M${f(turn, limit)}L${f(side, over + bend)}Q${f(side, over, side - bend * 0.9, over)}C${f(head * 0.52, on(0.6), head * 0.24, on(0.57), head * -0.025, on(0.66))}`,
  };
}

export function Anyway() {
  const root = useRef<HTMLDivElement>(null), head = useRef<HTMLHeadingElement>(null), chart = useRef<HTMLDivElement>(null);
  const ruler = useRef<HTMLDivElement>(null), word = useRef<HTMLParagraphElement>(null);
  const hand = useRef<number>(null);              // доля пути под пальцем; null — ведёт прокрутка
  const settled = useRef(false);                  // отменил сам человек: так и остаётся, пока раздел не уйдёт вниз за край
  const press = useRef<'down' | 'done'>(null);    // «done» — отменилось, а палец ещё не подняли: новая попытка — с нового нажатия
  const [size, setSize] = useState(guess);
  const [at, setAt] = useState<number>();         // доля пути денег до лимита; нет — HTML сервера, всё уже случилось
  const [tries, setTries] = useState(0);
  const [mine, setMine] = useState(false);        // отменил человек, а не прокрутка: только об этом слышит диктор
  const [fly, setFly] = useState(false);          // бирка вылетает из начала к линии (motion.css): под пальцем — никогда
  const lines = useMemo(() => strokes(size), [size]);
  const out = at === undefined || at === 1, along = out ? 0 : at;
  const [says, scale] = answers[Math.min(Math.max(tries, 1), answers.length) - 1]!;
  useAnew(word, says);

  useLayoutEffect(() => {
    const measure = () => {
      const box = chart.current!.getBoundingClientRect(), title = head.current!.getBoundingClientRect();
      setSize({ width: box.width, height: box.height, head: title.width, line: title.height, up: box.top - title.top, pad: ruler.current!.getBoundingClientRect().height * 22 / 70 });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(chart.current!);
    observer.observe(head.current!);
    return () => observer.disconnect();
  }, []);

  const ask = useScroll(() => {
    const tall = high(), part = root.current!.getBoundingClientRect(), { top, height } = ruler.current!.getBoundingClientRect(), axis = top + height * 50 / 70;
    // Деньги выходят, когда линейка показалась внизу окна, и доходят до лимита, когда раздел встал в окно целиком.
    const from = tall * 0.98, rest = Math.max(tall * 0.04, Math.min(tall * 0.97 - part.height, tall * (narrow(size) ? 0.24 : 0.13)));
    const to = Math.min(axis - part.top + rest, from - tall * 0.22), scrolled = reducedMotion() ? 1 : clamp((from - axis) / (from - to));
    if (!scrolled) settled.current = false;
    const next = hand.current ?? (settled.current ? 1 : scrolled), led = hand.current !== null, sent = next === 1 && led;
    if (sent) {
      hand.current = null;
      settled.current = true;
    }
    if (next === at && !sent) return;
    // Сразу, а не следующей задачей React: иначе линия отстаёт от прокрутки ещё на кадр.
    flushSync(() => {
      setAt(next);
      setMine(sent);
      setFly((was) => !led && next < 1 && (out || was));
      if (sent) setTries((n) => n + 1);
    });
  });

  const push = (to: number) => {
    if (press.current === 'done') return;
    hand.current = clamp(to);
    settled.current = false;
    if (press.current && hand.current === 1) press.current = 'done';
    ask();
  };
  /** Отпустили на полпути — покупка доходит до конца сама. Ушли с бегунка или листают страницу — снова ведёт прокрутка. */
  const free = (sent: boolean) => {
    press.current = null;
    if (hand.current === null) return;
    hand.current = sent ? 1 : null;
    ask();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    press.current ??= 'down';
    const by = keys[event.key];
    if (!by) return;   // Home, End и Page Up — браузер, через onChange
    event.preventDefault();
    const now = hand.current ?? along, next = clamp(Math.round((now + by) * 1000) / 1000);
    if (next !== now) push(next);
  };

  const percent = (part: number, whole: number) => `${((part / whole) * 100).toFixed(2)}%`;
  // Растянутый рисунок сервера: без этого растянулась бы и толщина.
  const effect = size === guess ? 'non-scaling-stroke' : undefined;
  return (
    <section className="anyway">
      <div ref={root} data-both={at === undefined ? undefined : out ? 'on' : 'off'}>
        <h2 className="big" ref={head}>Buy it anyway</h2>
        <div className="anyway-chart" ref={chart}>
          <svg viewBox={`0 0 ${size.width} ${size.height}`} preserveAspectRatio="none" aria-hidden="true">
            <path className="ti-ink" d={`M0 ${lines.limit.toFixed(1)}H${size.width}`} />
            <path className="price" d={lines.price} vectorEffect={effect}
              style={at === undefined ? undefined : { strokeDasharray: `${lines.drawn(at).toFixed(1)} ${lines.length.toFixed(1)}`, visibility: at ? undefined : 'hidden' }} />
            <path className="jump" d={lines.jump} vectorEffect={effect} pathLength={1} data-ink="line" />
          </svg>
          <p className="print-lead" style={{ bottom: percent(size.height - lines.limit, size.height) }}>Your limit, {SLIPPAGE_PCT}%</p>
          <p className="jumped" style={{ right: percent(size.width - lines.turn, size.width) }}><Pen>{`+${jumpPct}%`}</Pen> <span className="print-text">Example</span></p>
        </div>
        <div className="anyway-ruler" ref={ruler} data-fly={fly || undefined}>
          <div className="ti-ruler">
            {track(along * lines.stop, usd(putUsd), <path className="ti-candle" d="M0 50H956M0 50v-26M956 50v-26" />, {
              min: 0, max: 1000, step: 1, value: Math.round(along * lines.stop * 1000),
              'aria-label': `Push ${usd(putUsd)} into ${coins[0]!.token.rights.token.symbol}`, 'aria-valuetext': `${Math.round(along * 100)}% of the way`,
              onChange: (event) => push(Number(event.target.value) / 1000 / lines.stop),
              onPointerDown: ({ currentTarget, pointerId }) => {
                press.current = 'down';
                currentTarget.setPointerCapture(pointerId);
              },
              onPointerUp: () => free(true), onPointerCancel: () => free(false), onBlur: () => free(false),
              onKeyDown, onKeyUp: () => { press.current = null; },
            })}
          </div>
        </div>
        <div className="anyway-says">
          <p className="phrase">{coins[0]!.token.rights.token.symbol}</p>
          <p className="no" ref={word}><Pen style={{ fontSize: `${scale}em` }}>{says}</Pen></p>
          <p className="kept"><Pen>you keep <Raised>{usd(putUsd)}</Raised></Pen></p>
        </div>
        <p className="print-lead shield">The shield cancels the whole trade if the price moves more than {SLIPPAGE_PCT}%. Your money stays in your wallet, only the network fee is charged.</p>
        <p className="ti-sr" aria-live="polite">
          {mine && <span key={tries}>Cancelled. The price jumped {jumpPct}% and your limit is {SLIPPAGE_PCT}%. You keep {usd(putUsd)}.</span>}
        </p>
      </div>
    </section>
  );
}
