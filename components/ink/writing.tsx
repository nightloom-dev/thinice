'use client';
// Анимация пера (docs/design/MOTION.md). Обёртка раздаёт штрихам внутри себя очередь, рисует их motion.css.
// Штрих — элемент с `data-ink`. У `<path>` нужен `pathLength={1}`, а с классом `ti-stroke` — ещё и масштаб SVG 1:1:
// из-за non-scaling-stroke длина считается в пикселях экрана. Обёртки друг в друга не вкладываем; можно только в ту,
// что сама ещё ждёт (`answer={null}`).
// Штрихи внутри `data-ink-whole` — один жест по частям (цитата по словам): время одного штриха на всех, пауз между ними нет.
// Число в нём — своё время жеста в мс: шестидесяти крестам карты одного штриха мало.
// `data-ink-on` — штрих у линии (`line`): в очереди не стоит, начинается, когда линия нарисована на эту долю, 0–1.
// `dot` — кружки карты, единственная печать, которая появляется по очереди. Все вместе — тоже один жест, и первый.
// `cssMs` — исключение: время штрихов стоит в CSS экрана, очередь не считаем. Так первый экран пишет сам HTML сервера.
// `slide` — блок с одним ребёнком, который выезжает сверху вниз: новость под шапкой. Штрихи внутри него ждут.
import { type ReactNode, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';

type Ink = 'word' | 'strike' | 'ring' | 'line' | 'dot' | 'slide';

const pause = 80;
// Линия графика — остаток от 1,8 с на открытие проверки после зачёркивания, слова и пауз.
const strokeMs = { strike: 200, ring: 300, line: 1000, dot: 1000, slide: 180 };
const wordMs = (text: string) => Math.min(600, Math.max(200, text.trim().length * 35));

/** Раздаёт задержки и длительности, возвращает общее время. Не влезает в бюджет — сжимает всё, вместе с паузами, кроме `afterMs`. */
function plan(root: HTMLElement, budgetMs: number, afterMs: number) {
  const inks = [...root.querySelectorAll<HTMLElement | SVGElement>('[data-ink]')];
  const dots = inks.filter((el) => el.dataset.ink === 'dot').length;
  const all = inks.map((el) => {
    const ink = el.dataset.ink as Ink;
    const whole = ink === 'dot' ? ink : el.closest<HTMLElement>('[data-ink-whole]');
    const own = whole === 'dot' ? 0 : Number(whole?.dataset.inkWhole);
    const ms = own || (ink === 'word' ? wordMs(el.textContent ?? '') : strokeMs[ink]);
    const parts = whole === 'dot' ? dots : whole?.querySelectorAll('[data-ink]').length ?? 1;
    return { el, ink, whole, on: el.dataset.inkOn, order: Number(el.dataset.inkOrder) || 0, at: 0, ms: ms / parts };
  });
  const marks = all.filter(({ on }) => on === undefined);
  marks.sort((a, b) => Number(b.whole === 'dot') - Number(a.whole === 'dot') || a.order - b.order);
  let total = 0;
  marks.forEach((mark, i) => {
    if (i && !(mark.whole && mark.whole === marks[i - 1]!.whole)) total += pause;
    mark.at = total;
    total += mark.ms;
  });
  const line = marks.find(({ ink }) => ink === 'line') ?? { at: 0, ms: 0 };
  for (const mark of all) {
    if (mark.on === undefined) continue;
    mark.at = line.at + Number(mark.on) * line.ms;
    mark.ms = strokeMs.strike;
    total = Math.max(total, mark.at + mark.ms);
  }
  const scale = Math.min(1, budgetMs / total);
  for (const { el, at, ms } of all) {
    el.style.setProperty('--ink-at', `${Math.round(afterMs + at * scale)}ms`);
    el.style.setProperty('--ink-for', `${Math.round(ms * scale)}ms`);
  }
  return afterMs + total * scale;
}

const waiting = new Map<Element, () => void>();
let observer: IntersectionObserver | undefined;
function watch(root: HTMLElement, start: () => void) {
  observer ??= new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) if (isIntersecting) waiting.get(target)?.();
  });
  waiting.set(root, start);
  observer.observe(root);
}
function unwatch(root: HTMLElement) {
  if (waiting.delete(root)) observer?.unobserve(root);
}

/** Один таймер; любое нажатие — конец раньше. Возвращает «отменить». */
function until(ms: number, done: () => void) {
  const end = () => {
    cancel();
    done();
  };
  const cancel = () => {
    clearTimeout(timer);
    document.removeEventListener('pointerdown', end, true);
    document.removeEventListener('keydown', end, true);
  };
  const timer = setTimeout(end, ms);
  document.addEventListener('pointerdown', end, true);
  document.addEventListener('keydown', end, true);
  return cancel;
}

/** Пишет штрихи внутри `root`. Возвращает «дописать мгновенно»: без `data-writing` всё стоит на месте. */
function write(root: HTMLElement, { budgetMs, afterMs, cssMs, whenSeen, onStart, onDone }: {
  budgetMs: number; afterMs: number; cssMs?: number; whenSeen: boolean; onStart: () => void; onDone: () => void;
}) {
  const total = cssMs ?? plan(root, budgetMs, afterMs);
  let cancel = () => {};
  const stop = () => {
    cancel();
    unwatch(root);
    root.removeAttribute('data-writing');
  };
  const start = () => {
    unwatch(root);
    onStart();
    root.setAttribute('data-writing', 'on');
    // Один таймер на обёртку, с запасом: анимация начинается с ближайшего кадра, а не сейчас.
    // Ряд, до которого не долистали, нажатие не трогает: на телефоне с нажатия начинается сама прокрутка.
    cancel = until(total + 100, () => {
      stop();
      onDone();
    });
  };
  // Браузер должен увидеть вид без анимации, иначе на тех же элементах она не начнётся заново.
  void root.offsetWidth;
  if (whenSeen) {
    root.setAttribute('data-writing', 'wait');
    watch(root, start);
  } else start();
  return stop;
}

/** Рисует один штрих сразу, остальное стоит на месте; с `cssMs` его длительность — тоже из CSS экрана. Возвращает «дописать мгновенно». */
function redraw(root: HTMLElement, el: HTMLElement | SVGElement, cssMs?: number) {
  el.style.setProperty('--ink-at', '0ms');
  if (cssMs === undefined) el.style.setProperty('--ink-for', `${strokeMs.strike}ms`);
  // Как в write: вид сменился дважды подряд — второй раз рисуем на том же элементе с начала.
  void root.offsetWidth;
  el.setAttribute('data-ink-now', '');
  const stop = () => {
    clearTimeout(timer);
    el.removeAttribute('data-ink-now');
  };
  const timer = setTimeout(stop, (cssMs ?? strokeMs.strike) + 100);
  return stop;
}

export const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const shown = new Set<string>();
const never = () => () => {};

/** Подсказка «это двигают»: первый раз за сеанс элемент сдвигается влево и вправо (motion.css). */
export function useNudge<T extends HTMLElement>(on: boolean) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!on || !el || shown.has('nudge')) return;
    shown.add('nudge');
    if (reducedMotion()) return;
    el.setAttribute('data-nudge', '');
    until(600, () => el.removeAttribute('data-nudge'));
  }, [on]);
  return ref;
}

export function Writing({ as: As = 'div', answer, still = false, budgetMs = Infinity, afterMs = 0, cssMs, whenSeen = false, onDone, className, children }: {
  as?: 'div' | 'header' | 'span' | 'p' | 'section' | 'ul' | 'li' | 'tbody' | 'tr';
  /** Ключ ответа и части экрана: у двух обёрток ключи разные, иначе вторая сочтёт ответ уже показанным. `null` — ответ ещё в пути. */
  answer: string | null;
  /** Человек тянет: анимаций нет. Кроме одной — у `<Struck live>` сменился вид штриха. */
  still?: boolean;
  budgetMs?: number;
  /** Очередь ждёт столько: сначала дописывает соседняя обёртка. В бюджет не входит. */
  afterMs?: number;
  /** Время штрихам раздал CSS экрана (`--ink-at`, `--ink-for`), всё вместе — столько. Без `whenSeen` пишет с первого кадра, ещё до скрипта. */
  cssMs?: number;
  /** Начать, когда обёртка попала на экран. */
  whenSeen?: boolean;
  /** Всё на месте: дописано, дописано нажатием или писать не пришлось. */
  onDone?: () => void;
  className?: string; children: ReactNode;
}) {
  const root = useRef<HTMLElement>(null);
  const run = useRef<{ answer: string; done: boolean }>(null);
  const live = useRef<{ kind?: string; stop?: () => void }>({});
  // Рисунки внутри меряют свою ширину в layout-эффекте и перерисовываются под неё. Очередь раздаём следующим проходом, уже по
  // готовой раскладке: он идёт в том же кадре.
  const [measured, setMeasured] = useState(false);
  // Слова из HTML сервера уже на экране: спрятать и писать их заново — мигание. Кроме тех, до которых не долистали, и тех, что
  // сервер прислал пишущимися. Своё хранилище отвечает `true` только на сервере и при гидрации.
  const [served] = useState(useSyncExternalStore(never, () => false, () => true));
  const writes = served && cssMs !== undefined && !whenSeen;
  useLayoutEffect(() => {
    const seen = () => !whenSeen || root.current!.getBoundingClientRect().top < window.innerHeight;
    if (served && answer !== null && !writes && seen()) shown.add(answer);
    setMeasured(true);
  }, []);
  // Layout-эффект: готовый ответ не должен мигнуть до начала письма.
  useLayoutEffect(() => {
    // После ожидания ответ — как при монтировании: уже показанный второй раз не пишем.
    if (!measured || answer === null) return void (run.current = null);
    const before = run.current;
    // Недописанное тем же экземпляром пишем снова: Fast Refresh снимает и ставит эффект посреди письма.
    const fresh = before ? before.answer !== answer || !before.done : !shown.has(answer);
    const instant = still || reducedMotion() || (whenSeen && typeof IntersectionObserver === 'undefined') || !root.current!.querySelector('[data-ink]');
    const now = run.current = { answer, done: !fresh || instant };
    const finish = () => {
      now.done = true;
      onDone?.();
    };
    if (now.done) {
      shown.add(answer);
      return finish();
    }
    live.current.stop?.();
    return write(root.current!, { budgetMs, afterMs, cssMs, whenSeen, onStart: () => shown.add(answer), onDone: finish });
    // budgetMs, afterMs, cssMs, whenSeen и onDone читаются на старте: сами по себе они ничего не переписывают.
  }, [answer, still, measured]);
  // После каждого рендера и без снятия: следующий шаг пальца с тем же видом штриха начатое не обрывает.
  useLayoutEffect(() => {
    const el = root.current!.querySelector<SVGElement>('[data-ink-live]');
    const { kind: before, stop } = live.current;
    const kind = live.current.kind = el?.dataset.inkLive;
    if (!el || !before || kind === before) return;
    stop?.();
    if (still && !reducedMotion()) live.current.stop = redraw(root.current!, el, cssMs);
  });
  return <As ref={(el: HTMLElement | null) => { root.current = el; }} className={className} data-writing={writes ? 'on' : undefined}>{children}</As>;
}
