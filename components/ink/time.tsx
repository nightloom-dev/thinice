'use client';
// Линейка времени и чёрные метки на ней (ADR-0031): метку двигают мышью, пальцем и стрелками. Метки ставит и график «что если».
import { type CSSProperties, Fragment, type KeyboardEvent, type PointerEvent, useRef, useState } from 'react';
import { printWidth, useFonts, useSize } from './marks.tsx';
import { cx } from './pen.ts';
import { useNudge } from './writing.tsx';

export interface TimeTag {
  id: string;
  label: string;
  /** Шаг линейки, с нуля. */
  at: number;
  /** Для чтения с экрана: «When you sell». */
  says?: string;
  /** false — снять нельзя: своя продажа в сценарии есть всегда. */
  drop?: boolean;
}

const stepHours = 2;
export const hours = (step: number) => `${(step + 1) * stepHours} h`;

const rowStep = 38;     // метки одного места стоят друг над другом
const dropWidth = 38;   // кнопка «снять» 34 px и просвет между ней и меткой

/** Высота места под метки: все могут встать на один час, поэтому рядов столько же, сколько меток. */
export const tagsHeight = (tags: number) => 12 + rowStep * tags;

/** Ось и деления, каждое третье длиннее. */
export const rulerPath = (from: number, x: (step: number) => number, steps: number, axis: number) =>
  `M${from} ${axis + 0.5}H${x(steps - 1).toFixed(1)}`
  + Array.from({ length: steps }, (_, i) => `M${x(i).toFixed(1)} ${axis}v${i % 3 === 2 ? -16 : -9}`).join('');

interface Span { left: number; width: number }
const near = (taken: Span[], { left, width }: Span, gap: number) =>
  taken.some((r) => left < r.left + r.width + gap && left + width + gap > r.left);

/** `own` — ширина самой метки, `mid` — её середина, `before` и `after` — место под кнопку «снять»: у правого края она слева. */
interface Spot extends Span { tag: TimeTag; own: number; point: number; before: number; after: number; mid: number; row: number }
/** Расставить метки: соседние расходятся, пока остриё под своей меткой; не разошлись — следующая встаёт на ряд выше. */
function spread(tags: (Pick<Spot, 'tag' | 'own' | 'point'> & { drop: boolean })[], width: number, heldId?: string): Spot[] {
  const spots = tags.map(({ drop, ...t }): Spot => {
    const [half, button] = [t.own / 2, drop ? dropWidth : 0];
    const flip = t.point + half + button > width;
    return { ...t, before: flip ? button : 0, after: flip ? 0 : button, mid: t.point, width: t.own + button, left: 0, row: 0 };
  }).sort((a, b) => a.point - b.point);
  const keep = (s: Spot) => {
    const half = s.own / 2;
    s.mid = Math.min(Math.max(s.mid, s.point - half + 13, half + s.before), s.point + half - 13, width - half - s.after);
    s.left = s.mid - half - s.before;
  };
  for (let n = 0; n < 24; n++) {
    spots.forEach(keep);
    spots.forEach((s, i) => {
      const next = spots[i + 1];
      const over = next ? s.left + s.width + 5 - next.left : 0;
      if (!next || over <= 0) return;
      s.mid -= over / 2;
      next.mid += over / 2;
      next.left += over / 2;
    });
  }
  // Та, которую держат, остаётся в нижнем ряду, под пальцем.
  spots.sort((a, b) => Number(b.tag.id === heldId) - Number(a.tag.id === heldId));
  spots.forEach((s, i) => {
    keep(s);
    while (near(spots.slice(0, i).filter((r) => r.row === s.row), s, 3)) s.row++;
  });
  return spots;
}

interface TagsProps {
  tags: TimeTag[];
  onMove: (id: string, at: number) => void;
  onDrop?: (id: string) => void;
  /** Высота оси в блоке: метки стоят над ней, подписи под ней. */
  axis: number;
  /** Место шага в пикселях и расстояние между шагами. */
  x: (step: number) => number;
  step: number;
  max: number;
  width: number;
  time?: (step: number) => string;
  /** Подписи под осью: место и слова. Та, что задела время метки, не рисуется. */
  marks: readonly (readonly [number, string])[];
}

/** Метки и подписи для блока с `position: relative`. Порядок в разметке — порядок `tags`: иначе на ходу терялись бы фокус и захват. */
export function TimeTags({ tags, onMove, onDrop, axis, x, step, max, width, time = hours, marks }: TagsProps) {
  useFonts();
  const [held, setHeld] = useState<{ id: string; px: number } | null>(null);
  const drag = useRef<{ off: number; at: number } | null>(null);
  const hint = useNudge<HTMLButtonElement>(tags.length > 0);
  const canDrop = (t: TimeTag) => !!onDrop && t.drop !== false;

  const spots = spread(tags.map((tag) => (
    { tag, own: printWidth(tag.label, true) + 42, drop: canDrop(tag), point: held?.id === tag.id ? held.px : x(tag.at) }
  )), width, held?.id);

  const said: Span[] = [];
  const say = (key: string, point: number, text: string, bold: boolean) => {
    const w = printWidth(text, bold);
    const span = { left: Math.min(Math.max(0, point - w / 2), width - w), width: w };
    if (near(said, span, 10)) return null;
    said.push(span);
    return <p key={key} style={{ left: span.left, top: axis + 7, fontWeight: bold ? 700 : 400 }}>{text}</p>;
  };

  const within = (event: PointerEvent<HTMLElement>) => event.clientX - event.currentTarget.parentElement!.getBoundingClientRect().left;
  const grab = (t: TimeTag, event: PointerEvent<HTMLElement>) => {
    if (event.button) return;
    drag.current = { off: within(event) - x(t.at), at: t.at };
    setHeld({ id: t.id, px: x(t.at) });
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const slide = (t: TimeTag, event: PointerEvent<HTMLElement>) => {
    if (!drag.current) return;
    const px = Math.min(x(max), Math.max(x(0), within(event) - drag.current.off));
    const at = Math.round((px - x(0)) / step);
    setHeld({ id: t.id, px });
    if (at === drag.current.at) return;
    drag.current.at = at;
    onMove(t.id, at);
  };
  const free = () => {
    drag.current = null;
    setHeld(null);
  };
  /** Снятая метка унесла бы фокус с собой — сначала переносим его на соседнюю. */
  const drop = (id: string, from: HTMLElement) => {
    const next = tags.findIndex((t) => t.id !== id);
    from.parentElement?.querySelectorAll<HTMLElement>('.ti-tag')[next]?.focus();
    free();
    onDrop?.(id);
  };
  const press = (t: TimeTag, event: KeyboardEvent<HTMLElement>) => {
    if ((event.key === 'Delete' || event.key === 'Backspace') && canDrop(t)) {
      event.preventDefault();
      return drop(t.id, event.currentTarget);
    }
    const to = { ArrowLeft: t.at - 1, ArrowDown: t.at - 1, ArrowRight: t.at + 1, ArrowUp: t.at + 1, Home: 0, End: max }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const at = Math.min(max, Math.max(0, to));
    if (at !== t.at) onMove(t.id, at);
  };

  return (
    <>
      {spots.map(({ tag }) => say(`at ${tag.id}`, x(tag.at), time(tag.at), true))}
      {marks.map(([point, text]) => say(text, point, text, false))}
      {tags.map((t, i) => {
        const s = spots.find((spot) => spot.tag === t)!;
        // Нижний ряд — поверх ножек верхнего.
        const place = { top: axis - 46 - s.row * rowStep, zIndex: tags.length - s.row };
        const left = s.left + s.before;
        return (
          <Fragment key={t.id}>
            <button ref={i === tags.length - 1 ? hint : undefined} type="button" role="slider" className="ti-tag" aria-label={t.says ?? t.label}
              aria-valuemin={0} aria-valuemax={max} aria-valuenow={t.at} aria-valuetext={time(t.at)}
              style={{ ...place, left, width: s.own, '--stem': `${s.row * rowStep}px`, '--point': `${s.point - left}px` } as CSSProperties}
              onPointerDown={(event) => grab(t, event)} onPointerMove={(event) => slide(t, event)}
              onLostPointerCapture={free} onKeyDown={(event) => press(t, event)}>{t.label}<i aria-hidden="true" /></button>
            {canDrop(t) && (
              <button type="button" className="ti-tag-drop" aria-label={`Remove ${t.label}`}
                style={{ ...place, left: s.before ? s.left : left + s.own + 4 }} onClick={(event) => drop(t.id, event.currentTarget)}>
                <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M1 1l10 10M11 1 1 11" /></svg>
              </button>
            )}
          </Fragment>
        );
      })}
    </>
  );
}

interface RulerProps {
  tags: TimeTag[];
  onMove: (id: string, at: number) => void;
  onDrop?: (id: string) => void;
  steps?: number;
  time?: (step: number) => string;
  start?: string;
}

/** Линейка без графика: 12 шагов по 2 часа. */
export function TimeRuler({ tags, onMove, onDrop, steps = 12, time = hours, start = 'now' }: RulerProps) {
  const [box, width, unsized] = useSize<HTMLDivElement>(640);
  const step = (width - 32) / steps;
  const x = (i: number) => 16 + (i + 1) * step;
  // Метки одного часа встают столбиком: место под него занято сразу, чтобы на ходу ничего не прыгало.
  const axis = tagsHeight(Math.max(2, tags.length));
  const marks = [[16, start], ...Array.from({ length: steps }, (_, i) => [x(i), time(i)] as const).filter((_, i) => i % 3 === 2)] as const;
  return (
    <div className={cx('ti-time print-base', unsized)} ref={box} style={{ height: axis + 32 }}>
      <svg aria-hidden="true"><path className="ti-candle" d={rulerPath(16, x, steps, axis)} /></svg>
      <TimeTags {...{ tags, onMove, onDrop, axis, x, step, width, time, marks }} max={steps - 1} />
    </div>
  );
}
