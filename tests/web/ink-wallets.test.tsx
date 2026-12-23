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
/**
 * The narrowest gap between circles, as one number: `expect` on each of 80,000 pairs did not fit in 5 s under
 * load.
 */
const narrowest = (circles: { x: number; y: number; r: number }[]) => {
  let gap = Infinity;
  circles.forEach((a, i) => { for (const b of circles.slice(i + 1)) gap = Math.min(gap, Math.hypot(a.x - b.x, a.y - b.y) - a.r - b.r); });
  return gap;
};

/** Points along an outline made only of `C` curves: 21 per curve. */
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

// 400 circles are real work: 0.6 s on an idle machine, over 5 s on a busy one. Speed is not tested here.
describe('circle packing', { timeout: 30_000 }, () => {
  const sizes = {
    'six different': [37, 30, 22, 22, 9, 3],
    '60 identical': Array.from({ length: 60 }, () => 24),
    '400 in descending order': Array.from({ length: 400 }, (_, i) => 20 / Math.sqrt(i + 1) + 2),
    'large ones mixed in': [4, 40, 4, 40, 4, 40],
    'two larger than the width': [900, 900],
    'one': [20],
  };
  test.each(Object.entries(sizes).flatMap(([name, list]) => [335, 1100].map((width) => [name, width, list] as const)))(
    '%s at %i px: no overlaps and not wider', (_, width, list) => {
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

  test('the output order is the input order, a repeat gives the same result', () => {
    const list = sizes['large ones mixed in'];
    expect(pack(list, 335).circles.map(({ r }) => r)).toEqual(list);
    for (const again of Object.values(sizes)) expect(pack(again, 335)).toEqual(pack(again, 335));
  });

  test('empty: no NaN', () => expect(pack([], 335)).toEqual({ rx: 0, ry: 0, circles: [] }));
});

describe('wallet map', () => {
  test('circle area is the share of supply, on the same scale for all groups', () => {
    const markup = map([group({ shares: [8, 2] }), group({ id: 'holder', linked: false, supplyPct: 4, shares: [4], from: 9 })]);
    const r = [...markup.matchAll(/<circle[^>]* r="([\d.]+)"/g)].map((m) => Number(m[1]));
    expect(r).toHaveLength(3);
    expect(r[0]! ** 2 / r[1]! ** 2).toBeCloseTo(4);
    expect(r[0]! ** 2 / r[2]! ** 2).toBeCloseTo(2);
  });

  test('only the linked group is outlined in pen, a wallet without links is an empty circle', () => {
    const linked = map([group({ shares: [8, 2, 2], note: '3 wallets — one owner' })]);
    expect(count(linked, 'ti-stroke-pen')).toBe(1);
    expect(linked).toContain('role="toolbar" aria-label="3 linked wallets circled as one group, 12% of supply"');
    expect(count(linked, '3 linked wallets circled')).toBe(1);   // the panel with buttons has the name, the drawing inside it is hidden
    expect(linked).toMatch(/<svg[^>]* aria-hidden="true"/);
    expect(html(<WalletMap groups={[group({ shares: [8, 2, 2] })]} sold={none} />)).toMatch(/<svg[^>]* role="img" aria-label="3 linked wallets circled/);
    expect(text(linked)).toContain('3 wallets - one owner');
    const alone = map([group({ linked: false, supplyPct: 7.5, shares: [7.5] })]);
    expect(alone).not.toContain('ti-stroke');
    expect(alone).toContain('class="ti-wallet"');
    expect(alone).toContain('aria-label="1 wallet, 7.5% of supply"');
  });

  test('a sold one is crossed out and pressed, the caption is the address and the share', () => {
    const groups = [group({ shares: [8, 0.002, 2] })];
    const markup = map(groups, new Set([address(1)]));
    expect(count(markup, 'data-ink="ring"')).toBe(1);
    expect(count(markup, 'data-ink="strike"')).toBe(1);
    expect(count(markup, 'aria-pressed="true"')).toBe(1);
    expect(markup).toContain('aria-pressed="true" aria-label="0xaaaa…aaa1, holds under 0.01% of supply. Sells before you"');
    expect(count(map(groups), 'aria-pressed="false"')).toBe(3);
  });

  test('shares by address are unknown: identical circles, a caption about the whole group, an explanation under the map', () => {
    const markup = map([group({ shares: [null, null, null, null] })]);
    expect(new Set([...markup.matchAll(/ r="([\d.]+)"/g)].map((m) => m[1])).size).toBe(1);
    expect(markup).toContain('one of 4 wallets that hold 12% together');
    expect(markup).not.toContain('holds 3%');
    expect(text(markup)).toContain('we know only the total of a group');
    expect(text(map([group({ shares: [8, 4] })]))).not.toContain('only the total');
  });

  test('400 wallets: the largest are drawn, the hidden ones are counted in a line', () => {
    const shares = Array.from({ length: 390 }, (_, i) => (i + 1) / 100);
    const markup = map([group({ shares }), group({ id: 'b', linked: false, shares: Array.from({ length: 10 }, () => 9), from: 390 })]);
    const drawn = count(markup, '<button');
    expect(count(markup, '<circle')).toBe(drawn);
    expect(text(markup)).toContain(`${400 - drawn} smaller linked wallets are not drawn.`);   // all hidden ones are from the linked group
    expect(markup).toContain('holds 3.9% of supply');  // the largest one is last in the input
    expect(markup).not.toContain('holds 0.01% of supply');
    // The shares are unknown, so "smaller" would be a guess.
    expect(text(map([group({ shares: shares.map(() => null) })]))).toContain(`${390 - drawn} more linked wallets are not drawn.`);
    expect(text(map([group({ shares: shares.slice(0, drawn + 1) })]))).toContain('1 smaller linked wallet is not drawn.');
    expect(map([group({ shares: [1, 2, 3] })])).not.toMatch(/smaller|not drawn|Not drawn/);
  });

  test('every group has at least one circle, even when it is smaller than all visible ones; at most 60 circles', () => {
    const big = group({ shares: Array.from({ length: 390 }, () => null), supplyPct: 6.69 });
    const tiny = group({ id: 'creator', shares: Array.from({ length: 8 }, () => null), supplyPct: 0.0131, from: 390, note: 'the creator’s 8 wallets' });
    const markup = map([big, tiny]);
    expect(count(markup, '<circle')).toBe(60);
    expect(markup).toContain('aria-label="8 linked wallets circled as one group, 0.01% of supply"');
    expect(markup).toContain('one of 8 wallets that hold 0.01% together');
    expect(text(markup)).toContain('the creator’s 8 wallets');
    expect(text(markup)).toContain('338 more linked wallets are not drawn.');
  });

  test('some shares are known: the others split the remainder equally instead of taking the group average', () => {
    const r = [...map([group({ shares: [8, null, null] })]).matchAll(/<circle[^>]* r="([\d.]+)"/g)].map((m) => Number(m[1]));
    expect(r[0]! ** 2 / r[1]! ** 2).toBeCloseTo(4);   // 12 − 8 for two
    expect(r[1]).toBe(r[2]);
  });

  test('zero shares and an empty list do not break the drawing', () => {
    for (const groups of [[group({ supplyPct: 0, shares: [0, 0, 0] })], [group({ supplyPct: 0, shares: [null, null] })], [group({ shares: [] })], []]) {
      expect(map(groups)).not.toMatch(/NaN|Infinity/);
    }
  });

  test('pressing gives the full address of exactly this circle; tap targets are at least 44 px and do not cover each other', () => {
    const onPress = vi.fn();
    const buttons: ComponentProps<'button'>[] = [];
    // No DOM: server rendering runs the hooks, the buttons are taken from the live tree.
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

describe('map by buy time', () => {
  const at = (seconds: number) => new Date(Date.UTC(2026, 0, 1) + seconds * 1_000).toISOString();
  /** A wallet: the share and the second of the buy; null means the coin was transferred to it. */
  const timed = (wallets: [number, number | null][], over: Partial<WalletGroup> = {}, from = 0): WalletGroup => ({
    id: 'linked-1', linked: true, supplyPct: 12, ...over,
    wallets: wallets.map(([supplyPct, s], i) => ({ address: address(from + i), supplyPct, boughtAt: s === null ? null : at(s) })),
  });
  const circles = (markup: string) => [...markup.matchAll(/<circle[^>]* cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]), r: Number(m[3]) }));

  test('the area grows with the balance, one sold to zero is the smallest but visible', () => {
    const [a, b, zero] = circles(map([timed([[8, 0], [2, 60], [0, 120]])]));
    expect(a!.r ** 2 / b!.r ** 2).toBeCloseTo(4);
    expect(zero!.r).toBeGreaterThan(0);
    expect(zero!.r).toBeLessThan(b!.r);
  });

  test('left to right and in the markup the order is the buy order, those who got a transfer come last and to the right of all', () => {
    const markup = map([timed([[1, 3_600], [5, null], [3, 0], [0.1, null], [0.5, 600]])]);
    expect([...markup.matchAll(/data-ink="dot" data-ink-order="(\d+)"/g)].map((m) => Number(m[1]))).toEqual([0, 1, 2, 3, 4]);
    const spots = circles(markup);
    expect(spots[0]!.x).toBeLessThan(spots[1]!.x);
    expect(spots[1]!.x).toBeLessThan(spots[2]!.x);
    for (const sent of spots.slice(3)) expect(sent.x).toBeGreaterThan(spots[2]!.x);
    expect(spots[0]!.r).toBeGreaterThan(spots[1]!.r);        // the one with 3% bought first
    expect(count(markup, 'ti-stroke-pen')).toBe(2);          // each clump has its own ring
    expect(text(markup)).toMatch(/launch.*same group, got coins by transfer/);
    expect(text(markup)).not.toMatch(/got it\s+by transfer/);   // the same thing a second time
    expect(text(markup)).toContain('Left to right: when it first bought.');
  });

  test('a linked group has two rings and the right one is captioned; with one ring or none there is no caption', () => {
    const second = 'same group, got coins by transfer';
    const said = (wallets: [number, number | null][], over?: Partial<WalletGroup>) => text(map([timed(wallets, over)]));
    expect(said([[4, 0], [3, 20], [2, null], [1, null]])).toContain(second);
    for (const wallets of [[[4, 0], [3, 20]], [[4, null], [3, null]], [[4, 0]]] as [number, number | null][][]) expect(said(wallets)).not.toContain(second);
    expect(said([[4, 0], [3, 20], [2, null]], { id: 'holder', linked: false })).not.toContain(second);
  });

  test('every group has its second ring captioned: the first in full, the others briefly; there is one scale', () => {
    const both: [number, number | null][] = [[4, 0], [3, 20], [2, null], [1, null]];
    const [, first, next] = map([timed(both, { note: 'first' }), timed(both, { id: 'creator', note: 'next' }, 10)]).split(/class="map-group(?=[ "])/);
    expect(text(first!)).toMatch(/launch.*same group, got coins by transfer first/);
    expect(text(next!)).toMatch(/by transfer next/);
    expect(text(next!)).not.toContain('same group');
    expect(text(next!)).not.toContain('launch');
    // The first one only bought: the right side under its column is in print, the pen explains the one with a second
    // ring.
    const [, bought, two] = map([timed([[4, 0], [3, 20]]), timed(both, { id: 'creator' }, 10)]).split(/class="map-group(?=[ "])/);
    expect(text(bought!)).toMatch(/launch.*got it\s+by transfer/);
    expect(text(two!)).toContain('same group, got coins by transfer');
  });

  test('phone: the cross with its stroke width is inside its circle and at least 3 px away from the ring', () => {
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

  test('the order of appearance is shared by all groups; after the first writing the circles do not move', () => {
    const groups = [timed([[4, 0], [3, 20]]), timed([[2, 10], [1, 30]], { id: 'creator' }, 10)];
    expect([...map(groups).matchAll(/data-ink-order="(\d+)"/g)].map((m) => Number(m[1]))).toEqual([0, 2, 1, 3]);
    expect(html(<WalletMap groups={groups} sold={none} written={none} onPress={() => {}} />)).not.toContain('data-ink="dot"');
  });

  test("no buys found: no scale; the time is unknown: 'by transfer' is not written", () => {
    const sent = text(map([timed([[4, null], [3, null]])]));
    expect(sent).toMatch(/got it\s+by transfer/);
    expect(sent).not.toMatch(/launch|Left to right/);
    const old = map([group({ shares: [8, 4] })]);
    expect(text(old)).not.toMatch(/launch|by transfer|Left to right/);
    expect(old).not.toContain('data-ink="dot"');
  });

  test('phone, all buyers in one column: `launch` comes before the term under it in the markup, the time legend is present', () => {
    // The term is wider than `launch` and starts further left: ordering by the edge would put it first for screen
    // readers too.
    const wallets = (second: number): [number, number | null][] => [[1, second], ...Array.from({ length: 5 }, (): [number, null] => [1, null])];
    const markup = map([timed(wallets(0)), timed(wallets(4 * 3_600), { id: 'creator' }, 10)]);
    const [launch, term] = [...markup.matchAll(/<p style="left:([\d.]+)(?:px)?;width:\d+px(;top:1lh)?">([^<]+)</g)].map(([, left, below, name]) => ({ left: Number(left), below: !!below, name }));
    expect(launch).toMatchObject({ name: 'launch', below: false });
    expect(term).toMatchObject({ name: '+3 hours', below: true });
    expect(term!.left).toBeLessThan(launch!.left);
    expect(text(markup)).toContain('Left to right: when it first bought.');
  });

  test('390 wallets on a phone: nothing is wider than the map, tap targets do not cover each other, the hidden ones are counted', () => {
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

  test('phone: the field is not taller than a 375 px screen and circles are at least 14 px, however many of the 40 got the coin by transfer', () => {
    for (let sent = 0; sent <= 40; sent++) {
      // All 40 visible ones are the largest: the group has no more buyers than those among them. Half of the times
      // stick together at launch.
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

  /**
   * Like LOFI: 66 of 390 bought within 108 seconds and sold almost everything, the largest ones got the coin by
   * transfer. The creator has 5 of 8.
   */
  const lofi = [
    timed(Array.from({ length: 390 }, (_, i): [number, number | null] => (i < 324 ? [0.02, null] : [0.0001 * (i - 323), (i - 324) * 1.66])), { supplyPct: 6.69, note: '66 bought in 108 seconds' }),
    timed([[0.004, null], [0.003, null], [0.002, null], [0.001, 0], [0.0009, 1], [0.0008, 1], [0.0007, 2], [0.0006, 3]], { id: 'creator', supplyPct: 0.0131, note: '5 bought in 3 seconds' }, 390),
  ];
  /**
   * Rows of the map: circles, those of them that bought (the markup captions them with a share) and the words
   * under the row.
   */
  const lanes = (markup: string, groups: WalletGroup[]) => markup.split(/class="map-group(?=[ "])/).slice(1).map((part, i) => {
    const own = [...part.matchAll(/<button[^>]*aria-label="0x\S+ holds (.*?) of supply/g)];
    const [buyers, sent] = [true, false].map((bought) => groups[i]!.wallets.filter(({ boughtAt }) => !!boughtAt === bought).length) as [number, number];
    const missing = part.match(/class="map-missing">Not drawn: (?:(\d+) buyers?)?(?:, )?(?:(\d+) by transfer)?\./);
    return { dots: circles(part), buttons: own.length, buyers, sent, hidden: [Number(missing?.[1] ?? 0), Number(missing?.[2] ?? 0)] as const, said: text(part) };
  });

  test('phone: the share of buyers among the circles is not smaller than in the group, and there are at least three; none is smaller than 14 px', () => {
    const markup = map(lofi);
    const [big, creator] = lanes(markup, lofi);
    for (const { dots, buttons, buyers, sent, hidden } of [big!, creator!]) {
      const shown = buyers - hidden[0];
      expect(dots.length).toBeGreaterThan(0);
      expect(buttons).toBe(dots.length);
      expect(shown + sent - hidden[1]).toBe(dots.length);      // the caption matches the drawing
      expect(shown / dots.length).toBeGreaterThanOrEqual(buyers / (buyers + sent));
      expect(shown).toBeGreaterThanOrEqual(3);
      expect(Math.min(...dots.map(({ r }) => r))).toBeGreaterThanOrEqual(7);
      for (const { x } of dots) expect(Math.abs(x - 335 / 2)).toBeLessThanOrEqual(335 / 2 - 22);
    }
    expect(big!.dots.length + creator!.dots.length).toBeLessThanOrEqual(40);
    expect(big!.said).toMatch(/66 bought in 108 seconds Not drawn: \d+ buyers, \d+ by transfer\./);
    // The column of buyers is 99 px: the last term is under `launch`, the space for the second line is taken.
    expect(big!.said).toMatch(/launch \+1 min same group/);
    expect(markup).toMatch(/class="map-in map-when" style="min-height:2lh"><p style="left:[\d.]+px;width:\d+px">launch<\/p><p style="left:[\d.]+px;width:\d+px;top:1lh">\+1 min</);
    // Fewer than three buyers are all visible; when there are only buyers, there is nobody to push out.
    const few = [timed(Array.from({ length: 100 }, (_, i): [number, number | null] => [100 - i, i < 98 ? null : i]))];
    expect(lanes(map(few), few)[0]!.hidden).toEqual([0, 60]);
    const all = [timed(Array.from({ length: 100 }, (_, i): [number, number | null] => [100 - i, i]))];
    expect(lanes(map(all), all)[0]).toMatchObject({ hidden: [60, 0] });
    expect(text(map(all))).toContain('Not drawn: 60 buyers.');
  });

  test("the hidden ones take one line in the legend; 'linked' only when all of them are from linked groups", () => {
    const said = (groups: WalletGroup[]) => text(map(groups));
    const legend = map(lofi).match(/<p class="map-more">(.*?)<\/p>/g)!;
    expect(legend).toHaveLength(1);
    expect(text(legend[0]!)).toMatch(/^Each circle is a wallet.* \d+ more linked wallets are not drawn\.$/);
    const many = (from: number, linked: boolean) => timed(Array.from({ length: 60 }, (_, i): [number, number] => [1, i]), { id: `g${from}`, linked }, from);
    expect(said([many(0, true), many(60, false)])).toMatch(/ \d+ more wallets are not drawn\./);
    expect(said([many(0, true), many(60, true)])).toMatch(/ \d+ more linked wallets are not drawn\./);
    expect(said([timed([[4, 0], [3, 20]])])).not.toMatch(/not drawn/i);
  });

  test('phone, shares and time are unknown: 60 circles are not taller than the screen either', () => {
    const markup = map([group({ shares: Array.from({ length: 390 }, () => null) })]);
    expect(count(markup, '<circle')).toBe(60);
    expect(Number(markup.match(/class="map-in" style="width:[\d.]+px;height:([\d.]+)px"/)![1])).toBeLessThanOrEqual(375);
    expect(text(markup)).not.toContain('drawn larger');
  });

  test('the loop goes around every circle without touching it', () => {
    const shapes = [[[0, 0, 20]], [[0, 0, 7], [44, 0, 20]], [[0, 0, 20], [150, -115, 7], [290, -115, 7], [290, 115, 7], [150, 76, 12]], [[0, 0, 7], [0, 300, 7], [44, 150, 20]]];
    for (const shape of shapes) {
      const own = shape.map(([x, y, r]) => ({ x: x!, y: y!, r: r! }));
      for (const [x, y] of trace(loopAround(own))) for (const dot of own) expect(Math.hypot(x - dot.x, y - dot.y)).toBeGreaterThan(dot.r + 2);
    }
  });

  test('the loop is a hand-drawn oval: no kink where the arcs join, every long side is convex', () => {
    // The phone comb: 44 px step, rows every 38.2 px, the first and the last are shorter.
    const comb = [4, 5, 4, 5, 4, 5, 2].flatMap((n, row) => Array.from({ length: n }, (_, i) => ({ x: (i - (n - 1) / 2) * 44, y: row * 38.2, r: 7 })));
    const points = trace(loopAround(comb));
    const turn = (a: readonly number[], b: readonly number[]) => Math.atan2(a[0]! * b[1]! - a[1]! * b[0]!, a[0]! * b[0]! + a[1]! * b[1]!) * 180 / Math.PI;
    const step = (i: number) => [points[i + 1]![0] - points[i]![0], points[i + 1]![1] - points[i]![1]];
    for (let i = 0; i < points.length; i += 21) {
      if (i) expect(Math.abs(turn(step(i - 2), step(i))), `joint ${i / 21}`).toBeLessThan(20);
      const [from, to] = [points[i]!, points[i + 20]!];
      const [x, y] = [to[0] - from[0], to[1] - from[1]], long = Math.hypot(x, y);
      if (long < 44) continue;
      const bulge = Math.max(...points.slice(i, i + 21).map((p) => ((p[0] - from[0]) * y - (p[1] - from[1]) * x) / long));
      expect(bulge / long, `side ${i / 21}`).toBeGreaterThan(0.04);
    }
  });

  test.each([335, 1160])('rows at %i px: the ring is inside, an earlier buyer is not to the right of an identical neighbour', { timeout: 30_000 }, (width) => {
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

  test('marks are only where they really separate the buys', () => {
    const place = (after: number) => after / 1_000;
    const names = (dots: { x: number; after: number }[]) => timeMarks(dots, 1_000, place).map(({ text: name }) => name);
    expect(names([])).toEqual([]);
    expect(names([{ x: 40, after: 0 }])).toEqual(['launch']);
    expect(names([{ x: 40, after: 0 }, { x: 300, after: 130_000 }, { x: 900, after: 3_700_000 }])).toEqual(['launch', '+2 min', '+5 min', '+10 min', '+1 hour']);
    expect(names([{ x: 40, after: 0 }, { x: 900, after: 130_000 }, { x: 300, after: 3_700_000 }])).not.toContain('+1 hour');   // mixed up
    const marks = timeMarks(Array.from({ length: 50 }, (_, i) => ({ x: i * 6, after: i * 60_000 })), 300, (ms) => ms / 10_000);
    marks.slice(1).forEach((mark, i) => expect(mark.left).toBeGreaterThan(marks[i]!.left + marks[i]!.width));
  });

  test('narrow column: the last term stays next to `launch` or on the line below, captions do not overlap', () => {
    // All marks ran into `launch` or would split circles that are mixed together: the last buyer is at the right
    // edge.
    const dots = [{ x: 28, after: 0 }, { x: 72, after: 1_000 }, { x: 28, after: 96_000 }, { x: 72, after: 108_000 }];
    const terms = (own: typeof dots, width: number) => timeMarks(own, width, () => 28).map(({ text: name, top }) => [name, top]);
    expect(terms(dots, 99)).toEqual([['launch', undefined], ['+1 min', '1lh']]);
    expect(terms([{ x: 28, after: 0 }, { x: 116, after: 20_000 }], 143)).toEqual([['launch', undefined], ['+10 sec', undefined]]);
    expect(terms([{ x: 28, after: 0 }, { x: 72, after: 3_000 }], 99)).toEqual([['launch', undefined]]);             // shorter than the first mark
    expect(terms([{ x: 28, after: 0 }, { x: 72, after: 0 }, { x: 28, after: 108_000 }], 99)).toEqual([['launch', undefined]]);   // on the right is one that bought right away
    for (const width of [70, 84, 99, 143, 200, 319]) {
      for (const last of [12, 108, 7_000, 90_000, 40_000_000]) {
        const own = Array.from({ length: 12 }, (_, i) => ({ x: 22 + ((width - 44) * i) / 11, after: (last * 1_000 * i) / 11 }));
        const marks = timeMarks(own, width, (ms) => 22 + (width - 44) * Math.sqrt(ms / (last * 1_000)));
        expect(marks.length, `${width} px, ${last} s`).toBeGreaterThan(1);
        for (const [i, a] of marks.entries()) {
          expect(a.left).toBeGreaterThanOrEqual(0);
          for (const b of marks.slice(i + 1)) expect(a.top !== b.top || b.left >= a.left + a.width).toBe(true);
        }
      }
    }
  });
});

describe('loop on the phone layout', () => {
  const tab = browser();
  const shares = {
    'shares unknown': () => null,
    'shares decrease': (i: number) => 5 / (i + 1),
    'large ones mixed with small ones': (i: number) => (i % 3 ? 0.01 : 5),
  };
  const pen = Number(readFileSync('components/ink/tokens.css', 'utf8').match(/--stroke-pen: ([\d.]+)px/)![1]);
  /**
   * The gap from the edge of the ring to the nearest circle, and how far the ring goes above or below the drawing
   * area.
   */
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

  // The widths where the arc between the sides of the loop cut the circles most, plus the edges of the layout.
  test.each([335, 398, 440, 580, 619])('map at %i px: the edge of the ring is at least 2 px from the circles and at most 4 px outside the area, for any count up to 60', { timeout: 30_000 }, (width) => {
    const bad: string[] = [];
    for (const [name, share] of Object.entries(shares)) {
      for (let n = 2; n <= 60; n++) {
        const { gap, over } = measure(width, group({ shares: Array.from({ length: n }, (_, i) => share(i)) }));
        if (gap < 2 || over > 4) bad.push(`${name}, ${n}: gap ${gap.toFixed(1)}, outside ${over.toFixed(1)} px`);
      }
    }
    expect(bad).toEqual([]);
  });

  // Those who bought at different times are at opposite ends of the map: the ring segment between them is almost its
  // full width.
  test.each([335, 355, 395, 575, 619])('map at %i px: a ring around 2–3 that bought at different times is at most 4 px outside the area', (width) => {
    for (const sizes of [[5, 0.01], [0.01, 5], [5, 0.01, 0.01], [0.01, 0.01, 5], [0.01, 5, 0.01]]) {
      const one = group({ shares: sizes });
      const wallets = one.wallets.map((wallet, i) => ({ ...wallet, boughtAt: new Date(Date.UTC(2026, 11, 20, i)).toISOString() }));
      const { gap, over } = measure(width, { ...one, wallets });
      expect(over, `${sizes}`).toBeLessThanOrEqual(4);
      expect(gap, `${sizes}`).toBeGreaterThanOrEqual(2);
    }
  });
});

describe('wide map', () => {
  const tab = browser();

  test('1200 px: the smallest wallet is visible under a cross too: its circle is at least 14 px and the cross is inside it', () => {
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

  test.each([true, false])('1200 px, no presses (selling is impossible): a circle is at least 14 px and the legend says so; buy time known: %s', (known) => {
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
    expect(seen({ ...one, wallets: wallets.slice(0, 1) }).legend).not.toContain(larger);   // there is nothing to enlarge
    flushSync(() => root.unmount());
  });

  test('1200 px: a small group shows three buyers, its second ring is captioned, the others are counted', () => {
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
    expect(creator.querySelector('.map-when')!.textContent).toBe('by transfer');   // in full on the first group
    expect(creator.querySelector('.map-missing')!.textContent).toBe('Not drawn: 2 buyers, 2 by transfer.');
    flushSync(() => root.unmount());
  });
});

describe('hint above the circles, answer under the map', () => {
  const tab = browser();

  test('fits both crossed-out and other wallets; for the selected wallet it says what pressing will do', () => {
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

    // The hint is right above the circles and stays while the answer about the selected wallet changes under the map.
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

  test('space is reserved for the longest one: the page under the map does not jump', () => {
    const print = fontWidth('public/fonts/besley-400.ttf'), bold = fontWidth('public/fonts/besley-800.ttf');
    // The address is bold and made of the widest characters; it wraps at spaces, 16 px.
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

    // Rules in order: the last one that matches wins.
    const rules = [...readFileSync('components/ink/screens.css', 'utf8').matchAll(/^(?:@media \(max-width: (\d+)px\) \{ )?\.map-foot \{ min-height: calc\((\d)lh/gm)]
      .map(([, max, held]) => ({ max: Number(max ?? Infinity), held: Number(held) }));
    // Page margins on a phone are 20 px each.
    for (const screen of [320, 360, 375, 390, 412, 430, 600]) {
      const held = rules.filter(({ max }) => screen <= max).at(-1)!.held;
      expect([screen, Math.max(...hints.map((hint) => lines(hint, screen - 40))) <= held]).toEqual([screen, true]);
    }
  });
});

describe('map from the keyboard', () => {
  const tab = browser();

  test('a group has one Tab stop, arrows move between the circles, pressing acts on the current one', () => {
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
    /** A key on the focused circle; the browser itself would send `focusin` to the new one. */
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
    expect(new Set(right)).toEqual(new Set([0, 1, 2, 3]));     // reached every one and did not leave the group
    expect(right[4]).toBe(right[3]);                           // nothing after the last one
    expect(stops()).toEqual([right[3], 4]);                    // Tab comes back here
    walk('ArrowUp');
    expect(new Set([at(), ...walk('ArrowDown')])).toEqual(new Set([0, 1, 2, 3]));

    const here = at();
    expect(key('ArrowUp', { altKey: true })).toBe(false);      // Alt with an arrow goes to the browser
    expect([key('Enter'), key(' '), key('Tab')]).toEqual([false, false, false]);
    expect(at()).toBe(here);
    flushSync(() => click(box, dots()[here]!));
    expect(onPress.mock.calls).toEqual([[address(here)]]);
    flushSync(() => root.unmount());
  });
});
