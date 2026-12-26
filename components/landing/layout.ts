// Геометрия падения на лендинге: из размеров, снятых со страницы, — линия, точки слива и места фраз. Без DOM и React.
// Страница и есть график: один доллар — всегда одно число пикселей. Все координаты — от левого верхнего угла блока падения.
import { usd } from '../ink/pen.ts';
import type { Step } from './model.ts';

/** Ширина текста размером 1, вместе с межбуквенным интервалом из CSS. */
export type Measure = (text: string, font: 'print' | 'pen') => number;

export interface Measured {
  width: number;       // блок падения без полей страницы
  edge: number;        // поле страницы
  hero: number;        // высота первого экрана
  sum: number;         // размер крупной суммы на конце линии
  level: number;       // на какой высоте окна стоит конец линии
  window: number;      // высота окна
  narrow: boolean;     // телефон
  portrait: boolean;   // стоячий экран
  still: boolean;      // без движения: всё нарисовано сразу
  /** Точка внутри последнего штриха «$»; em — размер знака, остальное — в его долях: наклон, сколько штрих ещё идёт вниз, толщина. */
  tip: { x: number; y: number; em: number; lean: number; reach: number; ink: number };
}

type Point = [x: number, y: number];
/** `live` — правка со счётчиком: её самый широкий вид. Число растёт, а место под него занято сразу. */
interface Words { name?: string; plain?: string; struck: string[]; truth: string; live?: string }

/** Фраза в одну строку с правкой, правка под фразой или каждая часть фразы на своей строке. */
type Way = 'row' | 'stack' | 'tall';
interface Fitted { way: Way; size: number; pen: number; indent: number; width: number; height: number; printBottom: number }

export interface Phrase extends Words, Omit<Fitted, 'printBottom'> {
  left: number;
  top: number;
  waits: boolean;      // стоит на пути крупной суммы: видна только та часть, которую сумма уже прошла, — `covered`
  crossedAt: number;   // высота конца линии, на которой фразу перечёркивают
}

/** Правка крупнее печати, просвет между ними, высота строки пера — в долях своего размера. */
const penScale = 1.3, gap = 0.3, penLine = 0.82;
/** Как висит сумма: насколько ниже линии, где у неё «$», сколько занимают «in» и «back», высота цифр. То же — в fall.css. */
export const hang = 34;
const dollar = 0.23, small = 0.97, digits = 0.8;
/** Самая широкая цифра пера, «4»: столько места у каждой цифры счётчика, и слова за ним не сдвигаются. */
export const digit = 0.464;
/** Просвет между открытой частью фразы и суммой, которая её открывает; запас на то, что вылезает за рамку фразы. */
const reveal = 12, spare = 60;

const clamp = (min: number, n: number, max: number) => Math.max(min, Math.min(max, n));
/** Сколько пикселей снизу у фразы ещё закрыто, когда конец линии на высоте `tip`. Меньше нуля — открыта вся, с запасом на хвосты букв. */
export const covered = ({ waits, top, height }: Pick<Phrase, 'waits' | 'top' | 'height'>, tip: number) =>
  (waits ? clamp(-spare, top + height + reveal - hang - tip, height + spare) : -spare);

/** Самый крупный; следующий по списку должен быть крупнее в `margin` раз. */
const largest = <T extends { size: number }>(all: T[], margin = 1) =>
  all.reduce<T | undefined>((best, one) => (best && one.size <= best.size * margin ? best : one), undefined);

/** Остаток к вложенному: две значащие цифры, но не меньше «0.01x». Предел сверху (`atMost`) вниз не округляем: «under 0.015x». */
export const times = (share: number, atMost?: boolean) =>
  `${atMost ? 'under ' : ''}${Math.max(0.01, share).toLocaleString('en-US', { maximumSignificantDigits: 2, roundingMode: atMost ? 'ceil' : 'halfExpand' })}x`;

/** Чужие слова и правки к ним. Рядом со сливом k — фраза k, её перечёркивает продавец в начале этого слива; последняя — у конца линии. */
function heard(steps: Step[], putUsd: number, leftUsd: number): { beside: Words[]; last: Words } {
  const total = steps.at(-1)!.sold, sold = (n: number | string) => `${n} of ${total} sold`;
  const beside = [
    { name: 'Alerts', struck: ['HODL'], truth: sold(steps[0]!.sold), live: sold(String(total).replace(/\d/g, '4')) },
    { name: 'Holders', plain: 'You’re', struck: ['early'], truth: 'last' },
    { name: 'X posts', struck: ['Trust', 'me, bro'], truth: 'fact-checked' },
    { name: 'Bad price', struck: ['Buy', 'the dip'], truth: 'cancelled' },
    { name: 'Agents', plain: 'Let AI', struck: ['trade'], truth: 'ask us first' },
  ];
  return { beside: beside.slice(0, steps.length - 1), last: { struck: ['100x'], truth: times(leftUsd / putUsd) } };
}

/** Путь SVG и точки на нём: по ним считают длину линии и её место на любой высоте. */
function trace(start: Point) {
  const at = (p: Point) => p.map((n) => n.toFixed(1)).join(' ');
  const line = { d: `M${at(start)}`, points: [start], length: 0 }, lengths = [0];
  const add = (p: Point) => {
    const [x, y] = line.points.at(-1)!;
    lengths.push(line.length += Math.hypot(p[0] - x, p[1] - y));
    line.points.push(p);
  };
  return {
    line,
    /** Где линия впервые доходит до высоты `y` и сколько её до этого места. */
    along(y: number) {
      const found = line.points.findIndex((p) => p[1] >= y - 0.1), i = found < 0 ? line.points.length - 1 : found;
      const b = line.points[i]!, a = line.points[i - 1] ?? b, from = lengths[i - 1] ?? 0;
      const share = b[1] > a[1] ? clamp(0, (y - a[1]) / (b[1] - a[1]), 1) : 1;
      return { x: a[0] + (b[0] - a[0]) * share, length: from + (lengths[i]! - from) * share };
    },
    to(p: Point) {
      add(p);
      line.d += `L${at(p)}`;
    },
    curve(b: Point, c: Point, end: Point) {
      const a = line.points.at(-1)!, parts = 30;
      const mix = (t: number, i: 0 | 1) => (1 - t) ** 3 * a[i] + 3 * (1 - t) ** 2 * t * b[i] + 3 * (1 - t) * t ** 2 * c[i] + t ** 3 * end[i];
      for (let i = 1; i <= parts; i++) add([mix(i / parts, 0), mix(i / parts, 1)]);
      line.d += `C${[b, c, end].map(at).join(' ')}`;
    },
  };
}

/** Самый крупный размер до `cap`, при котором фраза с правкой входит в место. Почти `cap` в одну строку лучше, чем ровно `cap` в две. */
function fit(words: Words, room: { width: number; height: number }, cap: number, lead: number, penMost: number, measure: Measure): Fitted {
  const print = (text: string) => measure(text, 'print');
  const { name, plain, struck } = words, truth = measure(words.live ?? words.truth, 'pen');
  const parts = plain ? [plain, struck.join(' ')] : struck;
  const all = print(parts.join(' ')), widest = Math.max(...parts.map(print)), above = name ? lead * 1.5 : 0;
  const under = (rows: number) => rows + penScale * penLine;
  // Под печатью перо может быть и мельче неё — до 0.7 размера: длинная правка иначе ужала бы короткую фразу.
  const ways: { way: Way; rows: number; wide: number; tall: number }[] = [
    { way: 'row', rows: 1, wide: all + gap + penScale * truth, tall: 1.12 },
    { way: 'stack', rows: 1, wide: Math.max(all, truth * 0.7), tall: under(1) },
    { way: 'tall', rows: parts.length, wide: Math.max(widest, truth * 0.7), tall: under(parts.length) },
  ];
  const fitted = ways.map(({ way, rows, wide, tall }) => {
    const size = Math.min(cap, room.width / wide, (room.height - above) / tall), row = way === 'row';
    const pen = Math.min(size * penScale, penMost, row ? Infinity : room.width / truth);
    // Правка — под словом, которое она исправляет, как в корректуре.
    const indent = way === 'stack' && plain ? clamp(0, print(`${plain} `) * size, room.width - pen * truth) : 0;
    const used = row ? (all + gap) * size + pen * truth : Math.max((way === 'stack' ? all : widest) * size, indent + pen * truth);
    const printBottom = above + size * rows;
    return {
      way, size, pen, indent, printBottom,
      width: Math.max(used, name ? print(name) * lead : 0),
      height: row ? above + size * tall : printBottom + pen * penLine,
    };
  });
  return fitted.find((f) => f.size >= cap * 0.92) ?? largest(fitted)!;
}

/** Падение от вложенной суммы до остатка после всех продаж. Группы нет или она ничего не отнимает — `null`: рисовать нечего. */
export function layout(page: Measured, putUsd: number, steps: Step[], measure: Measure) {
  const { width, edge, hero, narrow, tip } = page;
  const final = steps.at(-1);
  if (!final || final.usd >= putUsd) return null;

  // Линия начинается внутри буквы, закрывает её последний штрих и поворачивает, пока не повиснет отвесно.
  const stroke = tip.em * tip.ink, half = stroke / 2;
  const leave: Point = [tip.x + tip.lean * tip.reach * tip.em, tip.y + tip.reach * tip.em];
  const top = hero + (narrow ? 130 : 200), before = top - leave[1];
  const turn = Math.max(tip.em * 0.1, before * (narrow ? 0.2 : 0.45)), x0 = leave[0] + tip.lean * turn;
  const stride = Math.min((width + edge - (page.portrait ? 8 : 100) - x0) / steps.length, narrow ? 52 : 118);
  const pxPerUsd = (narrow ? 1300 : 1500) / (putUsd - final.usd);
  const left = [putUsd, ...steps.map((s) => s.usd)];
  const at = left.map((sum, k): Point => [x0 + k * stride, top + (putUsd - sum) * pxPerUsd]);
  const end = at.at(-1)![1];

  const { line, along, to, curve } = trace([tip.x, tip.y]);
  to(leave);
  curve([x0, leave[1] + turn], [x0, top - before * 0.5], at[0]!);
  at.slice(1).forEach(([x, y], k) => {
    const [a, b] = at[k]!;
    if (k === steps.length - 1) curve([a + stride * 0.6, b], [a + stride * 0.4, y], [x, y]);
    else curve([a + stride * 0.95, b], [x, b + (y - b) * 0.22], [x, y]);
  });

  // Точка стоит там, где шаг начинает продавать: под ней сумма падает до суммы этого шага.
  const biggest = narrow ? 36 : Math.max(42, stroke * 1.7);
  const dots = steps.map(({ sold }, k) => {
    const now = sold - (steps[k - 1]?.sold ?? 0), label = k ? `+${now}` : String(now);   // сколько кошельков продаёт на этом шаге
    const least = Math.hypot(measure(label, 'print') * 20, 14) / 2 + 6;   // цифры 20 px, высотой 14, и поле
    return { x: at[k]![0], y: at[k]![1], label, r: Math.max(least, biggest * Math.sqrt(now / final.sold)) };
  });

  // Подпись — с той стороны линии, где просторнее, и вся выше первой точки. В одну строку или в две — как крупнее.
  const screen = width + 2 * edge, off = half + (narrow ? 12 : 28), airy = narrow ? 8 : 14;
  const noteRight = width - x0 - off >= x0 - off, noteTop = hero + (narrow ? 34 : 50);
  const said = [`if ${final.sold} linked wallets sell,`, 'smallest first'];
  const note = largest([said, [said.join(' ')]].map((rows) => {
    const longest = Math.max(...rows.map((r) => measure(r, 'pen'))), tall = rows.length * digits;
    const size = Math.min(clamp(42, screen * 0.065, 96), (noteRight ? width - x0 - off : x0 - off) / longest, (top - dots[0]!.r - airy - noteTop) / tall);
    return { rows, size, left: noteRight ? x0 + off : x0 - off - longest * size, top: noteTop, width: longest * size, height: size * tall };
  }))!;

  /** Конец линии на высоте `y`: где он, сколько до него линии, какая сумма на нём висит и какое место она занимает по ширине. */
  const endAt = (y: number) => {
    const { x, length } = along(y), sumUsd = clamp(final.usd, putUsd - (y - top) / pxPerUsd, putUsd);
    const wide = page.sum * (measure(usd(sumUsd), 'pen') + small), from = clamp(0, x - dollar * page.sum, width - wide);
    return { x, length, sumUsd, from, to: from + wide };
  };
  // Где крупная сумма бывает по пути вниз.
  const sumTall = page.sum * digits, rest = endAt(end), way: { y: number; from: number; to: number }[] = [];
  for (let y = hero; y < end; y += 5) way.push({ y: y + hang, ...endAt(y) });
  way.push({ y: end + hang, ...rest });
  const passing = (roof: number, floor: number) => {
    const near = way.filter((s) => s.y + sumTall > roof && s.y < floor);
    return { from: Math.min(...near.map((s) => s.from)), to: Math.max(...near.map((s) => s.to)) };
  };

  // Без движения крупная сумма стоит у остатка, а вложенная — отдельно, справа от начала падения.
  const putLeft = Math.max(along(top + 90).x + half, dots[0]!.x + dots[0]!.r) + 16, putWide = measure(`${usd(putUsd)} in`, 'pen');
  const putSize = Math.min(clamp(44, screen * 0.05, 80), (width - putLeft) / putWide);
  const put = page.still ? { left: putLeft, top: top + 16, size: putSize, width: putSize * putWide, height: putSize * digits } : null;

  const { beside, last } = heard(steps, putUsd, final.usd);
  const lead = narrow ? 17 : clamp(18, screen * 0.0167, 28), most = clamp(84, width * 0.13, 230), view = page.level - 20;
  const deepest = Math.max(...steps.map((s, k) => left[k]! - s.usd));
  /** Докуда слева свободно всё, что ниже этой высоты: линия и точки идут вниз только вправо. */
  const freeLeft = (y: number) => Math.min(along(y).x - half - 2 * airy, ...dots.filter((d) => d.y + d.r > y).map((d) => d.x - d.r - airy));
  const taken = { left: 0, right: put ? put.top + put.height : 0 };   // низ последней фразы с каждой стороны, справа сначала — вложенной суммы

  const phrases = beside.flatMap((words, k): Phrase[] => {
    const y0 = at[k]![1], [x1, y1] = at[k + 1]!, cap = most * Math.sqrt((left[k]! - left[k + 1]!) / deepest);
    /** Место сбоку от линии. `clear` — и в стороне от крупной суммы: такая печать видна сразу, а не когда сумма прошла. */
    const place = (side: 'left' | 'right', clear: boolean) => {
      const right = side === 'right';
      const roof = Math.max(right ? y0 : y0 - dots[k]!.r, taken[side] + 1.5 * airy, y1 - view);   // пока идёт её слив, фраза в окне
      const floor = right ? y1 - half - 14 : k === beside.length - 1 ? end : y1 + 8;
      // Слева чем ниже начать, тем шире место, но тем оно ниже: пробуем разные высоты. Справа ширина одна.
      const tries = right ? 1 : 12;
      return largest(Array.from({ length: tries }, (_, i) => i).flatMap((i) => {
        const y = roof + ((floor - roof) * i) / tries, sum = clear ? passing(y, floor) : { from: Infinity, to: -Infinity };
        const start = right ? Math.max(x1 + Math.max(half + 2 * airy, dots[k + 1]!.r + airy), sum.to + 30) : 0;
        const room = right ? width - start : Math.min(freeLeft(y), sum.from - 30);
        const f = fit(words, { width: room, height: Math.min(floor - y, view) }, cap, lead, page.sum * 0.72, measure);
        if (f.size < lead || measure(words.name!, 'print') * lead > room) return [];   // мельче своей подписи — уже не лозунг
        return [{ ...f, side, clear, left: start, top: Math.max(y, (roof + floor - f.height) / 2) }];
      }));
    };

    const places = [place('left', true), place('right', true), place('left', false), place('right', false)].filter((p) => p !== undefined);
    const best = places.find((p) => p.clear && p.size >= Math.max(cap * 0.68, 30)) ?? largest(places, 1.02);
    if (!best) return [];
    const { side, clear, printBottom, ...box } = best, bottom = box.top + box.height;
    taken[side] = bottom;
    // Вместе с продавцом, но не раньше, чем сумма прошла мимо фразы или фраза вошла в окно и печать подошла к концу линии.
    const ready = clear ? Math.max(box.top + printBottom - box.size / 2 - page.window * 0.22, bottom + 12 - (page.window - page.level)) : bottom + reveal - hang;
    return [{ ...words, ...box, waits: !clear, crossedAt: Math.min(Math.max(y0, ready), end - 1) }];
  });

  // Последняя — рядом с остатком, а если там тесно — под ним.
  const lastWide = measure(last.struck.join(' '), 'print') + gap + penScale * measure(last.truth, 'pen');
  // Сумма чуть выше конца линии бывает левее остатка: на каждой высоте фраза или левее неё, или целиком под ней.
  const free = Math.min(...way.map((s) => Math.max((s.from - 40) / lastWide, (end + hang - s.y - airy) / 1.2)));
  const under = free < 52, size = under ? Math.min(width / lastWide, most) : Math.min(free, page.sum * 0.62);
  phrases.push({
    ...last, way: 'row', size, pen: size * penScale, indent: 0, left: 0, top: end + hang + sumTall + (under ? 30 : -size * 1.2),
    width: size * lastWide, height: size * 1.12, waits: false, crossedAt: end - 1,
  });

  // Линия уходит за край страницы: падение кончилось, остаток — нет.
  to([width + edge, end]);
  return {
    ...line, hero, stroke, top, end, pxPerUsd, dots, note, put, lead, phrases, endAt,
    below: under ? size * 1.12 + 30 : 0,   // сколько места последняя фраза занимает под суммой
  };
}
