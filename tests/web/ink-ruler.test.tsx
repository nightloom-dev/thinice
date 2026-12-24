import { readFileSync } from 'node:fs';
import type { ComponentProps, ReactElement } from 'react';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { AmountRuler, STOPS, stopsOf } from '../../components/ink/ruler.tsx';
import { TimeRuler, TimeTags, type TimeTag } from '../../components/ink/time.tsx';
import { elements } from './elements';
import { fontWidth } from './font.ts';
import { text } from './text';

const attr = (markup: string, name: string) => [...markup.matchAll(new RegExp(` ${name}="([^"]*)"`, 'g'))].map((m) => m[1]!);

describe('линейка суммы', () => {
  const ruler = (over: Partial<ComponentProps<typeof AmountRuler>> = {}) => html(<AmountRuler value={2_000} onChange={() => {}} {...over} />);
  const label = (over: Partial<ComponentProps<typeof AmountRuler>>) => text(ruler(over).split('ti-ruler-ends')[1]!);

  test('один настоящий range с шагом 1: стрелки, Home и End двигает сам браузер', () => {
    const markup = ruler({ label: 'How much you buy' });
    expect(markup.match(/<input/g)).toHaveLength(1);
    expect(markup).not.toContain('role="slider"');
    expect(markup).toContain(`type="range" min="0" max="${STOPS.length - 1}" step="1"`);
    expect(attr(markup, 'aria-label')).toEqual(['How much you buy']);
  });

  test('соседний шаг — соседняя круглая сумма', () => {
    const onChange = vi.fn();
    const input = elements(() => AmountRuler({ value: 1_000, onChange })).find((e) => e.type === 'input') as unknown as ReactElement<ComponentProps<'input'>>;
    for (const by of [1, -1]) {
      input.props.onChange!({ target: { value: String(Number(input.props.value) + by) } } as Parameters<NonNullable<ComponentProps<'input'>['onChange']>>[0]);
    }
    expect(onChange.mock.calls).toEqual([[1_100], [950]]);
  });

  test('aria-valuetext — доллары, со словом вердикта, если он есть', () => {
    expect(attr(ruler(), 'aria-valuetext')).toEqual(['$2,000']);
    expect(attr(ruler({ value: 1_234, word: 'Danger' }), 'aria-valuetext')).toEqual(['$1,234, Danger']);
  });

  const hatchFrom = (safeUpTo: number) => Number(ruler({ safeUpTo }).match(/ti-hatch-wide" d="M(\d+)/)?.[1]);
  test('штриховка — выше безопасной суммы, при нуле — вся', () => {
    expect(hatchFrom(0)).toBe(0);
    expect(hatchFrom(2_000)).toBeGreaterThan(hatchFrom(500));
    expect(ruler({ safeUpTo: 20_000 })).not.toContain('ti-stroke-hatch');
    expect(label({ safeUpTo: 0 })).toContain('no amount is safe here');
    expect(label({ safeUpTo: 475.9 })).toContain('ice holds up to $475 ');   // не завышаем
    expect(label({ safeUpTo: 20_000 })).toContain('any amount holds if you sell first');
  });

  test('самая длинная подпись — в одну строку: между краями или, на телефоне, на своей', () => {
    const css = readFileSync('components/ink/system.css', 'utf8');
    const [, least, share, most] = css.match(/^\.ti-ruler-ends \.pen-small \{ font-size: clamp\((\d+)px, ([\d.]+)cqw, (\d+)px\); white-space: nowrap; \}$/m)!.map(Number);
    const own = Number(css.match(/^@container \(max-width: (\d+)px\) \{ \.ti-ruler-ends \{ flex-wrap: wrap; \} \.ti-ruler-ends > :nth-child\(2\) \{ order: 1; flex-basis: 100%;/m)![1]);
    const [pen, print] = ['nanum-pen', 'besley-400'].map((font) => fontWidth(`public/fonts/${font}.ttf`)) as [ReturnType<typeof fontWidth>, ReturnType<typeof fontWidth>];
    const says = Math.max(...['any amount holds if you sell first', 'ice holds up to $19,500', 'no amount is safe here'].map(pen));
    // Линейка — экран без полей по 20 px: 360, 375 и 430, край правила, широкий экран.
    for (const width of [320, 335, 390, own, own + 1, 595, 720, 956]) {
      const ends = width > own ? (print('$100') + print('$20,000')) * 16 + 2 * 8 : 0;
      expect([width, says * Math.min(most!, Math.max(least!, (share! * width) / 100)) + ends <= width]).toEqual([width, true]);
    }
  });

  test('не посчитали — ни штриховки, ни обещаний', () => {
    for (const safeUpTo of [undefined, null]) {
      expect(ruler({ safeUpTo })).not.toContain('ti-stroke-hatch');
      expect(label({ safeUpTo })).not.toMatch(/safe|holds/);
    }
    expect(label({ safeUpTo: null })).toContain('Safe amount not checked');
  });

  test('свой предел: последняя позиция — ровно он, NaN нет', () => {
    expect(stopsOf(100, 1_234).slice(-2)).toEqual([1_200, 1_234]);
    expect(stopsOf(10, 60)).toEqual([...new Set(stopsOf(10, 60))].sort((a, b) => a - b));
    for (const over of [{ value: 1_234, max: 1_234 }, { value: 60, max: 60 }, { value: 90_000 }, { value: 7, min: 0.5, max: 9 }]) {
      expect(ruler({ safeUpTo: 500, ...over })).not.toMatch(/NaN|Infinity|undefined/);
    }
  });
});

describe('метки времени', () => {
  const SELL: TimeTag = { id: 'sell', label: 'You sell', at: 11, says: 'When you sell', drop: false };
  const LINKED: TimeTag = { id: 'g1', label: 'linked', at: 0 };
  const box = { axis: 88, x: (i: number) => 16 + (i + 1) * 50, step: 50, max: 11, width: 640, marks: [] };

  /** Метка, как её видит браузер: обработчики живые, узлы — самое нужное. */
  function tag(id: 'sell' | 'g1', tags = [LINKED, SELL]) {
    const [onMove, onDrop, focus, preventDefault] = [vi.fn(), vi.fn(), vi.fn(), vi.fn()];
    const all = elements(() => TimeTags({ ...box, tags, onMove, onDrop }));
    const { label, says } = tags.find((t) => t.id === id)!;
    const props = all.find((e) => e.props.role === 'slider' && e.props['aria-label'] === (says ?? label))!.props;
    const currentTarget = {
      setPointerCapture: () => {},
      parentElement: { getBoundingClientRect: () => ({ left: 100 }), querySelectorAll: () => tags.map((t) => ({ focus: () => focus(t.id) })) },
    };
    const send = (event: object) => ({ button: 0, preventDefault, currentTarget, ...event }) as never;
    return {
      onMove, onDrop, focus, preventDefault,
      press: (key: string) => props.onKeyDown!(send({ key })),
      down: (clientX: number, button = 0) => props.onPointerDown!(send({ clientX, button })),
      drag: (clientX: number) => props.onPointerMove!(send({ clientX })),
      free: () => props.onLostPointerCapture!(send({})),
      remove: all.find((e) => e.props['aria-label'] === `Remove ${label}`)?.props.onClick,
      send,
    };
  }

  test('стрелки двигают на шаг, дальше 0 и 11 — некуда', () => {
    const middle = tag('g1', [{ ...LINKED, at: 5 }, SELL]);
    for (const key of ['ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowUp', 'Home', 'End']) middle.press(key);
    expect(middle.onMove.mock.calls).toEqual([4, 4, 6, 6, 0, 11].map((at) => ['g1', at]));

    const first = tag('g1');
    first.press('ArrowLeft');
    const last = tag('sell');
    last.press('ArrowRight');
    expect([...first.onMove.mock.calls, ...last.onMove.mock.calls]).toEqual([]);
    last.press('Tab');
    expect(last.preventDefault).toHaveBeenCalledTimes(1);   // Tab уходит дальше сам
  });

  test('тянут: шаг меняется, когда метка ближе к соседнему делению; за край не уходит', () => {
    const t = tag('g1');
    t.drag(400);                       // без нажатия — просто курсор над меткой
    t.down(170);                       // метка на 66 + 100, взяли на 4 px правее
    for (const x of [190, 200, 260, 5_000, -5_000]) t.drag(x);
    expect(t.onMove.mock.calls).toEqual([1, 2, 11, 0].map((at) => ['g1', at]));
    t.free();
    t.drag(400);
    expect(t.onMove).toHaveBeenCalledTimes(4);

    const right = tag('g1');
    right.down(170, 2);                // правая кнопка мыши
    right.drag(400);
    expect(right.onMove).not.toHaveBeenCalled();
  });

  test('событие снимают Delete, Backspace и кнопка; фокус переходит на соседнюю метку', () => {
    const t = tag('g1');
    t.press('Delete');
    t.press('Backspace');
    t.remove!(t.send({}));
    expect(t.onDrop.mock.calls).toEqual([['g1'], ['g1'], ['g1']]);
    expect(t.focus.mock.calls).toEqual([['sell'], ['sell'], ['sell']]);
  });

  test('«You sell» не снимается', () => {
    const t = tag('sell');
    t.press('Delete');
    t.press('Backspace');
    expect(t.remove).toBeUndefined();
    expect(t.onDrop).not.toHaveBeenCalled();
  });

  const rules = (tags: TimeTag[]) => html(<TimeRuler tags={tags} onMove={() => {}} onDrop={() => {}} />);

  test('сервер: 12 шагов по 2 часа, у метки имя, место и время словами', () => {
    const markup = rules([{ ...LINKED, at: 3 }, SELL]);
    expect(attr(markup, 'role')).toEqual(['slider', 'slider']);
    expect(attr(markup, 'aria-label')).toEqual(['linked', 'Remove linked', 'When you sell']);
    expect(attr(markup, 'aria-valuemax')).toEqual(['11', '11']);
    expect(attr(markup, 'aria-valuetext')).toEqual(['8 h', '24 h']);
    expect(text(markup)).toBe('8 h 24 h now 6 h 12 h 18 h linked You sell');   // деление «24 h» уступило место времени метки
    expect(markup).not.toMatch(/NaN|undefined/);
  });

  test.each([
    ['врозь', [0, 4, 7, 11]], ['рядом', [5, 6, 6, 7]], ['в одном часе', [4, 4, 4, 4]], ['у левого края', [0, 0, 1, 1]], ['у правого края', [11, 11, 11, 10]],
  ])('метки не налезают друг на друга и не выходят за линейку: %s', (_, at) => {
    const markup = rules(['linked', 'mint', 'SUI', 'You sell'].map((label, i) => ({ id: label, label, at: at[i]!, drop: label !== 'You sell' })));
    const styles = [...markup.matchAll(/<button[^>]* style="([^"]*)"/g)].map((m) => m[1]!);
    const boxes = styles.map((style) => {
      const of = (name: string) => Number(style.match(new RegExp(`(?:^|;)${name}:(-?[\\d.]+)`))?.[1]);
      return { left: of('left'), top: of('top'), width: of('width') || 34 };
    });
    expect(boxes).toHaveLength(7);
    for (const [i, a] of boxes.entries()) {
      expect(a.left).toBeGreaterThanOrEqual(0);
      expect(a.left + a.width).toBeLessThanOrEqual(640);
      expect(a.top).toBeGreaterThanOrEqual(0);
      for (const b of boxes.slice(i + 1)) {
        expect(a.left + a.width <= b.left || b.left + b.width <= a.left || Math.abs(a.top - b.top) >= 34).toBe(true);
      }
    }
  });

  test.each([640, 343])('остриё под своей меткой на всех шагах, а кнопка «снять» рядом и в линейке: %i px', (width) => {
    const step = (width - 32) / 12;
    for (let at = 0; at < 12; at++) {
      const markup = html(<TimeTags tags={[{ id: 'g1', label: '6 linked wallets', at }]} onMove={() => {}} onDrop={() => {}}
        axis={88} x={(i) => 16 + (i + 1) * step} step={step} max={11} width={width} marks={[]} />);
      const [tag, drop] = attr(markup, 'style').filter((style) => style.includes('z-index')).map((style) => (name: string) =>
        Number(style.match(new RegExp(`(?:^|;)${name}:(-?[\\d.]+)`))?.[1]));
      const [left, own, point] = [tag!('left'), tag!('width'), tag!('--point')];
      expect(point).toBeGreaterThan(0);
      expect(point).toBeLessThan(own);
      expect(left + point).toBeCloseTo(16 + (at + 1) * step);
      const button = drop!('left');
      expect(button).toBeGreaterThanOrEqual(0);
      expect(button + 34).toBeLessThanOrEqual(width);
      expect(button >= left + own || button + 34 <= left).toBe(true);
    }
  });
});

describe('первый рендер в браузере', () => {
  afterEach(() => void vi.unstubAllGlobals());

  test('совпадает с серверным: ширину строк измеряем после гидрации', () => {
    const page = () => html(<TimeRuler tags={[{ id: 'g1', label: 'linked', at: 3 }]} onMove={() => {}} />);
    const server = page();
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ measureText: () => ({ width: 1 }) }) }) });
    expect(page()).toBe(server);
  });
});
