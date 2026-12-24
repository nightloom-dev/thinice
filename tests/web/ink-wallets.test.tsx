import { readFileSync } from 'node:fs';
import { type ComponentProps, isValidElement, type ReactNode, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import { loopAround, pack, swarm, timeMarks, type WalletGroup, WalletMap } from '../../components/ink/wallets.tsx';
import { browser, click, type El } from './dom.ts';
import { fontWidth } from './font.ts';
import { text } from './text';

const address = (i: number) => `0x${i.toString(16).padStart(64, 'a')}`;
const group = (over: Partial<WalletGroup> & { shares: (number | null)[]; from?: number }): WalletGroup => {
  const { shares, from = 0, ...rest } = over;
  return { id: 'linked-1', linked: true, supplyPct: 12, wallets: shares.map((supplyPct, i) => ({ address: address(from + i), supplyPct })), ...rest };
};
const none: ReadonlySet<string> = new Set();
const map = (groups: WalletGroup[], sold = none) => html(<WalletMap groups={groups} sold={sold} onPress={() => {}} />);
const count = (markup: string, part: string) => markup.split(part).length - 1;
/** Самый узкий просвет между кругами. Одним числом: `expect` на каждую из 80 000 пар под нагрузкой не укладывался в 5 с. */
const narrowest = (circles: { x: number; y: number; r: number }[]) => {
  let gap = Infinity;
  circles.forEach((a, i) => { for (const b of circles.slice(i + 1)) gap = Math.min(gap, Math.hypot(a.x - b.x, a.y - b.y) - a.r - b.r); });
  return gap;
};

/** Точки вдоль контура из одних кривых `C`: по 21 на каждую. */
const trace = (d: string) => {
  const [first, ...parts] = d.slice(1).split('C').map((part) => part.trim().split(' ').map(Number));
  let [px, py] = first as [number, number];
  return (parts as [number, number, number, number, number, number][]).flatMap(([ax, ay, bx, by, x, y]) => {
    const [fromX, fromY] = [px, py];
    [px, py] = [x, y];
    return Array.from({ length: 21 }, (_, i) => {
      const t = i / 20;
      const at = (a: number, b: number, c: number, e: number) => (1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t * t * c + t ** 3 * e;
      return [at(fromX, ax, bx, x), at(fromY, ay, by, y)] as const;
    });
  });
};

// 400 кругов — настоящий счёт: 0,6 с на свободной машине, больше 5 с на занятой. Скорость здесь не проверяем.
describe('укладка кругов', { timeout: 30_000 }, () => {
  const sizes = {
    'шесть разных': [37, 30, 22, 22, 9, 3],
    '60 одинаковых': Array.from({ length: 60 }, () => 24),
    '400 по убыванию': Array.from({ length: 400 }, (_, i) => 20 / Math.sqrt(i + 1) + 2),
    'крупные вперемешку': [4, 40, 4, 40, 4, 40],
    'два больше ширины': [900, 900],
    'один': [20],
  };
  test.each(Object.entries(sizes).flatMap(([name, list]) => [335, 1100].map((width) => [name, width, list] as const)))(
    '%s на %i px: без наложений и не шире', (_, width, list) => {
      const { circles, rx, ry } = pack(list, width);
      expect(circles).toHaveLength(list.length);
      expect(rx * 2).toBeLessThanOrEqual(width);
      expect(narrowest(circles)).toBeGreaterThanOrEqual(-1e-6);
      circles.forEach((a) => {
        expect(a.x - a.r).toBeGreaterThanOrEqual(-1e-6);
        expect(a.x + a.r).toBeLessThanOrEqual(width + 1e-6);
        expect(a.y - a.r).toBeGreaterThanOrEqual(-1e-6);
        expect(a.y + a.r).toBeLessThanOrEqual(ry * 2 + 1e-6);
      });
    });

  test('порядок ответа — порядок входа, повтор даёт то же самое', () => {
    const list = sizes['крупные вперемешку'];
    expect(pack(list, 335).circles.map(({ r }) => r)).toEqual(list);
    for (const again of Object.values(sizes)) expect(pack(again, 335)).toEqual(pack(again, 335));
  });

  test('пусто — без NaN', () => expect(pack([], 335)).toEqual({ rx: 0, ry: 0, circles: [] }));
});

describe('карта кошельков', () => {
  test('площадь круга — доля выпуска, в одном масштабе у всех групп', () => {
    const markup = map([group({ shares: [8, 2] }), group({ id: 'holder', linked: false, supplyPct: 4, shares: [4], from: 9 })]);
    const r = [...markup.matchAll(/<circle[^>]* r="([\d.]+)"/g)].map((m) => Number(m[1]));
    expect(r).toHaveLength(3);
    expect(r[0]! ** 2 / r[1]! ** 2).toBeCloseTo(4);
    expect(r[0]! ** 2 / r[2]! ** 2).toBeCloseTo(2);
  });

  test('пером обведена только связанная группа, кошелёк вне связей — пустой круг', () => {
    const linked = map([group({ shares: [8, 2, 2], note: '3 wallets — one owner' })]);
    expect(count(linked, 'ti-stroke-pen')).toBe(1);
    expect(linked).toContain('role="toolbar" aria-label="3 linked wallets circled as one group, 12% of supply"');
    expect(count(linked, '3 linked wallets circled')).toBe(1);   // имя у панели с кнопками, рисунок внутри неё скрыт
    expect(linked).toMatch(/<svg[^>]* aria-hidden="true"/);
    expect(html(<WalletMap groups={[group({ shares: [8, 2, 2] })]} sold={none} />)).toMatch(/<svg[^>]* role="img" aria-label="3 linked wallets circled/);
    expect(text(linked)).toContain('3 wallets - one owner');
    const alone = map([group({ linked: false, supplyPct: 7.5, shares: [7.5] })]);
    expect(alone).not.toContain('ti-stroke');
    expect(alone).toContain('class="ti-wallet"');
    expect(alone).toContain('aria-label="1 wallet, 7.5% of supply"');
  });

  test('проданный зачёркнут и нажат, подпись — адрес и доля', () => {
    const groups = [group({ shares: [8, 0.002, 2] })];
    const markup = map(groups, new Set([address(1)]));
    expect(count(markup, 'data-ink="ring"')).toBe(1);
    expect(count(markup, 'data-ink="strike"')).toBe(1);
    expect(count(markup, 'aria-pressed="true"')).toBe(1);
    expect(markup).toContain('aria-pressed="true" aria-label="0xaaaa…aaa1, holds under 0.01% of supply. Sells before you"');
    expect(count(map(groups), 'aria-pressed="false"')).toBe(3);
  });

  test('доли по адресам неизвестны: круги одинаковые, подпись про всю группу, под картой объяснение', () => {
    const markup = map([group({ shares: [null, null, null, null] })]);
    expect(new Set([...markup.matchAll(/ r="([\d.]+)"/g)].map((m) => m[1])).size).toBe(1);
    expect(markup).toContain('one of 4 wallets that hold 12% together');
    expect(markup).not.toContain('holds 3%');
    expect(text(markup)).toContain('we know only the total of a group');
    expect(text(map([group({ shares: [8, 4] })]))).not.toContain('only the total');
  });

  test('400 кошельков: рисуем крупнейшие, скрытые посчитаны строкой', () => {
    const shares = Array.from({ length: 390 }, (_, i) => (i + 1) / 100);
    const markup = map([group({ shares }), group({ id: 'b', linked: false, shares: Array.from({ length: 10 }, () => 9), from: 390 })]);
    const drawn = count(markup, '<button');
    expect(count(markup, '<circle')).toBe(drawn);
    expect(text(markup)).toContain(`${400 - drawn} smaller linked wallets are not drawn.`);   // все скрытые — из связанной группы
    expect(markup).toContain('holds 3.9% of supply');  // крупнейший стоит последним во входе
    expect(markup).not.toContain('holds 0.01% of supply');
    // Доли неизвестны — «меньше» было бы догадкой.
    expect(text(map([group({ shares: shares.map(() => null) })]))).toContain(`${390 - drawn} more linked wallets are not drawn.`);
    expect(text(map([group({ shares: shares.slice(0, drawn + 1) })]))).toContain('1 smaller linked wallet is not drawn.');
    expect(map([group({ shares: [1, 2, 3] })])).not.toMatch(/smaller|not drawn|Not drawn/);
  });

  test('у каждой группы хотя бы один круг, даже если она мельче всех видимых; кругов не больше 60', () => {
    const big = group({ shares: Array.from({ length: 390 }, () => null), supplyPct: 6.69 });
    const tiny = group({ id: 'creator', shares: Array.from({ length: 8 }, () => null), supplyPct: 0.0131, from: 390, note: 'the creator’s 8 wallets' });
    const markup = map([big, tiny]);
    expect(count(markup, '<circle')).toBe(60);
    expect(markup).toContain('aria-label="8 linked wallets circled as one group, 0.01% of supply"');
    expect(markup).toContain('one of 8 wallets that hold 0.01% together');
    expect(text(markup)).toContain('the creator’s 8 wallets');
    expect(text(markup)).toContain('338 more linked wallets are not drawn.');
  });

  test('часть долей известна — остальным поровну остаток, а не средняя по группе', () => {
    const r = [...map([group({ shares: [8, null, null] })]).matchAll(/<circle[^>]* r="([\d.]+)"/g)].map((m) => Number(m[1]));
    expect(r[0]! ** 2 / r[1]! ** 2).toBeCloseTo(4);   // 12 − 8 на двоих
    expect(r[1]).toBe(r[2]);
  });

  test('нулевые доли и пустой список не роняют рисунок', () => {
    for (const groups of [[group({ supplyPct: 0, shares: [0, 0, 0] })], [group({ supplyPct: 0, shares: [null, null] })], [group({ shares: [] })], []]) {
      expect(map(groups)).not.toMatch(/NaN|Infinity/);
    }
  });

  test('нажатие отдаёт полный адрес именно этого круга; места под палец не меньше 44 px и не накрывают друг друга', () => {
    const onPress = vi.fn();
    const buttons: ComponentProps<'button'>[] = [];
    // Без DOM: серверный рендер выполняет хуки, кнопки берём из живого дерева.
    const visit = (node: ReactNode): void => {
      if (Array.isArray(node)) return node.forEach(visit);
      if (!isValidElement<{ children?: ReactNode }>(node)) return;
      if (node.type === 'button') buttons.push(node.props as ComponentProps<'button'>);
      visit(node.props.children);
    };
    const groups = [group({ shares: [0.01, 8, 0.02, 3, 0.01, 0.01] })];
    function Probe() {
      const tree = WalletMap({ groups, sold: none, onPress });
      visit(tree);
      return tree;
    }
    html(<Probe />);
    expect(buttons).toHaveLength(6);
    for (const button of buttons) button.onClick!({} as never);
    expect(onPress.mock.calls.map(([a]) => a as string).sort()).toEqual(groups[0]!.wallets.map((w) => w.address).sort());
    expect(buttons[0]!['aria-label']).toContain('holds 8%');
    expect(onPress.mock.calls[0]).toEqual([address(1)]);
    const spots = buttons.map(({ style }) => {
      const { left, top, width } = style as Record<'left' | 'top' | 'width', number>;
      return { x: left + width / 2, y: top + width / 2, r: width / 2 };
    });
    spots.forEach((a, i) => {
      expect(a.r).toBeGreaterThanOrEqual(22);
      for (const b of spots.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(a.r + b.r - 1e-6);
    });
  });
});

describe('карта по времени покупки', () => {
  const at = (seconds: number) => new Date(Date.UTC(2026, 0, 1) + seconds * 1_000).toISOString();
  /** Кошелёк: доля и секунда покупки; null — монету переслали. */
  const timed = (wallets: [number, number | null][], over: Partial<WalletGroup> = {}, from = 0): WalletGroup => ({
    id: 'linked-1', linked: true, supplyPct: 12, ...over,
    wallets: wallets.map(([supplyPct, s], i) => ({ address: address(from + i), supplyPct, boughtAt: s === null ? null : at(s) })),
  });
  const circles = (markup: string) => [...markup.matchAll(/<circle[^>]* cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]), r: Number(m[3]) }));

  test('площадь растёт с остатком, проданный в ноль — самый мелкий, но виден', () => {
    const [a, b, zero] = circles(map([timed([[8, 0], [2, 60], [0, 120]])]));
    expect(a!.r ** 2 / b!.r ** 2).toBeCloseTo(4);
    expect(zero!.r).toBeGreaterThan(0);
    expect(zero!.r).toBeLessThan(b!.r);
  });

  test('слева направо и в разметке — порядок покупки, кому переслали — в конце и правее всех', () => {
    const markup = map([timed([[1, 3_600], [5, null], [3, 0], [0.1, null], [0.5, 600]])]);
    expect([...markup.matchAll(/data-ink="dot" data-ink-order="(\d+)"/g)].map((m) => Number(m[1]))).toEqual([0, 1, 2, 3, 4]);
    const spots = circles(markup);
    expect(spots[0]!.x).toBeLessThan(spots[1]!.x);
    expect(spots[1]!.x).toBeLessThan(spots[2]!.x);
    for (const sent of spots.slice(3)) expect(sent.x).toBeGreaterThan(spots[2]!.x);
    expect(spots[0]!.r).toBeGreaterThan(spots[1]!.r);        // первым купил тот, у кого 3%
    expect(count(markup, 'ti-stroke-pen')).toBe(2);          // у каждой кучки своё кольцо
    expect(text(markup)).toMatch(/launch.*same group, got coins by transfer/);
    expect(text(markup)).not.toMatch(/got it\s+by transfer/);   // то же самое второй раз
    expect(text(markup)).toContain('Left to right: when it first bought.');
  });

  test('у связанной группы два кольца — правое подписано; одно кольцо или без колец — подписи нет', () => {
    const second = 'same group, got coins by transfer';
    const said = (wallets: [number, number | null][], over?: Partial<WalletGroup>) => text(map([timed(wallets, over)]));
    expect(said([[4, 0], [3, 20], [2, null], [1, null]])).toContain(second);
    for (const wallets of [[[4, 0], [3, 20]], [[4, null], [3, null]], [[4, 0]]] as [number, number | null][][]) expect(said(wallets)).not.toContain(second);
    expect(said([[4, 0], [3, 20], [2, null]], { id: 'holder', linked: false })).not.toContain(second);
  });

  test('второе кольцо подписано у каждой группы: у первой целиком, дальше коротко; шкала — одна', () => {
    const both: [number, number | null][] = [[4, 0], [3, 20], [2, null], [1, null]];
    const [, first, next] = map([timed(both, { note: 'first' }), timed(both, { id: 'creator', note: 'next' }, 10)]).split(/class="map-group(?=[ "])/);
    expect(text(first!)).toMatch(/launch.*same group, got coins by transfer first/);
    expect(text(next!)).toMatch(/by transfer next/);
    expect(text(next!)).not.toContain('same group');
    expect(text(next!)).not.toContain('launch');
    // Первая только купила: под её колонкой справа — печать, перо объясняет ту, у которой второе кольцо.
    const [, bought, two] = map([timed([[4, 0], [3, 20]]), timed(both, { id: 'creator' }, 10)]).split(/class="map-group(?=[ "])/);
    expect(text(bought!)).toMatch(/launch.*got it\s+by transfer/);
    expect(text(two!)).toContain('same group, got coins by transfer');
  });

  test('телефон: крест вместе с толщиной штриха — внутри своего круга и не ближе 3 px к кольцу', () => {
    const ringPen = Number(readFileSync('components/ink/tokens.css', 'utf8').match(/--stroke-pen: ([\d.]+)px/)![1]);
    const wallets = (boughtAt: (i: number) => number | null) => timed(Array.from({ length: 390 }, (_, i): [number, number | null] => [5 / (i + 1), boughtAt(i)]));
    const cases = [[wallets((i) => (i % 5 ? null : i * 7)), 2], [wallets((i) => (i === 5 ? 0 : null)), 2], [wallets((i) => i), 1], [group({ shares: Array.from({ length: 390 }, () => null) }), 1]] as const;
    for (const [one, loops] of cases) {
      const markup = map([one], new Set(one.wallets.map((wallet) => wallet.address)));
      const dots = circles(markup);
      const crosses = [...markup.matchAll(/style="stroke-width:([\d.]+)" d="M([\d.]+) ([\d.]+)l([\d.]+) ([\d.]+)M([\d.]+) ([\d.]+)l(-[\d.]+) ([\d.]+)"/g)].map((m) => {
        const [pen, x, y, dx, dy, x2, y2, dx2, dy2] = m.slice(1).map(Number) as [number, number, number, number, number, number, number, number, number];
        return { half: pen / 2, tips: [[x, y], [x + dx, y + dy], [x2, y2], [x2 + dx2, y2 + dy2]] as const };
      });
      expect(crosses).toHaveLength(dots.length);
      const rings = [...markup.matchAll(/ti-stroke-pen" d="([^"]*)"/g)].map((m) => trace(m[1]!));
      expect(rings).toHaveLength(loops);
      let [inside, gap] = [Infinity, Infinity];
      crosses.forEach(({ half, tips }, i) => {
        for (const [x, y] of tips) {
          inside = Math.min(inside, dots[i]!.r - Math.hypot(x - dots[i]!.x, y - dots[i]!.y) - half);
          for (const [rx, ry] of rings.flat()) gap = Math.min(gap, Math.hypot(x - rx, y - ry) - half - ringPen / 2);
        }
      });
      expect(inside).toBeGreaterThanOrEqual(0);
      expect(gap).toBeGreaterThan(3);
    }
  });

  test('порядок появления — общий на все группы; после первого письма кружки не движутся', () => {
    const groups = [timed([[4, 0], [3, 20]]), timed([[2, 10], [1, 30]], { id: 'creator' }, 10)];
    expect([...map(groups).matchAll(/data-ink-order="(\d+)"/g)].map((m) => Number(m[1]))).toEqual([0, 2, 1, 3]);
    expect(html(<WalletMap groups={groups} sold={none} written={none} onPress={() => {}} />)).not.toContain('data-ink="dot"');
  });

  test('покупок не нашли — шкалы нет; времени не знаем — «переслали» не пишем', () => {
    const sent = text(map([timed([[4, null], [3, null]])]));
    expect(sent).toMatch(/got it\s+by transfer/);
    expect(sent).not.toMatch(/launch|Left to right/);
    const old = map([group({ shares: [8, 4] })]);
    expect(text(old)).not.toMatch(/launch|by transfer|Left to right/);
    expect(old).not.toContain('data-ink="dot"');
  });

  test('телефон, все купившие в одном столбце: `launch` в разметке раньше срока под ним, легенда о времени на месте', () => {
    // Срок шире `launch` и начинается левее: порядок по краю поставил бы его первым и для чтения с экрана.
    const wallets = (second: number): [number, number | null][] => [[1, second], ...Array.from({ length: 5 }, (): [number, null] => [1, null])];
    const markup = map([timed(wallets(0)), timed(wallets(4 * 3_600), { id: 'creator' }, 10)]);
    const [launch, term] = [...markup.matchAll(/<p style="left:([\d.]+)(?:px)?;width:\d+px(;top:1lh)?">([^<]+)</g)].map(([, left, below, name]) => ({ left: Number(left), below: !!below, name }));
    expect(launch).toMatchObject({ name: 'launch', below: false });
    expect(term).toMatchObject({ name: '+3 hours', below: true });
    expect(term!.left).toBeLessThan(launch!.left);
    expect(text(markup)).toContain('Left to right: when it first bought.');
  });

  test('390 кошельков на телефоне: ничего не шире карты, места под палец не накрываются, скрытые посчитаны', () => {
    const wallets = Array.from({ length: 390 }, (_, i): [number, number | null] => [5 / (i + 1), i % 5 ? i * 7 : null]);
    const markup = map([timed(wallets), group({ id: 'holder', linked: false, supplyPct: 1, shares: [1], from: 500 })]);
    const row = circles(markup.split('map-group')[2]!.split('map-when')[0]!);
    expect(row).toHaveLength(39);
    for (const [i, a] of row.entries()) {
      expect(a.x - 22).toBeGreaterThanOrEqual(0);
      expect(a.x + 22).toBeLessThanOrEqual(335);
      for (const b of row.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(44 - 1e-6);
    }
    for (const [, left, width] of markup.matchAll(/<p style="left:([\d.]+)(?:px)?;width:([\d.]+)px"/g)) expect(Number(left) + Number(width)).toBeLessThanOrEqual(335);
    expect(text(markup)).toContain('351 more linked wallets are not drawn.');
  });

  test('телефон: поле не выше экрана в 375 px и кружок не мельче 14 px, сколько бы из 40 ни получили монету переводом', () => {
    for (let sent = 0; sent <= 40; sent++) {
      // Все 40 видимых — крупнейшие: купивших больше, чем среди них, в группе нет. Половина времён слиплась у запуска.
      const markup = map([timed(Array.from({ length: 390 }, (_, i): [number, number | null] => [5 / (i + 1), i < sent || i >= 40 ? null : i % 2 ? 0 : i * 60]))]);
      expect(Number(markup.match(/class="map-in" style="width:335px;height:([\d.]+)px"/)![1])).toBeLessThanOrEqual(375);
      const dots = circles(markup);
      expect(dots).toHaveLength(40);
      expect(Math.min(...dots.map(({ r }) => r))).toBeGreaterThanOrEqual(7);
      expect(narrowest(dots.map((dot) => ({ ...dot, r: 22 })))).toBeGreaterThanOrEqual(-1e-6);
      for (const { x } of dots) expect(Math.abs(x - 335 / 2)).toBeLessThanOrEqual(335 / 2 - 22);
      expect(text(markup)).toContain('350 more linked wallets are not drawn.');
      expect(text(markup)).toContain('The smallest are drawn larger, so you can see them.');
      expect([...markup.matchAll(/data-ink-order="(\d+)"/g)].map((m) => Number(m[1]))).toEqual(dots.map((_, i) => i));
      const bought = dots.slice(0, 40 - sent).map(({ x }) => x);
      expect(bought).toEqual([...bought].sort((a, b) => a - b));
    }
  });

  /** Как у LOFI: 66 из 390 купили за 108 секунд и почти всё продали, крупнейшим монету переслали. У создателя 5 из 8. */
  const lofi = [
    timed(Array.from({ length: 390 }, (_, i): [number, number | null] => (i < 324 ? [0.02, null] : [0.0001 * (i - 323), (i - 324) * 1.66])), { supplyPct: 6.69, note: '66 bought in 108 seconds' }),
    timed([[0.004, null], [0.003, null], [0.002, null], [0.001, 0], [0.0009, 1], [0.0008, 1], [0.0007, 2], [0.0006, 3]], { id: 'creator', supplyPct: 0.0131, note: '5 bought in 3 seconds' }, 390),
  ];
  /** Ряды карты: кружки, из них купившие — их в разметке подписывает доля, — и слова под рядом. */
  const lanes = (markup: string, groups: WalletGroup[]) => markup.split(/class="map-group(?=[ "])/).slice(1).map((part, i) => {
    const own = [...part.matchAll(/<button[^>]*aria-label="0x\S+ holds (.*?) of supply/g)];
    const [buyers, sent] = [true, false].map((bought) => groups[i]!.wallets.filter(({ boughtAt }) => !!boughtAt === bought).length) as [number, number];
    const missing = part.match(/class="map-missing">Not drawn: (?:(\d+) buyers?)?(?:, )?(?:(\d+) by transfer)?\./);
    return { dots: circles(part), buttons: own.length, buyers, sent, hidden: [Number(missing?.[1] ?? 0), Number(missing?.[2] ?? 0)] as const, said: text(part) };
  });

  test('телефон: купивших среди кружков не меньшая доля, чем в группе, и не меньше трёх; мельче 14 px нет', () => {
    const markup = map(lofi);
    const [big, creator] = lanes(markup, lofi);
    for (const { dots, buttons, buyers, sent, hidden } of [big!, creator!]) {
      const shown = buyers - hidden[0];
      expect(dots.length).toBeGreaterThan(0);
      expect(buttons).toBe(dots.length);
      expect(shown + sent - hidden[1]).toBe(dots.length);      // подпись сходится с рисунком
      expect(shown / dots.length).toBeGreaterThanOrEqual(buyers / (buyers + sent));
      expect(shown).toBeGreaterThanOrEqual(3);
      expect(Math.min(...dots.map(({ r }) => r))).toBeGreaterThanOrEqual(7);
      for (const { x } of dots) expect(Math.abs(x - 335 / 2)).toBeLessThanOrEqual(335 / 2 - 22);
    }
    expect(big!.dots.length + creator!.dots.length).toBeLessThanOrEqual(40);
    expect(big!.said).toMatch(/66 bought in 108 seconds Not drawn: \d+ buyers, \d+ by transfer\./);
    // Колонка купивших — 99 px: последний срок стоит под `launch`, место под вторую строку занято.
    expect(big!.said).toMatch(/launch \+1 min same group/);
    expect(markup).toMatch(/class="map-in map-when" style="min-height:2lh"><p style="left:[\d.]+px;width:\d+px">launch<\/p><p style="left:[\d.]+px;width:\d+px;top:1lh">\+1 min</);
    // Меньше трёх купивших — видно всех; только купившие — вытеснять некого.
    const few = [timed(Array.from({ length: 100 }, (_, i): [number, number | null] => [100 - i, i < 98 ? null : i]))];
    expect(lanes(map(few), few)[0]!.hidden).toEqual([0, 60]);
    const all = [timed(Array.from({ length: 100 }, (_, i): [number, number | null] => [100 - i, i]))];
    expect(lanes(map(all), all)[0]).toMatchObject({ hidden: [60, 0] });
    expect(text(map(all))).toContain('Not drawn: 60 buyers.');
  });

  test('скрытые — одной строкой в легенде; «linked» — только когда все они из связанных групп', () => {
    const said = (groups: WalletGroup[]) => text(map(groups));
    const legend = map(lofi).match(/<p class="map-more">(.*?)<\/p>/g)!;
    expect(legend).toHaveLength(1);
    expect(text(legend[0]!)).toMatch(/^Each circle is a wallet.* \d+ more linked wallets are not drawn\.$/);
    const many = (from: number, linked: boolean) => timed(Array.from({ length: 60 }, (_, i): [number, number] => [1, i]), { id: `g${from}`, linked }, from);
    expect(said([many(0, true), many(60, false)])).toMatch(/ \d+ more wallets are not drawn\./);
    expect(said([many(0, true), many(60, true)])).toMatch(/ \d+ more linked wallets are not drawn\./);
    expect(said([timed([[4, 0], [3, 20]])])).not.toMatch(/not drawn/i);
  });

  test('телефон, доли и время неизвестны: 60 кружков тоже не выше экрана', () => {
    const markup = map([group({ shares: Array.from({ length: 390 }, () => null) })]);
    expect(count(markup, '<circle')).toBe(60);
    expect(Number(markup.match(/class="map-in" style="width:[\d.]+px;height:([\d.]+)px"/)![1])).toBeLessThanOrEqual(375);
    expect(text(markup)).not.toContain('drawn larger');
  });

  test('петля обходит каждый кружок, не задевая', () => {
    const shapes = [[[0, 0, 20]], [[0, 0, 7], [44, 0, 20]], [[0, 0, 20], [150, -115, 7], [290, -115, 7], [290, 115, 7], [150, 76, 12]], [[0, 0, 7], [0, 300, 7], [44, 150, 20]]];
    for (const shape of shapes) {
      const own = shape.map(([x, y, r]) => ({ x: x!, y: y!, r: r! }));
      for (const [x, y] of trace(loopAround(own))) for (const dot of own) expect(Math.hypot(x - dot.x, y - dot.y)).toBeGreaterThan(dot.r + 2);
    }
  });

  test('петля — овал от руки: в стыках дуг нет излома, каждая длинная сторона выпуклая', () => {
    // Соты телефона: шаг 44 px, ряды через 38,2 px, первый и последний короче.
    const comb = [4, 5, 4, 5, 4, 5, 2].flatMap((n, row) => Array.from({ length: n }, (_, i) => ({ x: (i - (n - 1) / 2) * 44, y: row * 38.2, r: 7 })));
    const points = trace(loopAround(comb));
    const turn = (a: readonly number[], b: readonly number[]) => Math.atan2(a[0]! * b[1]! - a[1]! * b[0]!, a[0]! * b[0]! + a[1]! * b[1]!) * 180 / Math.PI;
    const step = (i: number) => [points[i + 1]![0] - points[i]![0], points[i + 1]![1] - points[i]![1]];
    for (let i = 0; i < points.length; i += 21) {
      if (i) expect(Math.abs(turn(step(i - 2), step(i))), `стык ${i / 21}`).toBeLessThan(20);
      const [from, to] = [points[i]!, points[i + 20]!];
      const [x, y] = [to[0] - from[0], to[1] - from[1]], long = Math.hypot(x, y);
      if (long < 44) continue;
      const bulge = Math.max(...points.slice(i, i + 21).map((p) => ((p[0] - from[0]) * y - (p[1] - from[1]) * x) / long));
      expect(bulge / long, `сторона ${i / 21}`).toBeGreaterThan(0.04);
    }
  });

  test.each([335, 1160])('ряды на %i px: кольцо внутри, купивший раньше не правее такого же соседа', { timeout: 30_000 }, (width) => {
    for (const time of [(i: number) => i / 99, (i: number) => Math.sqrt(i / 99), () => 0]) {
      const { rows } = swarm([Array.from({ length: 100 }, (_, i) => ({ size: 22, at: time(i) })), [], [{ size: 40, at: 1 }]], width);
      for (const { circles: own, ring } of rows) {
        expect(ring.x - ring.rx).toBeGreaterThanOrEqual(-1e-6);
        expect(ring.x + ring.rx).toBeLessThanOrEqual(width + 1e-6);
        expect(narrowest(own)).toBeGreaterThanOrEqual(-1e-6);
      }
      const xs = rows[0]!.circles.map(({ x }) => x);
      expect(xs).toEqual([...xs].sort((a, b) => a - b));
    }
  });

  test('деления — только там, где они правда разделяют покупки', () => {
    const place = (after: number) => after / 1_000;
    const names = (dots: { x: number; after: number }[]) => timeMarks(dots, 1_000, place).map(({ text: name }) => name);
    expect(names([])).toEqual([]);
    expect(names([{ x: 40, after: 0 }])).toEqual(['launch']);
    expect(names([{ x: 40, after: 0 }, { x: 300, after: 130_000 }, { x: 900, after: 3_700_000 }])).toEqual(['launch', '+2 min', '+5 min', '+10 min', '+1 hour']);
    expect(names([{ x: 40, after: 0 }, { x: 900, after: 130_000 }, { x: 300, after: 3_700_000 }])).not.toContain('+1 hour');   // перемешались
    const marks = timeMarks(Array.from({ length: 50 }, (_, i) => ({ x: i * 6, after: i * 60_000 })), 300, (ms) => ms / 10_000);
    marks.slice(1).forEach((mark, i) => expect(mark.left).toBeGreaterThan(marks[i]!.left + marks[i]!.width));
  });

  test('узкая колонка: последний срок остаётся — рядом с `launch` или строкой ниже, подписи не налезают', () => {
    // Все деления упёрлись в `launch` или разделили бы вперемешку стоящие кружки: последний купивший — у правого края.
    const dots = [{ x: 28, after: 0 }, { x: 72, after: 1_000 }, { x: 28, after: 96_000 }, { x: 72, after: 108_000 }];
    const terms = (own: typeof dots, width: number) => timeMarks(own, width, () => 28).map(({ text: name, top }) => [name, top]);
    expect(terms(dots, 99)).toEqual([['launch', undefined], ['+1 min', '1lh']]);
    expect(terms([{ x: 28, after: 0 }, { x: 116, after: 20_000 }], 143)).toEqual([['launch', undefined], ['+10 sec', undefined]]);
    expect(terms([{ x: 28, after: 0 }, { x: 72, after: 3_000 }], 99)).toEqual([['launch', undefined]]);             // короче первого деления
    expect(terms([{ x: 28, after: 0 }, { x: 72, after: 0 }, { x: 28, after: 108_000 }], 99)).toEqual([['launch', undefined]]);   // справа — купивший сразу
    for (const width of [70, 84, 99, 143, 200, 319]) {
      for (const last of [12, 108, 7_000, 90_000, 40_000_000]) {
        const own = Array.from({ length: 12 }, (_, i) => ({ x: 22 + ((width - 44) * i) / 11, after: (last * 1_000 * i) / 11 }));
        const marks = timeMarks(own, width, (ms) => 22 + (width - 44) * Math.sqrt(ms / (last * 1_000)));
        expect(marks.length, `${width} px, ${last} с`).toBeGreaterThan(1);
        for (const [i, a] of marks.entries()) {
          expect(a.left).toBeGreaterThanOrEqual(0);
          for (const b of marks.slice(i + 1)) expect(a.top !== b.top || b.left >= a.left + a.width).toBe(true);
        }
      }
    }
  });
});

describe('петля на телефонной раскладке', () => {
  const tab = browser();
  const shares = {
    'доли неизвестны': () => null,
    'доли убывают': (i: number) => 5 / (i + 1),
    'крупные вперемешку с мелкими': (i: number) => (i % 3 ? 0.01 : 5),
  };
  const pen = Number(readFileSync('components/ink/tokens.css', 'utf8').match(/--stroke-pen: ([\d.]+)px/)![1]);
  /** Просвет от края кольца до ближайшего кружка и на сколько край кольца выше или ниже поля рисунка. */
  const measure = (width: number, one: WalletGroup) => {
    tab.doc.width = width;
    const box = tab.doc.createElement('div');
    const root = createRoot(box as unknown as Element);
    flushSync(() => root.render(<WalletMap groups={[one]} sold={none} onPress={() => {}} />));
    const svg = box.querySelector('.map-in')!.childNodes[0]!;
    const drawn = svg.childNodes.map(({ attrs }) => attrs);
    const dots = drawn.filter(({ cx }) => cx).map(({ cx, cy, r }) => ({ x: Number(cx), y: Number(cy), r: Number(r) }));
    const rings = drawn.filter(({ d }) => d).map(({ d }) => trace(d!));
    expect([dots.length, rings.length]).toEqual([one.wallets.length, 1]);
    const height = Number(svg.attrs.viewBox!.split(' ')[3]);
    flushSync(() => root.unmount());
    return {
      gap: Math.min(...rings.flat().flatMap(([x, y]) => dots.map((dot) => Math.hypot(x - dot.x, y - dot.y) - dot.r - pen / 2))),
      over: Math.max(...rings.flat().map(([, y]) => Math.max(-y, y - height) + pen / 2)),
    };
  };

  // Ширины, где дуга между сторонами петли срезала кружки сильнее всего, и края раскладки.
  test.each([335, 398, 440, 580, 619])('карта %i px: край кольца не ближе 2 px к кружкам и не дальше 4 px за полем, сколько бы их ни было до 60', { timeout: 30_000 }, (width) => {
    const bad: string[] = [];
    for (const [name, share] of Object.entries(shares)) {
      for (let n = 2; n <= 60; n++) {
        const { gap, over } = measure(width, group({ shares: Array.from({ length: n }, (_, i) => share(i)) }));
        if (gap < 2 || over > 4) bad.push(`${name}, ${n}: просвет ${gap.toFixed(1)}, за полем ${over.toFixed(1)} px`);
      }
    }
    expect(bad).toEqual([]);
  });

  // Купившие в разное время стоят на разных концах карты: отрезок кольца между ними — почти вся её ширина.
  test.each([335, 355, 395, 575, 619])('карта %i px: кольцо вокруг 2–3 купивших в разное время не дальше 4 px за полем', (width) => {
    for (const sizes of [[5, 0.01], [0.01, 5], [5, 0.01, 0.01], [0.01, 0.01, 5], [0.01, 5, 0.01]]) {
      const one = group({ shares: sizes });
      const wallets = one.wallets.map((wallet, i) => ({ ...wallet, boughtAt: new Date(Date.UTC(2026, 11, 20, i)).toISOString() }));
      const { gap, over } = measure(width, { ...one, wallets });
      expect(over, `${sizes}`).toBeLessThanOrEqual(4);
      expect(gap, `${sizes}`).toBeGreaterThanOrEqual(2);
    }
  });
});

describe('широкая карта', () => {
  const tab = browser();

  test('1200 px: мельчайший кошелёк виден и под крестом — круг не мельче 14 px, крест внутри него', () => {
    tab.doc.width = 1200;
    const one = group({ shares: Array.from({ length: 60 }, (_, i) => (i ? 0.0001 : 8)) });
    const box = tab.doc.createElement('div');
    const root = createRoot(box as unknown as Element);
    flushSync(() => root.render(<WalletMap groups={[one]} sold={new Set(one.wallets.map((wallet) => wallet.address))} onPress={() => {}} />));
    const drawn = box.querySelector('.map-in')!.childNodes[0]!;
    const legend = box.querySelector('.map-more')!.textContent;
    const dots = drawn.childNodes.filter(({ attrs }) => attrs.cx).map(({ attrs: { cx, cy, r } }) => ({ x: Number(cx), y: Number(cy), r: Number(r) }));
    const crosses = drawn.childNodes.find(({ childNodes }) => childNodes.length)!.childNodes.map(({ attrs }) => attrs.d!.match(/-?[\d.]+/g)!.map(Number));
    flushSync(() => root.unmount());
    expect([dots.length, crosses.length]).toEqual([60, 60]);
    expect(Math.min(...dots.map(({ r }) => r))).toBeGreaterThanOrEqual(7);
    const outside = crosses.flatMap(([x, y, dx, dy, x2, y2, dx2, dy2], i) => ([[x!, y!], [x! + dx!, y! + dy!], [x2!, y2!], [x2! + dx2!, y2! + dy2!]] as const)
      .filter(([tx, ty]) => Math.hypot(tx - dots[i]!.x, ty - dots[i]!.y) > dots[i]!.r - 1));
    expect(outside).toEqual([]);
    expect(legend).toContain('The smallest are drawn larger, so you can see them.');
  });

  test.each([true, false])('1200 px, нажатий нет (продать нельзя): круг не мельче 14 px, и легенда об этом пишет; время покупки известно — %s', (known) => {
    tab.doc.width = 1200;
    const one = group({ shares: Array.from({ length: 60 }, (_, i) => (i ? 0.0001 : 8)) });
    const wallets = one.wallets.map((wallet, i) => ({ ...wallet, ...(known && { boughtAt: i % 2 ? new Date(Date.UTC(2026, 11, 20, 0, 0, i)).toISOString() : null }) }));
    const box = tab.doc.createElement('div');
    const root = createRoot(box as unknown as Element);
    const seen = (shown: WalletGroup) => {
      flushSync(() => root.render(<WalletMap groups={[shown]} sold={none} />));
      const dots = box.querySelector('.map-in')!.childNodes[0]!.childNodes.filter(({ attrs }) => attrs.cx).map(({ attrs: { cx, cy, r } }) => ({ x: Number(cx), y: Number(cy), r: Number(r) }));
      return { dots, legend: box.querySelector('.map-more')!.textContent };
    };
    const { dots, legend } = seen({ ...one, wallets });
    const larger = 'The smallest are drawn larger, so you can see them.';
    expect(box.querySelectorAll('.w-dot')).toHaveLength(0);
    expect(dots).toHaveLength(60);
    expect(Math.min(...dots.map(({ r }) => r))).toBeGreaterThanOrEqual(7);
    expect(narrowest(dots)).toBeGreaterThanOrEqual(-1e-6);
    expect(legend).toContain(larger);
    expect(seen({ ...one, wallets: wallets.slice(0, 1) }).legend).not.toContain(larger);   // увеличивать некого
    flushSync(() => root.unmount());
  });

  test('1200 px: у мелкой группы видны трое купивших, второе кольцо подписано, остальные посчитаны', () => {
    tab.doc.width = 1200;
    const own = (shares: number[], from: number, bought: number) => group({ id: `g${from}`, shares, from }).wallets
      .map((wallet, i) => ({ ...wallet, boughtAt: i < bought ? new Date(Date.UTC(2026, 11, 20, 0, 0, i)).toISOString() : null }));
    const groups = [
      { ...group({ shares: [] }), wallets: own(Array.from({ length: 390 }, () => 0.02), 0, 66) },
      { ...group({ id: 'creator', shares: [], supplyPct: 0.0131, note: '5 bought in 5 seconds' }), wallets: own([0.001, 0.001, 0.001, 0.001, 0.001, 0.003, 0.002, 0.002], 390, 5) },
    ];
    const box = tab.doc.createElement('div');
    const root = createRoot(box as unknown as Element);
    flushSync(() => root.render(<WalletMap groups={groups} sold={none} onPress={() => {}} />));
    const creator = box.querySelectorAll('.map-group')[1]!;
    expect(creator.querySelectorAll('.w-dot')).toHaveLength(4);
    expect(creator.querySelector('.map-when')!.textContent).toBe('by transfer');   // целиком — у первой группы
    expect(creator.querySelector('.map-missing')!.textContent).toBe('Not drawn: 2 buyers, 2 by transfer.');
    flushSync(() => root.unmount());
  });
});

describe('подсказка над кругами, ответ — под картой', () => {
  const tab = browser();

  test('подходит и вычеркнутым, и остальным; у выбранного кошелька — что сделает нажатие', () => {
    function Screen() {
      const [sold, setSold] = useState(new Set([address(0)]));
      const press = (who: string) => setSold((old) => { const next = new Set(old); if (!next.delete(who)) next.add(who); return next; });
      return <WalletMap groups={[group({ shares: [8, 4] })]} sold={sold} onPress={press} />;
    }
    const box = tab.doc.createElement('div');
    const root = createRoot(box as unknown as Element);
    flushSync(() => root.render(<Screen />));
    const hint = () => box.querySelector('.map-foot')!.textContent;
    const [crossed, other] = box.querySelectorAll('.w-dot') as [El, El];
    const focus = (type: 'focusin' | 'focusout', target: El) => flushSync(() => {
      box.dispatchEvent(Object.defineProperty(new Event(type), 'target', { value: target }));
    });

    // Подсказка стоит прямо над кругами и не уходит, пока под картой меняется ответ про выбранный кошелёк.
    const above = () => { const [first, next] = box.querySelector('.map')!.childNodes; return [first!.textContent, next!.matches('.map-groups')]; };
    const both = ['Press a wallet to make it sell before you, press a crossed-out one to undo.', true];
    expect(above()).toEqual(both);
    expect(hint()).toBe('');
    focus('focusin', crossed);
    expect(hint()).toMatch(/holds 8% of supply\. It sells first\. Press to undo\.$/);
    flushSync(() => click(box, crossed));
    expect(hint()).toMatch(/holds 8% of supply\. Press it to make it sell\.$/);
    expect(above()).toEqual(both);
    focus('focusout', crossed);
    expect(hint()).toBe('');
    focus('focusin', other);
    expect(hint()).toMatch(/holds 4% of supply\. Press it to make it sell\.$/);
    flushSync(() => root.unmount());
  });

  test('место занято под самую длинную: страница под картой не прыгает', () => {
    const print = fontWidth('public/fonts/besley-400.ttf'), bold = fontWidth('public/fonts/besley-800.ttf');
    // Адрес жирный и из самых широких знаков; перенос — по пробелам, 16 px.
    const lines = (hint: string, width: number) => hint.split(' ').reduce(([n, used], word, i) => {
      const own = (i || !word.startsWith('0x') ? print(word) : bold(word)) * 16, next = used + print(' ') * 16 + own;
      return i && next > width ? [n + 1, own] as const : [n, i ? next : own] as const;
    }, [1, 0] as readonly [number, number])[0];
    const who = Array.from({ length: 390 }, (_, i) => `0xbbbb${i.toString(16).padStart(56, '0')}bbbb`);
    const hints = [6.69, 66.69, 0.001].flatMap((supplyPct) => {
      const many = { id: 'linked-1', linked: true, supplyPct, wallets: who.map((address) => ({ address, supplyPct: null })) };
      const box = tab.doc.createElement('div');
      const root = createRoot(box as unknown as Element);
      const seen = [none, new Set(who)].flatMap((sold) => {
        flushSync(() => root.render(<WalletMap groups={[many]} sold={sold} onPress={() => {}} />));
        return (['focusin', 'focusout'] as const).map((type) => {
          flushSync(() => { box.dispatchEvent(Object.defineProperty(new Event(type), 'target', { value: box.querySelector('.w-dot') })); });
          return box.querySelector('.map-foot')!.textContent;
        });
      });
      flushSync(() => root.unmount());
      return seen;
    });
    expect(hints).toContain('0xbbbb…bbbb, one of 390 wallets that hold 6.69% together. It sells first. Press to undo.');

    // Правила по порядку: последнее подходящее главнее.
    const rules = [...readFileSync('components/ink/screens.css', 'utf8').matchAll(/^(?:@media \(max-width: (\d+)px\) \{ )?\.map-foot \{ min-height: calc\((\d)lh/gm)]
      .map(([, max, held]) => ({ max: Number(max ?? Infinity), held: Number(held) }));
    // Поля страницы на телефоне — по 20 px.
    for (const screen of [320, 360, 375, 390, 412, 430, 600]) {
      const held = rules.filter(({ max }) => screen <= max).at(-1)!.held;
      expect([screen, Math.max(...hints.map((hint) => lines(hint, screen - 40))) <= held]).toEqual([screen, true]);
    }
  });
});

describe('карта с клавиатуры', () => {
  const tab = browser();

  test('у группы одна остановка Tab, стрелки ведут по кружкам, нажатие — на том, где стоим', () => {
    const onPress = vi.fn();
    const box = tab.doc.createElement('div');
    const root = createRoot(box as unknown as Element);
    const groups = [group({ shares: [8, 4, 2, 1] }), group({ id: 'creator', shares: [3, 1], from: 10 })];
    flushSync(() => root.render(<WalletMap groups={groups} sold={none} onPress={onPress} />));
    const dots = () => box.querySelectorAll('.w-dot') as El[];
    const stops = () => dots().flatMap((dot, i) => (dot.getAttribute('tabindex') === '0' ? [i] : []));
    const send = (type: string, target: El, init = {}) => {
      const event = Object.assign(new Event(type, { cancelable: true }), init);
      flushSync(() => { box.dispatchEvent(Object.defineProperty(event, 'target', { value: target })); });
      return event;
    };
    /** Клавиша на кружке с фокусом; браузер сам прислал бы `focusin` новому. */
    const key = (name: string, init = {}) => {
      const from = tab.doc.activeElement as El;
      const event = send('keydown', from, { key: name, ...init });
      if (tab.doc.activeElement !== from) send('focusin', tab.doc.activeElement as El);
      return event.defaultPrevented;
    };
    const at = () => dots().indexOf(tab.doc.activeElement as El);

    expect(stops()).toEqual([0, 4]);
    dots()[0]!.focus();
    send('focusin', dots()[0]!);
    const walk = (name: string) => Array.from({ length: 4 }, () => { key(name); return at(); });
    walk('ArrowLeft');
    const right = [at(), ...walk('ArrowRight')];
    expect(new Set(right)).toEqual(new Set([0, 1, 2, 3]));     // дошли до каждого и не вышли из группы
    expect(right[4]).toBe(right[3]);                           // за последним — ничего
    expect(stops()).toEqual([right[3], 4]);                    // сюда же вернёт Tab
    walk('ArrowUp');
    expect(new Set([at(), ...walk('ArrowDown')])).toEqual(new Set([0, 1, 2, 3]));

    const here = at();
    expect(key('ArrowUp', { altKey: true })).toBe(false);      // Alt и стрелка — браузеру
    expect([key('Enter'), key(' '), key('Tab')]).toEqual([false, false, false]);
    expect(at()).toBe(here);
    flushSync(() => click(box, dots()[here]!));
    expect(onPress.mock.calls).toEqual([[address(here)]]);
    flushSync(() => root.unmount());
  });
});
