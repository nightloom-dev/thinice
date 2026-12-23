'use client';
// Связанные кошельки кругами: площадь — доля выпуска, группа обведена пером, проданный зачёркнут (ADR-0031).
// Место круга ничего не значит: времени и цены покупки у нас нет (docs/design/LATER.md, L-1).
import { useMemo, useState } from 'react';
import { Pen, useSize } from './marks.tsx';
import { crossAt, penText, ringAt, sharePct, shortAddress } from './pen.ts';

export interface WalletGroup {
  id: string;
  linked: boolean;                      // связь доказана — обводим
  supplyPct: number;                    // вся группа
  wallets: { address: string; supplyPct: number | null }[];   // null — известна только доля всей группы
  note?: string;                        // слова пером под кругами
}

const visible = 60;                     // столько кругов читается и на телефоне
const target = 44;                      // место под палец
const phone = 335;                      // до измерения: страница с сервера не шире телефона
const figure = 412;                     // ширина рисунка LinkedWallets
const slack = 1.05;                     // кольцо от руки местами заходит внутрь эллипса на 5%
const edge = 9;                         // просвет до кольца и половина его толщины

/**
 * Круги с радиусами `sizes` без наложений внутри эллипса не шире `width`; крупные ближе к середине.
 * Случайности и тригонометрии нет, только точные по IEEE действия: сервер и любой браузер дают одно и то же.
 */
export function pack(sizes: number[], width: number) {
  const circles = sizes.map((size) => ({ x: 0, y: 0, r: Math.min(size, width * 0.4) }));
  const order = [...circles].sort((a, b) => b.r - a.r);
  // tall — высота эллипса к ширине. Не влезли — вытягиваем вниз.
  for (let tall = circles.length > 1 ? 0.6 : 1; ; tall *= 1.15) {
    order.forEach((circle, n) => {
      const placed = order.slice(0, n);
      const { r } = circle;
      let best = Infinity;
      // Из мест, где круг касается соседей и никого не задевает, — ближайшее к середине.
      const offer = (x: number, y: number) => {
        const far = x * x + (y / tall) ** 2;
        if (far >= best || placed.some((o) => (o.x - x) ** 2 + (o.y - y) ** 2 < (o.r + r - 1e-7) ** 2)) return;
        best = far;
        circle.x = x;
        circle.y = y;
      };
      if (!n) offer(0, 0);
      placed.forEach((a, i) => {
        const toA = a.r + r;
        for (const [x, y] of [[toA, 0], [-toA, 0], [0, toA], [0, -toA]] as const) offer(a.x + x, a.y + y);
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
    const middle = (k: 'x' | 'y') => (Math.min(...circles.map((c) => c[k] - c.r)) + Math.max(...circles.map((c) => c[k] + c.r))) / 2;
    const [mx, my] = [middle('x'), middle('y')];
    // Эллипс вокруг всех кругов: у каждого проверяем три точки края в сторону от середины.
    const rx = Math.max(0, ...circles.flatMap(({ x, y, r }) => [[r, 0], [0, r], [r * Math.SQRT1_2, r * Math.SQRT1_2]].map(([dx, dy]) =>
      Math.sqrt((Math.abs(x - mx) + dx!) ** 2 + ((Math.abs(y - my) + dy!) / tall) ** 2))));
    if (rx * 2 <= width) return { rx, ry: rx * tall, circles: circles.map(({ x, y, r }) => ({ x: x - mx + rx, y: y - my + rx * tall, r })) };
  }
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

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
  const shown = new Set(groups.flatMap((group) => all.find((wallet) => wallet.group === group) ?? []));
  for (const wallet of all) if (shown.size < visible) shown.add(wallet);
  const rest = all.filter((wallet) => !shown.has(wallet));
  const small = width < 620;
  const scale = (small ? 20 : 37) / Math.sqrt(all[0]?.share || 1);
  const fields = groups.flatMap((group) => {
    const own = all.filter((wallet) => wallet.group === group && shown.has(wallet));
    if (!own.length) return [];
    const ring = group.linked && group.wallets.length > 1;
    const [grow, pad] = ring ? [slack, edge] : [1, 0];
    const radii = own.map(({ share }) => Math.max(small ? 2.2 : 3, scale * Math.sqrt(share)));
    const { rx, ry, circles } = pack(radii.map((r) => Math.max(r + 2, reach / 2)), (width - pad * 2) / grow);
    const [w, h] = [(rx * grow + pad) * 2, (ry * grow + pad) * 2];
    const dots = own.map(({ address, supplyPct }, i) => ({
      address, r: radii[i]!, x: circles[i]!.x + w / 2 - rx, y: circles[i]!.y + h / 2 - ry,
      owns: supplyPct === null
        ? `one of ${group.wallets.length} wallets that hold ${sharePct(group.supplyPct)} together`
        : `holds ${sharePct(supplyPct)} of supply`,
    }));
    const what = `${sharePct(group.supplyPct)} of supply`;
    const label = ring ? `${group.wallets.length} linked wallets circled as one group, ${what}` : `${count(group.wallets.length, 'wallet')}, ${what}`;
    return [{ group, w, h, dots, label, ring: ring ? ringAt(w / 2, h / 2, w / 2 - 4, h / 2 - 4) : null }];
  });
  // «Меньше» — только если доля каждого скрытого известна.
  const word = rest.every(({ supplyPct }) => supplyPct !== null) ? 'smaller wallet' : 'more wallet';
  return { fields, even: all.some(({ supplyPct }) => supplyPct === null), rest: rest.length ? `and ${count(rest.length, word)}` : null };
}
type Field = ReturnType<typeof lay>['fields'][number];

type Sold = ReadonlySet<string>;
/** `written` — чьи кресты уже стоят, перо пишет остальные; `null` — ещё не обведено и кольцо. Без него рисунок не пишется. */
const Circles = ({ field: { group, w, h, dots, label, ring }, width = w, sold, written }: { field: Field; width?: number; sold?: Sold; written?: Sold | null }) => (
  <svg viewBox={`0 0 ${width} ${h}`} role="img" aria-label={label}>
    {dots.map(({ address, x, y, r }) => <circle key={address} className={group.linked ? 'ti-wallet-linked' : 'ti-wallet'} cx={x} cy={y} r={r} />)}
    {dots.filter(({ address }) => sold?.has(address)).map(({ address, x, y, r }) => (
      <path key={address} className="ti-stroke ti-stroke-pen" d={crossAt(x, y, Math.max(9, r * 0.95))} pathLength={1} data-ink={written?.has(address) ? undefined : 'strike'} />
    ))}
    {ring && <path className="ti-stroke ti-stroke-pen" d={ring} pathLength={1} data-ink={written === null ? 'ring' : undefined} />}
  </svg>
);

/** Одна группа рисунком, без нажатий. */
export function LinkedWallets({ group }: { group: WalletGroup }) {
  const { fields: [field], rest } = useMemo(() => lay([group], figure, 0), [group]);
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
  const { fields, even, rest } = useMemo(() => lay(groups, width, reach), [groups, width, reach]);
  const seen = fields.flatMap(({ dots }) => dots).find(({ address }) => address === look);
  return (
    <div className="map print-base">
      <div className="map-groups" ref={box}>
        {fields.map((field) => (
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
        ))}
      </div>
      {rest && <p className="map-more">{rest}</p>}
      <p className="map-more">
        Each circle is a wallet, its area is its share of supply.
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
