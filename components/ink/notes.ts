// Место рукописным подписям графика: рядом со своей точкой, в стороне от линии и никогда друг на друге. Без React.
import type { Point } from './pen.ts';

export interface Note {
  id: string;
  text: string;
  /** Точка, к которой подпись относится. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Где подписи место: над точкой или справа от неё. */
  side: 'over' | 'right';
  /** Та же подпись уже: её берём, только если целая строка встала бы заметно дальше (на 48 px и больше). */
  narrow?: Pick<Note, 'text' | 'w' | 'h'>;
}
export interface Placed extends Note { left: number; top: number }
interface Box { x0: number; x1: number; y0: number; y1: number }

const between = (n: number, from: number, to: number) => Math.min(Math.max(n, from), to);
const along = ([ax, ay]: Point, [bx, by]: Point, t: number): Point => [ax + (bx - ax) * t, ay + (by - ay) * t];

/**
 * По очереди ищет каждой подписи самое дешёвое место на сетке: первые в списке важнее. `ink` — точки линии цены, на неё
 * подпись не встаёт, `thin` — точки тонких линий, их закрыть не так жалко. Свободного места нет — подписи нет: слова
 * остаются в таблице.
 */
export function placeNotes(notes: Note[], box: Box, ink: Point[], thin: Point[]): Placed[] {
  // ponytail: перебор сетки, до 5 млн сравнений на график; станет тесно — искать место только вокруг точки.
  const placed: Placed[] = [];
  for (const wanted of notes) {
    let best: { cost: number; note: Placed } | undefined;
    for (const n of [wanted, ...(wanted.narrow ? [{ ...wanted, ...wanted.narrow }] : [])]) {
      const last = Math.max(box.x0, box.x1 - n.w);
      for (let col = 0, left = box.x0; ; left = Math.min(last, box.x0 + ++col * 10)) {
        for (let top = box.y0; top <= box.y1 - n.h; top += 8) {
          if (placed.some((o) => left < o.left + o.w + 24 && left + n.w + 24 > o.left && top < o.top + o.h + 6 && top + n.h + 6 > o.top)) continue;
          const under = (gap: number) => ([x, y]: Point) => x > left - gap && x < left + n.w + gap && y > top - gap && y < top + n.h + gap;
          if (ink.some(under(6))) continue;
          const away = Math.hypot(n.x - between(n.x, left, left + n.w), n.y - between(n.y, top, top + n.h));
          const cost = Math.abs(away - 16)
            + (n === wanted ? 0 : 48)
            + (n.side === 'right' && left < n.x ? 40 + (n.x - left) / 6 : 0)
            + (n.side === 'over' && top + n.h > n.y ? 30 : 0)
            + thin.filter(under(4)).length * 18;
          if (!best || cost < best.cost) best = { cost, note: { ...n, left, top } };
        }
        if (left >= last) break;
      }
    }
    if (best) placed.push(best.note);
  }
  return placed;
}

/** Штрих от подписи к её точке. Точка рядом (ближе `near`), на пути чужая подпись или сама линия (`ink`) идёт вдоль штриха — без него. */
export function leader(n: Placed, all: Placed[], ink: Point[], near = 64): string {
  const from: Point = [between(n.x, n.left - 4, n.left + n.w + 4), between(n.y, n.top - 2, n.top + n.h + 2)];
  const to: Point = [n.x, n.y];
  const far = Math.hypot(to[0] - from[0], to[1] - from[1]);
  if (far < near) return '';
  // У самой точки линия рядом всегда: последнюю треть штриха с ней не сравниваем.
  const hit = Array.from({ length: 13 }, (_, i) => along(from, to, i / 12)).some(([x, y], i) =>
    all.some((o) => o !== n && x > o.left - 6 && x < o.left + o.w + 6 && y > o.top - 4 && y < o.top + o.h + 4)
    || (i <= 8 && ink.some(([px, py]) => Math.hypot(px - x, py - y) < 14)));
  if (hit) return '';
  const skip = Math.min(10 / far, 0.2);
  const [a, b, mid] = [along(from, to, skip), along(from, to, 1 - skip), along(from, to, 0.5)];
  const f = (...p: number[]) => p.map((v) => v.toFixed(1)).join(' ');
  return `M${f(...a)}Q${f(mid[0] + 6, mid[1] - 7)} ${f(...b)}`;
}
