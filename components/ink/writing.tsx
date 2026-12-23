'use client';
// Анимация пера (docs/design/MOTION.md). Обёртка раздаёт штрихам внутри себя очередь, рисует их motion.css.
// Штрих — элемент с `data-ink`. У `<path>` нужен `pathLength={1}`, а с классом `ti-stroke` — ещё и масштаб SVG 1:1:
// из-за non-scaling-stroke длина считается в пикселях экрана. Обёртки друг в друга не вкладываем.
// Штрихи внутри `data-ink-whole` — один жест по частям (цитата по словам): время одного штриха на всех, пауз между ними нет.
// `dot` — кружки карты, единственная печать, которая появляется по очереди. Все вместе — тоже один жест, и первый.
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';

type Ink = 'word' | 'strike' | 'ring' | 'line' | 'dot';

const pause = 80;
// Линия графика — остаток от 1,8 с на открытие проверки после зачёркивания, слова и пауз.
const strokeMs = { strike: 200, ring: 300, line: 1000, dot: 1000 };
const wordMs = (text: string) => Math.min(600, Math.max(200, text.trim().length * 35));

/** Раздаёт задержки и длительности, возвращает общее время. Не влезает в бюджет — сжимает всё, вместе с паузами. */
function plan(root: HTMLElement, budgetMs: number) {
  const inks = [...root.querySelectorAll<HTMLElement | SVGElement>('[data-ink]')];
  const dots = inks.filter((el) => el.dataset.ink === 'dot').length;
  const marks = inks.map((el) => {
    const ink = el.dataset.ink as Ink;
    const whole = ink === 'dot' ? ink : el.closest('[data-ink-whole]');
    const ms = ink === 'word' ? wordMs(el.textContent ?? '') : strokeMs[ink];
    const parts = whole === 'dot' ? dots : whole?.querySelectorAll('[data-ink]').length ?? 1;
    return { el, whole, order: Number(el.dataset.inkOrder) || 0, at: 0, ms: ms / parts };
  });
  marks.sort((a, b) => Number(b.whole === 'dot') - Number(a.whole === 'dot') || a.order - b.order);
  let total = 0;
  marks.forEach((mark, i) => {
    if (i && !(mark.whole && mark.whole === marks[i - 1]!.whole)) total += pause;
    mark.at = total;
    total += mark.ms;
  });
  const scale = Math.min(1, budgetMs / total);
  for (const { el, at, ms } of marks) {
    el.style.setProperty('--ink-at', `${Math.round(at * scale)}ms`);
    el.style.setProperty('--ink-for', `${Math.round(ms * scale)}ms`);
  }
  return total * scale;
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

/** Пишет штрихи внутри `root`. Возвращает «дописать мгновенно»: без `data-writing` всё стоит на месте. */
function write(root: HTMLElement, { budgetMs, whenSeen, onStart, onDone }: {
  budgetMs: number; whenSeen: boolean; onStart: () => void; onDone: () => void;
}) {
  const total = plan(root, budgetMs);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    clearTimeout(timer);
    unwatch(root);
    document.removeEventListener('pointerdown', finish, true);
    document.removeEventListener('keydown', finish, true);
    root.removeAttribute('data-writing');
  };
  const finish = () => {
    stop();
    onDone();
  };
  const start = () => {
    unwatch(root);
    onStart();
    root.setAttribute('data-writing', 'on');
    // Один таймер на обёртку, с запасом: анимация начинается с ближайшего кадра, а не сейчас.
    timer = setTimeout(finish, total + 100);
    // Ряд, до которого не долистали, нажатие не трогает: на телефоне с нажатия начинается сама прокрутка.
    document.addEventListener('pointerdown', finish, true);
    document.addEventListener('keydown', finish, true);
  };
  // Браузер должен увидеть вид без анимации, иначе на тех же элементах она не начнётся заново.
  void root.offsetWidth;
  if (whenSeen) {
    root.setAttribute('data-writing', 'wait');
    watch(root, start);
  } else start();
  return stop;
}

/** Рисует один штрих сразу, остальное стоит на месте. Возвращает «дописать мгновенно». */
function redraw(root: HTMLElement, el: HTMLElement | SVGElement) {
  el.style.setProperty('--ink-at', '0ms');
  el.style.setProperty('--ink-for', `${strokeMs.strike}ms`);
  // Как в write: вид сменился дважды подряд — второй раз рисуем на том же элементе с начала.
  void root.offsetWidth;
  el.setAttribute('data-ink-now', '');
  const stop = () => {
    clearTimeout(timer);
    el.removeAttribute('data-ink-now');
  };
  const timer = setTimeout(stop, strokeMs.strike + 100);
  return stop;
}

export const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const shown = new Set<string>();

export function Writing({ as: As = 'div', answer, still = false, budgetMs = Infinity, whenSeen = false, onDone, className, children }: {
  as?: 'div' | 'span' | 'p' | 'section' | 'ul' | 'li' | 'tbody' | 'tr';
  /** Ключ ответа и части экрана: у двух обёрток ключи разные, иначе вторая сочтёт ответ уже показанным. `null` — ответ ещё в пути. */
  answer: string | null;
  /** Человек тянет: анимаций нет. Кроме одной — у `<Struck live>` сменился вид штриха. */
  still?: boolean;
  budgetMs?: number;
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
  useLayoutEffect(() => setMeasured(true), []);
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
    return write(root.current!, { budgetMs, whenSeen, onStart: () => shown.add(answer), onDone: finish });
    // budgetMs, whenSeen и onDone читаются на старте: сами по себе они ничего не переписывают.
  }, [answer, still, measured]);
  // После каждого рендера и без снятия: следующий шаг пальца с тем же видом штриха начатое не обрывает.
  useLayoutEffect(() => {
    const el = root.current!.querySelector<SVGElement>('[data-ink-live]');
    const { kind: before, stop } = live.current;
    const kind = live.current.kind = el?.dataset.inkLive;
    if (!el || !before || kind === before) return;
    stop?.();
    if (still && !reducedMotion()) live.current.stop = redraw(root.current!, el);
  });
  return <As ref={(el: HTMLElement | null) => { root.current = el; }} className={className}>{children}</As>;
}
