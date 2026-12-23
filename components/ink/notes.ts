// Место рукописным подписям графика: рядом со своей точкой, в стороне от линии и никогда друг на друге. Без React.
export type Point = readonly [x: number, y: number];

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
}
export interface Placed extends Note { left: number; top: number }
interface Box { x0: number; x1: number; y0: number; y1: number }

const between = (n: number, from: number, to: number) => Math.min(Math.max(n, from), to);
const along = ([ax, ay]: Point, [bx, by]: Point, t: number): Point => [ax + (bx - ax) * t, ay + (by - ay) * t];

/**
 * По очереди ищет каждой подписи самое дешёвое место на сетке: первые в списке важнее. `ink` — штрихи, которые лучше не
 * закрывать, `thin` — тонкие линии, их закрыть не так жалко. Свободного места нет — подписи нет: слова остаются в таблице.
 */
export function placeNotes(notes: Note[], box: Box, ink: Point[][], thin: Point[][]): Placed[] {
  // ponytail: перебор сетки, до 5 млн сравнений на график; станет тесно — искать место только вокруг точки.
  const dots = (lines: Point[][]) => lines.flatMap((line) => line.flatMap((p, i) => {
    const next = line[i + 1];
    return next ? Array.from({ length: 10 }, (_, k) => along(p, next, k / 10)) : [p];
  }));
  const [thick, light] = [dots(ink), dots(thin)];
  const placed: Placed[] = [];
  for (const n of notes) {
    let best: { cost: number; left: number; top: number } | undefined;
    const last = Math.max(box.x0, box.x1 - n.w);
    for (let col = 0, left = box.x0; ; left = Math.min(last, box.x0 + ++col * 10)) {
      for (let top = box.y0; top <= box.y1 - n.h; top += 8) {
        if (placed.some((o) => left < o.left + o.w + 24 && left + n.w + 24 > o.left && top < o.top + o.h + 6 && top + n.h + 6 > o.top)) continue;
        const covered = (all: Point[], gap: number) =>
          all.filter(([x, y]) => x > left - gap && x < left + n.w + gap && y > top - gap && y < top + n.h + gap).length;
        const away = Math.hypot(n.x - between(n.x, left, left + n.w), n.y - between(n.y, top, top + n.h));
        const cost = Math.abs(away - 16)
          + (n.side === 'right' && left < n.x ? 40 + (n.x - left) / 6 : 0)
          + (n.side === 'over' && top + n.h > n.y ? 30 : 0)
          + covered(thick, 6) * 120 + covered(light, 4) * 18;
        if (!best || cost < best.cost) best = { cost, left, top };
      }
      if (left >= last) break;
    }
    if (best) placed.push({ ...n, left: best.left, top: best.top });
  }
  return placed;
}

/** Штрих от подписи к её точке. Точка рядом или на пути чужая подпись — без него. */
export function leader(n: Placed, all: Placed[]): string {
  const from: Point = [between(n.x, n.left - 4, n.left + n.w + 4), between(n.y, n.top - 2, n.top + n.h + 2)];
  const to: Point = [n.x, n.y];
  const far = Math.hypot(to[0] - from[0], to[1] - from[1]);
  if (far < 64) return '';
  const hit = Array.from({ length: 13 }, (_, i) => along(from, to, i / 12)).some(([x, y]) =>
    all.some((o) => o !== n && x > o.left - 6 && x < o.left + o.w + 6 && y > o.top - 4 && y < o.top + o.h + 4));
  if (hit) return '';
  const [a, b, mid] = [along(from, to, 10 / far), along(from, to, 1 - 10 / far), along(from, to, 0.5)];
  const f = (...p: number[]) => p.map((v) => v.toFixed(1)).join(' ');
  return `M${f(...a)}Q${f(mid[0] + 6, mid[1] - 7)} ${f(...b)}`;
}
