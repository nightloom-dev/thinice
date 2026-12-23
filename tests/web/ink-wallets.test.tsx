import { type ComponentProps, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import { LinkedWallets, pack, type WalletGroup, WalletMap } from '../../components/ink/wallets.tsx';
import { text } from './text';

const address = (i: number) => `0x${i.toString(16).padStart(64, 'a')}`;
const group = (over: Partial<WalletGroup> & { shares: (number | null)[]; from?: number }): WalletGroup => {
  const { shares, from = 0, ...rest } = over;
  return { id: 'linked-1', linked: true, supplyPct: 12, wallets: shares.map((supplyPct, i) => ({ address: address(from + i), supplyPct })), ...rest };
};
const none: ReadonlySet<string> = new Set();
const map = (groups: WalletGroup[], sold = none) => html(<WalletMap groups={groups} sold={sold} onPress={() => {}} />);
const count = (markup: string, part: string) => markup.split(part).length - 1;

describe('укладка кругов', () => {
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
      circles.forEach((a, i) => {
        expect(a.x - a.r).toBeGreaterThanOrEqual(-1e-6);
        expect(a.x + a.r).toBeLessThanOrEqual(width + 1e-6);
        expect(a.y - a.r).toBeGreaterThanOrEqual(-1e-6);
        expect(a.y + a.r).toBeLessThanOrEqual(ry * 2 + 1e-6);
        for (const b of circles.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(a.r + b.r - 1e-6);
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
    expect(linked).toContain('role="img" aria-label="3 linked wallets circled as one group, 12% of supply"');
    expect(text(linked)).toContain('3 wallets - one owner');
    const alone = map([group({ linked: false, supplyPct: 7.5, shares: [7.5] })]);
    expect(alone).not.toContain('ti-stroke');
    expect(alone).toContain('class="ti-wallet"');
    expect(alone).toContain('aria-label="1 wallet, 7.5% of supply"');
  });

  test('проданный зачёркнут и нажат, подпись — адрес и доля', () => {
    const groups = [group({ shares: [8, 0.002, 2] })];
    const markup = map(groups, new Set([address(1)]));
    expect(count(markup, 'ti-stroke-pen')).toBe(2); // кольцо и крест
    expect(count(markup, 'aria-pressed="true"')).toBe(1);
    expect(markup).toContain('aria-pressed="true" aria-label="0xaaaa…aaa1, holds 0.002% of supply. Sells before you"');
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
    expect(text(markup)).toContain(`and ${400 - drawn} smaller wallets`);
    expect(markup).toContain('holds 3.9% of supply');  // крупнейший стоит последним во входе
    expect(markup).not.toContain('holds 0.01% of supply');
    // Доли неизвестны — «меньше» было бы догадкой.
    expect(text(map([group({ shares: shares.map(() => null) })]))).toContain(`and ${390 - drawn} more wallets`);
    expect(text(map([group({ shares: shares.slice(0, drawn + 1) })]))).toContain('and 1 smaller wallet ');
    expect(map([group({ shares: [1, 2, 3] })])).not.toMatch(/smaller|more wallet/);
  });

  test('у каждой группы хотя бы один круг, даже если она мельче всех видимых; кругов не больше 60', () => {
    const big = group({ shares: Array.from({ length: 390 }, () => null), supplyPct: 6.69 });
    const tiny = group({ id: 'creator', shares: Array.from({ length: 8 }, () => null), supplyPct: 0.0131, from: 390, note: 'creator and linked wallets' });
    const markup = map([big, tiny]);
    expect(count(markup, '<circle')).toBe(60);
    expect(markup).toContain('aria-label="8 linked wallets circled as one group, 0.0131% of supply"');
    expect(markup).toContain('one of 8 wallets that hold 0.0131% together');
    expect(text(markup)).toContain('creator and linked wallets');
    expect(text(markup)).toContain('and 338 more wallets');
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

test('LinkedWallets: рисунок группы без кнопок, с подписью пером и числом скрытых', () => {
  const markup = html(<LinkedWallets group={group({ shares: Array.from({ length: 390 }, () => null), note: '390 wallets, one owner' })} />);
  expect(markup).toMatch(/<figure class="ti-linked"><svg viewBox="0 0 412 /);
  expect(markup).not.toContain('<button');
  expect(count(markup, 'ti-stroke-pen')).toBe(1);
  expect(text(markup)).toMatch(/and \d+ more wallets 390 wallets, one owner/);
  expect(html(<LinkedWallets group={group({ shares: [] })} />)).toBe('');
});
