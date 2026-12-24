'use client';
// Связанные кошельки кругами: площадь — доля выпуска, группа обведена пером, проданный зачёркнут (ADR-0031).
// Известно, когда кошелёк купил, — на карте он стоит по времени (ADR-0032); нет — место круга ничего не значит.
import { type KeyboardEvent, useMemo, useState } from 'react';
import { Pen, printWidth, useSize } from './marks.tsx';
import { count, crossAt, cx, type Point, ringAt, sharePct, shortAddress } from './pen.ts';

export interface WalletGroup {
  id: string;
  linked: boolean;                      // связь доказана — обводим
  supplyPct: number;                    // вся группа
  /** `supplyPct`: null — известна только доля всей группы. `boughtAt`: null — монету переслали, поля нет — не знаем. */
  wallets: { address: string; supplyPct: number | null; boughtAt?: string | null }[];
  note?: string;                        // слова пером под кругами
}

const visible = 60;                     // столько кругов читается и на телефоне
const timely = { phone: 40, wide: 100 };   // столько — на карте со временем покупки: на телефоне она делится надвое
const target = 44;                      // место под палец
const phone = 335;                      // до измерения: страница с сервера не шире телефона
const least = 7;                        // кружок не мельче 14 px: виден и под крестом
const early = 3;                        // столько купивших у каждой группы видно всегда
const comb = { row: 38.2, rows: 9 };    // соты из мест под палец: девять рядов с кольцом — 364 px, меньше ширины экрана
const slack = 1.05;                     // кольцо от руки местами заходит внутрь эллипса на 5%
const edge = 9;                         // просвет до кольца и половина его толщины
const clear = 5;                        // от круга до середины пера в петле: просвет 2 px и половина толщины
const gutter = 16;                      // между временем покупки и теми, кому монету переслали
const passed = 'got it\nby transfer';   // на широкой карте — в одну строку
const second = 'same group, got coins by transfer';
const again = 'by transfer';            // у следующих групп: «та же группа» второй раз читалась бы как «та же, что выше»

/** `home` — где круг хотел бы стоять по горизонтали; нет — в середине. */
interface Circle { x: number; y: number; r: number; home?: number }

/** Расталкивает круги, крупные первыми. `tall` — во сколько раз охотнее уходим вверх и вниз, чем вбок. */
function settle(circles: Circle[], tall: number) {
  const order = [...circles].sort((a, b) => b.r - a.r);
  order.forEach((circle, n) => {
    const placed = order.slice(0, n);
    const { r, home = 0 } = circle;
    let best = Infinity;
    // Из мест, где круг касается соседей и никого не задевает, — ближайшее к своему.
    const offer = (x: number, y: number) => {
      const far = (x - home) ** 2 + (y / tall) ** 2;
      if (far >= best || placed.some((o) => (o.x - x) ** 2 + (o.y - y) ** 2 < (o.r + r - 1e-7) ** 2)) return;
      best = far;
      circle.x = x;
      circle.y = y;
    };
    offer(home, 0);
    placed.forEach((a, i) => {
      const toA = a.r + r;
      for (const [x, y] of [[toA, 0], [-toA, 0], [0, toA], [0, -toA]] as const) offer(a.x + x, a.y + y);
      if (circle.home !== undefined && Math.abs(home - a.x) < toA) {
        const up = Math.sqrt(toA * toA - (home - a.x) ** 2);
        for (const y of [up, -up]) offer(home, a.y + y);
      }
      for (const b of placed.slice(i + 1)) {
        const [dx, dy, toB] = [b.x - a.x, b.y - a.y, b.r + r];
        const gap = dx * dx + dy * dy;
        if (gap > (toA + toB) ** 2) continue;
        const along = (gap + toA * toA - toB * toB) / (2 * gap);
        const aside = Math.sqrt(Math.max(0, (toA * toA) / gap - along * along));
        for (const side of [aside, -aside]) offer(a.x + along * dx - side * dy, a.y + along * dy + side * dx);
      }
    });
  });
}

/**
 * Круги с радиусами `sizes` без наложений внутри эллипса не шире `width`; крупные ближе к середине.
 * Случайности и тригонометрии нет, только точные по IEEE действия: сервер и любой браузер дают одно и то же.
 */
export function pack(sizes: number[], width: number) {
  const circles: Circle[] = sizes.map((size) => ({ x: 0, y: 0, r: Math.min(size, width * 0.4) }));
  // tall — высота эллипса к ширине. Не влезли — вытягиваем вниз.
  for (let tall = circles.length > 1 ? 0.6 : 1; ; tall *= 1.15) {
    settle(circles, tall);
    const middle = (k: 'x' | 'y') => (Math.min(...circles.map((c) => c[k] - c.r)) + Math.max(...circles.map((c) => c[k] + c.r))) / 2;
    const [mx, my] = [middle('x'), middle('y')];
    // Эллипс вокруг всех кругов: у каждого проверяем три точки края в сторону от середины.
    const rx = Math.max(0, ...circles.flatMap(({ x, y, r }) => [[r, 0], [0, r], [r * Math.SQRT1_2, r * Math.SQRT1_2]].map(([dx, dy]) =>
      Math.sqrt((Math.abs(x - mx) + dx!) ** 2 + ((Math.abs(y - my) + dy!) / tall) ** 2))));
    if (rx * 2 <= width) return { rx, ry: rx * tall, circles: circles.map(({ x, y, r }) => ({ x: x - mx + rx, y: y - my + rx * tall, r })) };
  }
}

/** Кольцо вокруг кругов, оставшихся на своих местах: чуть шире их, а высота — чтобы вошёл каждый. */
function around(circles: Circle[]) {
  if (!circles.length) return { x: 0, y: 0, rx: 0, ry: 0 };
  const [left, right] = [Math.min(...circles.map((c) => c.x - c.r)), Math.max(...circles.map((c) => c.x + c.r))];
  const [top, bottom] = [Math.min(...circles.map((c) => c.y - c.r)), Math.max(...circles.map((c) => c.y + c.r))];
  const [x, y] = [(left + right) / 2, (top + bottom) / 2];
  // Из колец разной ширины — наименьшее: узкое вытягивается, чтобы обойти круги по углам.
  const [half, ry] = [1.06, 1.12, 1.2, 1.3, 1.42].map((wider) => {
    const rx = ((right - left) / 2) * wider;
    return [rx, Math.max(...circles.flatMap((c) => [[c.r, 0], [0, c.r], [c.r * Math.SQRT1_2, c.r * Math.SQRT1_2]].map(([dx, dy]) =>
      (Math.abs(c.y - y) + dy!) / Math.sqrt(1 - ((Math.abs(c.x - x) + dx!) / rx) ** 2))))] as const;
  }).reduce((best, ring) => (ring[0] * ring[1] < best[0] * best[1] ? ring : best));
  return { x, y, rx: half * slack + edge, ry: ry * slack + edge };
}

/**
 * Ряды кругов на общей шкале: `at` — доля пути от первой покупки до последней. Место по горизонтали — своё или ближайшее
 * свободное, по вертикали — любое. Не влезли — ряд уходит вверх и вниз.
 */
export function swarm(rows: { size: number; at: number }[][], width: number) {
  let [from, to, tall] = [0, width, 1];
  for (let attempt = 0; ; attempt++) {
    const laid = rows.map((row) => {
      const circles = row.map(({ size, at }): Circle => ({ x: 0, y: 0, r: Math.min(size, width * 0.3), home: from + at * (to - from) }));
      settle(circles, tall);
      // Соседи одного размера меняются местами, чтобы купивший раньше стоял левее.
      for (const r of new Set(circles.map((c) => c.r))) {
        const same = circles.filter((c) => c.r === r);
        const spots = same.map(({ x, y }) => ({ x, y })).sort((a, b) => a.x - b.x);
        same.sort((a, b) => a.home! - b.home!).forEach((circle, i) => Object.assign(circle, spots[i]));
      }
      return { circles, ring: around(circles) };
    });
    const over = [Math.max(0, ...laid.map(({ ring }) => ring.rx - ring.x)), Math.max(0, ...laid.map(({ ring }) => ring.x + ring.rx - width))] as const;
    // Попыток хватает на любую ширину телефона; предел — чтобы страница не зависла на вырожденной.
    if ((!over[0] && !over[1]) || attempt > 40) return { rows: laid, from, to };
    const next = [Math.min(Math.max(from, width * 0.35), from + over[0]), Math.max(Math.min(to, width * 0.65), to - over[1])] as const;
    if (next[0] - from < 1 && to - next[1] < 1) tall *= 1.15;
    [from, to] = next;
  }
}

/**
 * Телефон: места под палец стоят сотами, `at` — доля ширины, где круг хотел бы стоять; каждый по очереди берёт ближайшее
 * свободное. Эллипс на той же ширине уходит на полтора экрана вниз. `y` — от середины поля, `h` — с запасом на кольцо.
 */
function honeycomb(ats: number[], width: number) {
  const [even, odd] = [width, width - target / 2].map((w) => Math.max(1, Math.floor(w / target))) as [number, number];
  const span = Math.max(even - 1, odd - 0.5) * target;
  const from = (width - span) / 2;
  const free: { x: number; y: number }[] = [];
  for (let row = 0; row <= comb.rows >> 1 || free.length < ats.length; row++) {
    for (const y of row ? [-row, row] : [0]) {
      for (let i = 0; i < (row % 2 ? odd : even); i++) free.push({ x: from + (i + (row % 2) / 2) * target, y: y * comb.row });
    }
  }
  const spots = ats.map((at) => {
    const far = ({ x, y }: { x: number; y: number }) => (x - from - at * span) ** 2 + 3 * y * y;   // вбок охотнее, чем вверх и вниз
    const near = free.reduce((best, spot) => (far(spot) < far(best) ? spot : best));
    return free.splice(free.indexOf(near), 1)[0]!;
  });
  const [top, bottom] = [Math.min(...spots.map(({ y }) => y)), Math.max(...spots.map(({ y }) => y))];
  return { spots: spots.map(({ x, y }) => ({ x, y: y - (top + bottom) / 2 })), h: spots.length ? bottom - top + target + 14 : 0, from, to: from + span };
}

// Стороны сот смотрят на 0, 30, 60 и 90°. Направления стоят посередине между ними: у каждой стороны петля изогнута с обоих концов.
const quarter: Point[] = [[0.26, -0.97], [0.71, -0.71], [0.97, -0.26]];
const sides = [...quarter, ...quarter.map(([x, y]): Point => [-y, x]), ...quarter.map(([x, y]): Point => [-x, -y]), ...quarter.map(([x, y]): Point => [y, -x])];
/** Петля от руки вокруг самих кружков, а не мест под палец: с каждой стороны касается крайнего, концы пера расходятся. */
export function loopAround(circles: Circle[]) {
  /** Точка петли у крайнего в эту сторону кружка. */
  const outside = (dx: number, dy: number, loose: number) => {
    const reach = ({ x, y, r }: Circle) => x * dx + y * dy + r;
    const last = circles.reduce((best, circle) => (reach(circle) > reach(best) ? circle : best));
    const away = last.r + loose;
    return { x: last.x + dx * away, y: last.y + dy * away, along: [-dy, dx] as const, loose, reach: reach(last), swell: Math.max(1, (target / 2 - last.r) * 0.8) };
  };
  type End = ReturnType<typeof outside>;
  /** Дальше от `from` к `to`. У широкого низкого ряда между ними бывает ещё один крайний кружок: прямая его срезает — идём и через него. */
  const past = (from: End, to: End): End[] => {
    const [x, y] = [to.x - from.x, to.y - from.y];
    const long = Math.sqrt(x * x + y * y);
    const [dx, dy] = [y / long, -x / long];
    const between = outside(dx, dy, from.loose);
    return from.x * dx + from.y * dy - between.reach < clear ? [...past(from, between), ...past(between, to)] : [to];
  };
  const turns = [...sides, ...sides.slice(0, 2)].map(([dx, dy], i) => outside(dx, dy, 6 + i / 5));
  const ends = turns.flatMap((to, i) => (i ? past(turns[i - 1]!, to) : [to]));
  const f = (x: number, y: number) => `${x.toFixed(1)} ${y.toFixed(1)}`;
  return `M${f(ends[0]!.x, ends[0]!.y)}${ends.slice(1).map((to, i) => {
    const from = ends[i]!;
    const [x, y] = [to.x - from.x, to.y - from.y];
    const long = Math.sqrt(x * x + y * y);
    // Дуга вокруг одного круга выходит круглой, длинная сторона — слегка выпуклой: не дальше `swell`, иначе петля выйдет за поле, на подписи.
    const [a, b] = [from, to].map(({ along, swell }) => Math.min(long * 0.35, (swell * long) / Math.abs(along[0] * y - along[1] * x))) as [number, number];
    return `C${f(from.x + from.along[0] * a, from.y + from.along[1] * a)} ${f(to.x - to.along[0] * b, to.y - to.along[1] * b)} ${f(to.x, to.y)}`;
  }).join('')}`;
}

const steps: [ms: number, name: string, counts: number[]][] = [
  [1_000, 'sec', [10, 30]], [60_000, 'min', [1, 2, 5, 10, 30]], [3_600_000, 'hour', [1, 3, 6, 12]], [86_400_000, 'day', [1, 2, 7, 30, 90, 365]],
];
const divisions = steps.flatMap(([ms, name, counts]) => counts.map((n) => ({ after: n * ms, text: `+${n} ${name}${ms > 60_000 && n > 1 ? 's' : ''}` })));

/**
 * Подписи времени: `launch` у первого кошелька, дальше круглые сроки. Деление стоит между теми, кто купил до него, и теми,
 * кто после; расталкивание их перемешало — деления нет, иначе подпись врёт. Не осталось ни одного (узкая колонка) — последний
 * срок стоит под правым краем, если там и правда купивший не раньше; рядом с `launch` тесно — строкой ниже (`top`).
 */
export function timeMarks(dots: { x: number; after: number }[], width: number, place: (after: number) => number) {
  if (!dots.length) return [];
  const marks: { text: string; left: number; width: number; top?: string }[] = [];
  const put = (text: string, x: number, top?: string) => {
    const w = Math.ceil(printWidth(text));
    const left = Math.max(0, Math.min(x - w / 2, width - w));
    const free = marks.every((m) => m.top !== top || left > m.left + m.width + gutter || left + w + gutter < m.left);
    if (free) marks.push({ text, left, width: w, top });
    return free;
  };
  put('launch', Math.min(place(0), ...dots.map(({ x }) => x)));
  for (const { after, text } of [...divisions].reverse()) {   // с конца: у запуска деления стоят тесно
    const [early, late] = [dots.filter((dot) => dot.after < after), dots.filter((dot) => dot.after >= after)];
    if (!late.length) continue;
    const [low, high] = [Math.max(...early.map(({ x }) => x)), Math.min(...late.map(({ x }) => x))];
    if (low <= high) put(text, Math.min(Math.max(place(after), low), high));
  }
  marks.sort((a, b) => a.left - b.left);   // до второй строки: срок на ней бывает левее `launch`, а читается после
  const [last, right] = [Math.max(...dots.map(({ after }) => after)), Math.max(...dots.map(({ x }) => x))];
  const term = divisions.findLast(({ after }) => after <= last);
  if (marks.length === 1 && term && dots.some(({ x, after }) => x === right && after >= term.after) && !put(term.text, right)) put(term.text, right, '1lh');
  return marks;
}

/** Крупнейшие кошельки в одном масштабе, от каждой группы хотя бы один; `reach` — наименьшее место под круг. */
function lay(groups: WalletGroup[], width: number, reach: number) {
  const all = groups
    .flatMap((group) => {
      // Без своей доли — поровну от того, что осталось после известных.
      const unknown = group.wallets.filter(({ supplyPct }) => supplyPct === null).length;
      const known = group.wallets.reduce((sum, { supplyPct }) => sum + (supplyPct ?? 0), 0);
      const equal = Math.max(0, group.supplyPct - known) / unknown;
      return group.wallets.map((wallet) => ({ ...wallet, group, share: wallet.supplyPct ?? equal }));
    })
    .sort((a, b) => b.share - a.share);
  const small = width < 620;
  const timed = groups.filter(({ wallets }) => wallets.some(({ boughtAt }) => boughtAt !== undefined));
  const most = timed.length ? timely[small ? 'phone' : 'wide'] : visible;
  const buyersOf = (group: WalletGroup) => all.filter((wallet) => wallet.group === group && wallet.boughtAt);
  const shown = new Set(groups.flatMap((group) => [...all.filter((wallet) => wallet.group === group).slice(0, 1), ...buyersOf(group).slice(0, early)]));
  for (const wallet of all) if (shown.size < most) shown.add(wallet);
  // На телефоне мест мало, а крупнейшим монету часто переслали: купивших среди показанных не меньшая доля, чем в группе.
  for (const group of small ? timed : []) {
    const [buyers, own] = [buyersOf(group), all.filter((wallet) => wallet.group === group && shown.has(wallet))];
    const need = Math.ceil((own.length * buyers.length) / group.wallets.length) - own.filter(({ boughtAt }) => boughtAt).length;
    if (need <= 0) continue;
    for (const wallet of own.filter(({ boughtAt }) => !boughtAt).slice(-need)) shown.delete(wallet);
    for (const wallet of buyers.filter((buyer) => !shown.has(buyer)).slice(0, need)) shown.add(wallet);
  }
  const rest = all.filter((wallet) => !shown.has(wallet));
  // Много равных кошельков крупными кругами — это карта на три экрана: на карте со временем мельчают все вместе.
  const total = all.reduce((sum, wallet) => sum + (shown.has(wallet) ? wallet.share : 0), 0);
  const scale = Math.min((small ? 20 : 37) / Math.sqrt(all[0]?.share || 1), timed.length ? Math.sqrt((width * 75) / (total || 1)) : Infinity);
  type Own = (typeof all)[number];
  const radius = ({ share }: Own) => Math.max(least, scale * Math.sqrt(share));
  const place = (wallet: Own) => Math.max(radius(wallet) + 2, reach / 2);
  const ringed = (group: WalletGroup) => group.linked && group.wallets.length > 1;
  const dot = (wallet: Own, x: number, y: number) => {
    const { address, supplyPct, group } = wallet;
    return {
      address, r: radius(wallet), x, y, order: undefined as number | undefined,   // order — какой по счёту купил
      owns: supplyPct === null
        ? `one of ${group.wallets.length} wallets that hold ${sharePct(group.supplyPct)} together`
        : `holds ${sharePct(supplyPct)} of supply`,
    };
  };
  const labelOf = (group: WalletGroup) => {
    const what = `${sharePct(group.supplyPct)} of supply`;
    return ringed(group) ? `${group.wallets.length} linked wallets circled as one group, ${what}` : `${count(group.wallets.length, 'wallet')}, ${what}`;
  };
  /** Сколько кошельков группы не нарисовано: без этого число в её подписи спорит с рисунком. */
  const missing = (group: WalletGroup) => {
    const own = rest.filter((wallet) => wallet.group === group);
    const buyers = own.filter(({ boughtAt }) => boughtAt).length;
    if (!own.length) return null;
    if (!timed.includes(group)) return `Not drawn: ${count(own.length, 'wallet')}.`;
    return `Not drawn: ${[buyers && count(buyers, 'buyer'), own.length > buyers && `${own.length - buyers} by transfer`].filter(Boolean).join(', ')}.`;
  };
  /** Кучка, где место круга ничего не значит. */
  const heap = (own: Own[], group: WalletGroup, room: number) => {
    if (small && own.length) {
      const { spots, h } = honeycomb(own.map(() => 1 / 2), room);
      const left = Math.min(...spots.map(({ x }) => x)) - target / 2;
      const w = Math.max(...spots.map(({ x }) => x)) + target / 2 - left;
      return { w, h, dots: own.map((wallet, i) => dot(wallet, spots[i]!.x - left, spots[i]!.y + h / 2)) };
    }
    const [grow, pad] = ringed(group) ? [slack, edge] : [1, 0];
    const { rx, ry, circles } = pack(own.map(place), (room - pad * 2) / grow);
    const [w, h] = [(rx * grow + pad) * 2, (ry * grow + pad) * 2];
    return { w, h, dots: own.map((wallet, i) => dot(wallet, circles[i]!.x + w / 2 - rx, circles[i]!.y + h / 2 - ry)) };
  };
  const hoop = (own: Circle[], x: number, y: number, rx: number, ry: number) => (small ? loopAround(own) : ringAt(x, y, rx - 4, ry - 4));
  const ownOf = (group: WalletGroup) => all.filter((wallet) => wallet.group === group && shown.has(wallet));

  // Слева — по времени покупки, справа — кому монету переслали; у каждой группы свой ряд, шкала одна.
  const rows = timed.flatMap((group) => {
    const own = ownOf(group);
    const bought = own.filter(({ boughtAt }) => boughtAt).sort((a, b) => Date.parse(a.boughtAt!) - Date.parse(b.boughtAt!));
    return own.length ? [{ group, bought, sent: own.filter(({ boughtAt }) => !boughtAt) }] : [];
  });
  const buyers = rows.flatMap(({ bought }) => bought);
  // Запуск — первая покупка в отчёте, даже если этот кошелёк на карту не попал.
  const times = all.flatMap(({ boughtAt }) => (boughtAt ? [Date.parse(boughtAt)] : []));
  const launch = Math.min(...times);
  const after = ({ boughtAt }: Own) => Date.parse(boughtAt!) - launch;
  const last = Math.max(0, ...buyers.map(after));
  // Корень, а не сама доля: первые минуты важнее последних дней, на ровной шкале они слиплись бы.
  const way = (ms: number) => (last ? Math.sqrt(ms / last) : 0);
  const area = (own: Own[]) => own.reduce((sum, wallet) => sum + place(wallet) ** 2, 0);
  const sentTo = rows.flatMap(({ sent }) => sent);
  const sentText = small ? passed : passed.replace('\n', ' ');
  const passedWidth = Math.ceil(Math.max(...sentText.split('\n').map((line) => printWidth(line))));
  let room = buyers.length ? width : 0;
  if (buyers.length && sentTo.length) {
    const share = area(sentTo) / area([...buyers, ...sentTo]);
    // На телефоне — целыми местами под палец: иначе в узкой половине не хватит рядов.
    const wanted = small ? width - gutter - Math.round(share * Math.floor((width - gutter) / target)) * target : width * (1 - share);
    room = Math.min(Math.max(wanted, width * 0.25), width - gutter - passedWidth);
  }
  const line = small ? {
    ...honeycomb([], room),
    rows: rows.map(({ bought }) => {
      const { spots, h } = honeycomb(bought.map((wallet) => way(after(wallet))), room);
      return { circles: spots.sort((a, b) => a.x - b.x || a.y - b.y), ring: { x: 0, y: 0, rx: 0, ry: h / 2 } };   // купивший раньше — левее
    }),
  } : swarm(rows.map(({ bought }) => bought.map((wallet) => ({ size: place(wallet), at: way(after(wallet)) }))), room);
  const queue = new Map([...buyers].sort((a, b) => after(a) - after(b)).concat(sentTo).map(({ address }, i) => [address, i]));
  const right = room && sentTo.length ? room + gutter : 0;

  const lanes = rows.map(({ group, bought, sent }, i) => {
    const { circles, ring } = line.rows[i]!;
    const pile = heap(sent, group, width - right);
    const h = Math.max(bought.length ? ring.ry * 2 : 0, sent.length ? pile.h : 0);
    // Обе части стоят на нижнем краю ряда, ближе к подписям.
    const [left, top] = [right + (width - right - pile.w) / 2, h - pile.h];
    const dots = [
      ...bought.map((wallet, n) => dot(wallet, circles[n]!.x, circles[n]!.y - ring.y + h - ring.ry)),
      ...pile.dots.map((d) => ({ ...d, x: d.x + left, y: d.y + top })),
    ].map((d) => ({ ...d, order: queue.get(d.address) }));
    const rings = ringed(group) ? [
      ...(bought.length ? [{ of: 'bought', d: hoop(dots.slice(0, bought.length), ring.x, h - ring.ry, ring.rx, ring.ry) }] : []),
      ...(sent.length ? [{ of: 'sent', d: hoop(dots.slice(bought.length), left + pile.w / 2, h - pile.h / 2, pile.w / 2, pile.h / 2) }] : []),
    ] : [];
    // У группы два кольца — правое без подписи читалось бы как ещё одна группа.
    return { group, w: width, h, dots, label: labelOf(group), missing: missing(group), rings, twin: rings.length > 1, far: sent.length > 0 };
  });
  const others = groups.filter((group) => !timed.includes(group)).flatMap((group) => {
    const own = ownOf(group);
    if (!own.length) return [];
    const { w, h, dots } = heap(own, group, width);
    return [{ group, w, h, dots, label: labelOf(group), missing: missing(group), twin: false, far: false, rings: ringed(group) ? [{ of: 'all', d: hoop(dots, w / 2, h / 2, w / 2, h / 2) }] : [] }];
  });
  const marks = timeMarks(
    line.rows.flatMap(({ circles }, i) => circles.map(({ x }, n) => ({ x, after: after(rows[i]!.bought[n]!) }))),
    room, (ms) => line.from + way(ms) * (line.to - line.from),
  );
  const sent = sentTo.length ? { text: sentText, width: width - right } : null;
  // «Меньше» — только если доля каждого скрытого известна; на карте со временем среди скрытых бывают и равные показанным.
  const word = !timed.length && rest.every(({ supplyPct }) => supplyPct !== null) ? 'smaller' : 'more';
  const who = [rest.length, word, rest.every(({ group }) => group.linked) && 'linked', rest.length === 1 ? 'wallet is' : 'wallets are'].filter(Boolean).join(' ');
  // Мельчайшие нарисованы крупнее своей доли — подпись про площадь должна это сказать.
  const raised = all.some((wallet) => shown.has(wallet) && scale * Math.sqrt(wallet.share) < least);
  return { lanes, marks, sent, others, raised, even: all.some(({ supplyPct }) => supplyPct === null), rest: rest.length ? `${who} not drawn.` : null };
}
type Field = ReturnType<typeof lay>['others'][number];
const arrows: Record<string, readonly ['x' | 'y', 1 | -1]> = { ArrowLeft: ['x', -1], ArrowRight: ['x', 1], ArrowUp: ['y', -1], ArrowDown: ['y', 1] };

type Sold = ReadonlySet<string>;
/**
 * Кресты: у мелкого круга и штрих тоньше, поэтому крест с толщиной штриха остаётся внутри круга. Вместе с картой кресты
 * последние, после всех колец и подписей, и одним жестом: по одному с паузами заняли бы всё её время.
 */
const Crosses = ({ dots, written }: { dots: Field['dots']; written: Sold | null }) => (
  <g data-ink-whole={written === null ? Math.min(1_000, dots.length * 200) : undefined}>
    {dots.map(({ address, x, y, r }) => {
      const pen = Math.min(6, r * 0.4);
      return (
        <path key={address} className="ti-stroke" style={{ strokeWidth: pen }} d={crossAt(x, y, (r - pen / 2) * Math.SQRT1_2 - 0.9)} pathLength={1}
          data-ink={written?.has(address) ? undefined : 'strike'} data-ink-order={written === null ? 1 : undefined} />
      );
    })}
  </g>
);
/**
 * `written` — чьи кресты уже стоят, перо пишет остальные; `null` — ещё не обведено и кольцо.
 * `named` — имя уже у панели с кнопками вокруг: второй раз его не читаем.
 */
const Circles = ({ field: { group, w, h, dots, label, rings }, sold, written, named }: { field: Field; sold: Sold; written: Sold | null; named: boolean }) => (
  <svg viewBox={`0 0 ${w} ${h}`} {...(named ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label })}>
    {dots.map(({ address, x, y, r, order }) => (
      <circle key={address} className={group.linked ? 'ti-wallet-linked' : 'ti-wallet'} cx={x} cy={y} r={r}
        {...(written === null && order !== undefined && { 'data-ink': 'dot', 'data-ink-order': order })} />
    ))}
    <Crosses dots={dots.filter(({ address }) => sold.has(address))} written={written} />
    {/* Ключ — чьё кольцо, а не контур: он меняется с шириной, и новый штрих остался бы без своей очереди. */}
    {rings.map(({ of, d }) => <path key={of} className="ti-stroke ti-stroke-pen" d={d} pathLength={1} data-ink={written === null ? 'ring' : undefined} />)}
  </svg>
);

/**
 * Карта: нажатие на круг отдаёт адрес, что с ним делать — решает экран; без `onPress` — только рисунок. `sold` — кто продаёт
 * раньше пользователя. Внутри `Writing` перо пишет только новое: `written` — кто уже вычеркнут, `null` — ещё ничего не написано.
 */
export function WalletMap({ groups, sold, written = null, onPress }: { groups: WalletGroup[]; sold: Sold; written?: Sold | null; onPress?: (address: string) => void }) {
  const [box, width] = useSize<HTMLDivElement>(phone);
  const [look, setLook] = useState<string | null>(null);
  const reach = onPress ? target : 0;
  const { lanes, marks, sent, others, raised, even, rest } = useMemo(() => lay(groups, width, reach), [groups, width, reach]);
  // Tab заходит в группу один раз — на кружок, где был в прошлый раз; дальше ведут стрелки.
  const [stops, setStops] = useState<Record<string, string>>({});
  /** Следующий кружок в сторону стрелки: по порядку мест на этой оси, поэтому дойти можно до каждого. */
  const steer = (event: KeyboardEvent<HTMLElement>, dots: Field['dots'], from: string) => {
    const arrow = arrows[event.key];
    if (!arrow || event.altKey || event.ctrlKey || event.metaKey) return;   // Alt и стрелка — «назад» в браузере
    event.preventDefault();
    const [axis, way] = arrow;
    const across = axis === 'x' ? 'y' : 'x';
    const order = [...dots].sort((a, b) => a[axis] - b[axis] || a[across] - b[across]);
    const next = order[order.findIndex(({ address }) => address === from) + way];
    if (next) event.currentTarget.parentElement!.querySelectorAll<HTMLElement>('.w-dot')[dots.indexOf(next)]!.focus();
  };
  const seen = [...lanes, ...others].flatMap(({ dots }) => dots).find(({ address }) => address === look);
  const firstTwin = lanes.findIndex(({ twin }) => twin);
  /** `lane` — номер ряда на карте со временем. Шкала стоит под кружками первого: видно, к какой колонке относится каждое слово. */
  const draw = (field: Field, lane?: number) => {
    const stop = field.dots.find(({ address }) => address === stops[field.group.id]) ?? field.dots[0];
    return (
      <div key={field.group.id} className={cx('map-group', field.far && 'map-far')}>
        <div className="map-in" style={{ width: field.w, height: field.h }} {...(onPress && { role: 'toolbar', 'aria-label': field.label })}>
          <Circles field={field} sold={sold} written={written} named={!!onPress} />
          {onPress && field.dots.map(({ address, owns, x, y, r }) => {
            const size = Math.max(target, r * 2);
            return (
              <button key={address} type="button" className="w-dot" tabIndex={address === stop?.address ? 0 : -1} aria-pressed={sold.has(address)}
                aria-label={`${shortAddress(address)}, ${owns}. Sells before you`}
                style={{ left: x - size / 2, top: y - size / 2, width: size, height: size }}
                onPointerEnter={() => setLook(address)} onPointerLeave={() => setLook(null)}
                onFocus={() => { setLook(address); setStops((old) => ({ ...old, [field.group.id]: address })); }} onBlur={() => setLook(null)}
                onKeyDown={(event) => steer(event, field.dots, address)} onClick={() => onPress(address)} />
            );
          })}
        </div>
        {(lane === 0 || field.twin) && (
          <div className="map-in map-when" style={lane === 0 && marks.some(({ top }) => top) ? { minHeight: '2lh' } : undefined}>
            {lane === 0 && marks.map(({ text, ...at }) => <p key={text} style={at}>{text}</p>)}
            {sent && (field.twin
              ? <Pen as="p" ink={!written} className="map-sent" style={{ width: sent.width }}>{lane === firstTwin ? second : again}</Pen>
              : <p className="map-sent" style={{ width: sent.width }}>{sent.text}</p>)}
          </div>
        )}
        {field.group.note && <Pen as="p" ink={!written} className="map-note">{field.group.note}</Pen>}
        {field.missing && <p className="map-missing">{field.missing}</p>}
      </div>
    );
  };
  return (
    <div className="map print-base">
      {onPress && <p className="fine">Press a wallet to make it sell before you, press a crossed-out one to undo.</p>}
      <div className="map-groups" ref={box}>
        {lanes.map(draw)}
        {others.map((field) => draw(field))}
      </div>
      <p className="map-more">
        Each circle is a wallet, its area is its share of supply.{raised && ' The smallest are drawn larger, so you can see them.'}{marks.length > 0 && ' Left to right: when it first bought.'}
        {even && ' Where we know only the total of a group, each wallet without a known share counts as an equal part.'}
        {rest && ` ${rest}`}
      </p>
      {onPress && (
        <p className="map-foot">
          {seen && <><b>{shortAddress(seen.address)}</b>, {seen.owns}. {sold.has(seen.address) ? 'It sells first. Press to undo.' : 'Press it to make it sell.'}</>}
        </p>
      )}
    </div>
  );
}
