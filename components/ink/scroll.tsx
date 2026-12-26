'use client';
// Перо, которое ведёт прокрутка: вниз — пишет, назад — стирает (docs/design/MOTION.md). Рисует scroll.css, время штрихов — в CSS
// экрана: `--ink-at` и `--ink-for`. Состояние — `data-both`: нет атрибута — всё на месте. Так приходит HTML сервера и так остаётся
// при prefers-reduced-motion. Часть со своим моментом ставит `data-both` сама, можно и внутри `Both`; в `Writing` не вкладываем.
import { type ReactNode, type RefObject, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { reducedMotion } from './writing';

let gauge: HTMLElement | undefined;
/** Высота окна без панелей браузера. `innerHeight` на телефоне меняется, пока панель уезжает, и всё, что от него считают, прыгает. */
export function high() {
  if (!gauge) {
    gauge = document.createElement('i');
    gauge.className = 'ti-gauge';
    document.body.appendChild(gauge);
  }
  return gauge.offsetHeight || window.innerHeight;
}

/** Зовёт `draw` не чаще раза за кадр: сначала, на прокрутку, размер окна и загрузку шрифтов. Возвращает «позвать в следующем кадре». */
export function useScroll(draw: (now: number) => void) {
  const last = useRef(draw), ask = useRef(() => {});
  useLayoutEffect(() => { last.current = draw; });
  // Layout-эффект: очистку useEffect при уходе со страницы React делает отдельной задачей, и кадр успел бы сработать без DOM.
  useLayoutEffect(() => {
    let frame = 0;
    const next = ask.current = () => {
      frame ||= requestAnimationFrame((now) => {
        frame = 0;
        last.current(now);
      });
    };
    next();
    window.addEventListener('scroll', next, { passive: true });
    window.addEventListener('resize', next);
    document.fonts?.addEventListener('loadingdone', next);
    return () => {
      ask.current = () => {};
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', next);
      window.removeEventListener('resize', next);
      document.fonts?.removeEventListener('loadingdone', next);
    };
  }, []);
  return useCallback(() => ask.current(), []);
}

/** `says` сменилось — штрихи в `ref` (или сам `ref`) пишутся заново, если они в написанном `data-both`. */
export function useAnew(ref: RefObject<HTMLElement | null>, says?: string | number | boolean) {
  const before = useRef(says);
  // Layout-эффект: новое слово не должно мигнуть готовым.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || before.current === says) return;
    before.current = says;
    el.setAttribute('data-anew', '');
    // Браузер должен увидеть вид без слова, иначе переходу не с чего начать.
    void el.offsetWidth;
    el.removeAttribute('data-anew');
  }, [ref, says]);
}

/** Штрихи внутри пишутся, когда блок доехал до доли `at` высоты окна, и стираются, когда его прокрутили назад. */
export function Both({ as: As = 'div', at = 0.92, part = 1, says, className, children }: {
  as?: 'div' | 'section' | 'h2' | 'p' | 'blockquote' | 'ul' | 'li' | 'span';
  /** 1 — у нижнего края окна: для конца страницы, выше он не поднимется. */
  at?: number;
  /** Какая доля блока должна пройти эту высоту. От высокого блока хватает 0,4 окна. */
  part?: number;
  /** Ключ слов внутри: сменился — пишем заново. */
  says?: string | number | boolean;
  className?: string; children: ReactNode;
}) {
  const root = useRef<HTMLElement>(null);
  const [state, setState] = useState<'on' | 'off'>();
  useAnew(root, says);
  useScroll(() => {
    if (reducedMotion()) return;
    const { top, height } = root.current!.getBoundingClientRect(), tall = high();
    // Последняя строка страницы встаёт ровно на край окна, а он на телефоне ходит вместе с панелью: здесь нужен innerHeight.
    const line = at < 1 ? tall * at : window.innerHeight + 1;
    setState(top + Math.min(height * part, tall * 0.4) < line ? 'on' : 'off');
  });
  return <As ref={(el: HTMLElement | null) => { root.current = el; }} className={className} data-both={state}>{children}</As>;
}
