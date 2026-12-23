'use client';
// Связанные кошельки кругами: площадь — доля выпуска, группа обведена пером, проданный зачёркнут (ADR-0031).
// Известно, когда кошелёк купил, — на карте он стоит по времени (ADR-0032); нет — место круга ничего не значит.
import { useMemo, useState } from 'react';
import { Pen, printWidth, useSize } from './marks.tsx';
import { count, crossAt, penText, ringAt, sharePct, shortAddress } from './pen.ts';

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
const figure = 412;                     // ширина рисунка LinkedWallets
const slack = 1.05;                     // кольцо от руки местами заходит внутрь эллипса на 5%
const edge = 9;                         // просвет до кольца и половина его толщины
const gutter = 16;                      // между временем покупки и теми, кому монету переслали
const passed = 'got it\nby transfer';   // на широкой карте — в одну строку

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

const steps: [ms: number, name: string, counts: number[]][] = [
  [1_000, 'sec', [10, 30]], [60_000, 'min', [1, 2, 5, 10, 30]], [3_600_000, 'hour', [1, 3, 6, 12]], [86_400_000, 'day', [1, 2, 7, 30, 90, 365]],
];
const divisions = steps.flatMap(([ms, name, counts]) => counts.map((n) => ({ after: n * ms, text: `+${n} ${name}${ms > 60_000 && n > 1 ? 's' : ''}` })));

/**
 * Подписи времени: `launch` у первого кошелька, дальше круглые сроки. Деление стоит между теми, кто купил до него, и теми,
 * кто после; расталкивание их перемешало — деления нет, иначе подпись врёт.
 */
export function timeMarks(dots: { x: number; after: number }[], width: number, place: (after: number) => number) {
  if (!dots.length) return [];
  const marks: { text: string; left: number; width: number }[] = [];
  const put = (text: string, x: number) => {
    const w = Math.ceil(printWidth(text));
    const left = Math.min(Math.max(0, x - w / 2), width - w);
    if (marks.every((m) => left > m.left + m.width + gutter || left + w + gutter < m.left)) marks.push({ text, left, width: w });
  };
  put('launch', Math.min(place(0), ...dots.map(({ x }) => x)));
  for (const { after, text } of [...divisions].reverse()) {   // с конца: у запуска деления стоят тесно
    const [early, late] = [dots.filter((dot) => dot.after < after), dots.filter((dot) => dot.after >= after)];
    if (!late.length) continue;
    const [low, high] = [Math.max(...early.map(({ x }) => x)), Math.min(...late.map(({ x }) => x))];
    if (low <= high) put(text, Math.min(Math.max(place(after), low), high));
  }
  return marks.sort((a, b) => a.left - b.left);
}

/** Крупнейшие кошельки в одном масштабе, от каждой группы хотя бы один; `reach` — наименьшее место под круг. `byTime` — карта со временем покупки. */
function lay(groups: WalletGroup[], width: number, reach: number, byTime = true) {
  const all = groups
    .flatMap((group) => {
      // Без своей доли — поровну от того, что осталось после известных.
      const unknown = group.wallets.filter(({ supplyPct }) => supplyPct === null).length;
      const known = group.wallets.reduce((sum, { supplyPct }) => sum + (supplyPct ?? 0), 0);
      const equal = Math.max(0, group.supplyPct - known) / unknown;
      return group.wallets.map((wallet) => ({ ...wallet, group, share: wallet.supplyPct ?? equal }));
    })
    .sort((a, b) => b.share - a.share);
  const shown = new Set(groups.flatMap((group) => all.find((wallet) => wallet.group === group) ?? []));
  const small = width < 620;
  const timed = byTime ? groups.filter(({ wallets }) => wallets.some(({ boughtAt }) => boughtAt !== undefined)) : [];
  const most = timed.length ? timely[small ? 'phone' : 'wide'] : visible;
  for (const wallet of all) if (shown.size < most) shown.add(wallet);
  const rest = all.filter((wallet) => !shown.has(wallet));
  // Много равных кошельков крупными кругами — это карта на три экрана: на карте со временем мельчают все вместе.
  const total = all.reduce((sum, wallet) => sum + (shown.has(wallet) ? wallet.share : 0), 0);
  const scale = Math.min((small ? 20 : 37) / Math.sqrt(all[0]?.share || 1), timed.length ? Math.sqrt((width * 75) / (total || 1)) : Infinity);
  type Own = (typeof all)[number];
  const radius = ({ share }: Own) => Math.max(small ? 2.2 : 3, scale * Math.sqrt(share));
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
  /** Кучка, где место круга ничего не значит. */
  const heap = (own: Own[], group: WalletGroup, room: number) => {
    const [grow, pad] = ringed(group) ? [slack, edge] : [1, 0];
    const { rx, ry, circles } = pack(own.map(place), (room - pad * 2) / grow);
    const [w, h] = [(rx * grow + pad) * 2, (ry * grow + pad) * 2];
    return { w, h, dots: own.map((wallet, i) => dot(wallet, circles[i]!.x + w / 2 - rx, circles[i]!.y + h / 2 - ry)) };
  };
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
    room = Math.min(Math.max((width * area(buyers)) / area([...buyers, ...sentTo]), width * 0.25), width - gutter - passedWidth);
  }
  const line = swarm(rows.map(({ bought }) => bought.map((wallet) => ({ size: place(wallet), at: way(after(wallet)) }))), room);
  const queue = new Map([...buyers].sort((a, b) => after(a) - after(b)).concat(sentTo).map(({ address }, i) => [address, i]));
  const right = room && sentTo.length ? room + gutter : 0;

  const lanes = rows.map(({ group, bought, sent }, i) => {
    const { circles, ring } = line.rows[i]!;
    const pile = heap(sent, group, width - right);
    const h = Math.max(bought.length ? ring.ry * 2 : 0, sent.length ? pile.h : 0);
    const [left, top] = [right + (width - right - pile.w) / 2, (h - pile.h) / 2];
    const dots = [
      ...bought.map((wallet, n) => dot(wallet, circles[n]!.x, circles[n]!.y - ring.y + h / 2)),
      ...pile.dots.map((d) => ({ ...d, x: d.x + left, y: d.y + top })),
    ].map((d) => ({ ...d, order: queue.get(d.address) }));
    const rings = ringed(group) ? [
      ...(bought.length ? [{ of: 'bought', d: ringAt(ring.x, h / 2, ring.rx - 4, ring.ry - 4) }] : []),
      ...(sent.length ? [{ of: 'sent', d: ringAt(left + pile.w / 2, h / 2, pile.w / 2 - 4, pile.h / 2 - 4) }] : []),
    ] : [];
    return { group, w: width, h, dots, label: labelOf(group), rings };
  });
  const others = groups.filter((group) => !timed.includes(group)).flatMap((group) => {
    const own = ownOf(group);
    if (!own.length) return [];
    const { w, h, dots } = heap(own, group, width);
    return [{ group, w, h, dots, label: labelOf(group), rings: ringed(group) ? [{ of: 'all', d: ringAt(w / 2, h / 2, w / 2 - 4, h / 2 - 4) }] : [] }];
  });
  const marks = timeMarks(
    line.rows.flatMap(({ circles }, i) => circles.map(({ x }, n) => ({ x, after: after(rows[i]!.bought[n]!) }))),
    room, (ms) => line.from + way(ms) * (line.to - line.from),
  );
  if (sentTo.length) marks.push({ text: sentText, left: right + (width - right - passedWidth) / 2, width: passedWidth });
  // «Меньше» — только если доля каждого скрытого известна; на карте со временем среди скрытых бывают и равные показанным.
  const word = !timed.length && rest.every(({ supplyPct }) => supplyPct !== null) ? 'smaller wallet' : 'more wallet';
  return { lanes, marks, others, even: all.some(({ supplyPct }) => supplyPct === null), rest: rest.length ? `and ${count(rest.length, word)}` : null };
}
type Field = ReturnType<typeof lay>['others'][number];

type Sold = ReadonlySet<string>;
/** `written` — чьи кресты уже стоят, перо пишет остальные; `null` — ещё не обведено и кольцо. Без него рисунок не пишется. */
const Circles = ({ field: { group, w, h, dots, label, rings }, width = w, sold, written }: { field: Field; width?: number; sold?: Sold; written?: Sold | null }) => (
  <svg viewBox={`0 0 ${width} ${h}`} role="img" aria-label={label}>
    {dots.map(({ address, x, y, r, order }) => (
      <circle key={address} className={group.linked ? 'ti-wallet-linked' : 'ti-wallet'} cx={x} cy={y} r={r}
        {...(written === null && order !== undefined && { 'data-ink': 'dot', 'data-ink-order': order })} />
    ))}
    {dots.filter(({ address }) => sold?.has(address)).map(({ address, x, y, r }) => (
      <path key={address} className="ti-stroke ti-stroke-pen" d={crossAt(x, y, Math.max(9, r * 0.95))} pathLength={1} data-ink={written?.has(address) ? undefined : 'strike'} />
    ))}
    {/* Ключ — чьё кольцо, а не контур: он меняется с шириной, и новый штрих остался бы без своей очереди. */}
    {rings.map(({ of, d }) => <path key={of} className="ti-stroke ti-stroke-pen" d={d} pathLength={1} data-ink={written === null ? 'ring' : undefined} />)}
  </svg>
);

/** Одна группа рисунком, без нажатий. */
export function LinkedWallets({ group }: { group: WalletGroup }) {
  const { others: [field], rest } = useMemo(() => lay([group], figure, 0, false), [group]);
  if (!field) return null;
  return (
    <figure className="ti-linked">
      <Circles field={field} width={figure} />
      {rest && <p className="print-base">{rest}</p>}
      {group.note && <figcaption className="ti-pen pen-note">{penText(group.note)}</figcaption>}
    </figure>
  );
}

/**
 * Карта: нажатие на круг отдаёт адрес, что с ним делать — решает экран; без `onPress` — только рисунок. `sold` — кто продаёт
 * раньше пользователя. Внутри `Writing` перо пишет только новое: `written` — кто уже вычеркнут, `null` — ещё ничего не написано.
 */
export function WalletMap({ groups, sold, written = null, onPress }: { groups: WalletGroup[]; sold: Sold; written?: Sold | null; onPress?: (address: string) => void }) {
  const [box, width] = useSize<HTMLDivElement>(phone);
  const [look, setLook] = useState<string | null>(null);
  const reach = onPress ? target : 0;
  const { lanes, marks, others, even, rest } = useMemo(() => lay(groups, width, reach), [groups, width, reach]);
  const seen = [...lanes, ...others].flatMap(({ dots }) => dots).find(({ address }) => address === look);
  const draw = (field: Field) => (
    <div key={field.group.id} className="map-group">
      <div className="map-in" style={{ width: field.w, height: field.h }}>
        <Circles field={field} sold={sold} written={written} />
        {onPress && field.dots.map(({ address, owns, x, y, r }) => {
          const size = Math.max(target, r * 2);
          return (
            <button key={address} type="button" className="w-dot" aria-pressed={sold.has(address)}
              aria-label={`${shortAddress(address)}, ${owns}. Sells before you`}
              style={{ left: x - size / 2, top: y - size / 2, width: size, height: size }}
              onPointerEnter={() => setLook(address)} onPointerLeave={() => setLook(null)}
              onFocus={() => setLook(address)} onBlur={() => setLook(null)} onClick={() => onPress(address)} />
          );
        })}
      </div>
      {field.group.note && <Pen as="p" ink={!written}>{field.group.note}</Pen>}
    </div>
  );
  return (
    <div className="map print-base">
      <div className="map-groups" ref={box}>
        {lanes.map(draw)}
        {marks.length > 0 && <div className="map-in map-when">{marks.map(({ text, ...at }) => <p key={text} style={at}>{text}</p>)}</div>}
        {others.map(draw)}
      </div>
      {rest && <p className="map-more">{rest}</p>}
      <p className="map-more">
        Each circle is a wallet, its area is its share of supply.{marks[0]?.text === 'launch' && ' Left to right: when it first bought.'}
        {even && ' Where we know only the total of a group, each wallet without a known share counts as an equal part.'}
      </p>
      {onPress && (
        <p className="map-foot">
          {seen
            ? <><b>{shortAddress(seen.address)}</b>, {seen.owns}. {sold.has(seen.address) ? 'It sells before you.' : 'Tap it to make it sell.'}</>
            : 'Tap a wallet to make it sell before you.'}
        </p>
      )}
    </div>
  );
}
