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

describe('amount ruler', () => {
  const ruler = (over: Partial<ComponentProps<typeof AmountRuler>> = {}) => html(<AmountRuler value={2_000} onChange={() => {}} {...over} />);
  const label = (over: Partial<ComponentProps<typeof AmountRuler>>) => text(ruler(over).split('ti-ruler-ends')[1]!);

  test('one real range with step 1: the browser itself handles arrows, Home and End', () => {
    const markup = ruler({ label: 'How much you buy' });
    expect(markup.match(/<input/g)).toHaveLength(1);
    expect(markup).not.toContain('role="slider"');
    expect(markup).toContain(`type="range" min="0" max="${STOPS.length - 1}" step="1"`);
    expect(attr(markup, 'aria-label')).toEqual(['How much you buy']);
  });

  test('the next step is the next round amount', () => {
    const onChange = vi.fn();
    const input = elements(() => AmountRuler({ value: 1_000, onChange })).find((e) => e.type === 'input') as unknown as ReactElement<ComponentProps<'input'>>;
    for (const by of [1, -1]) {
      input.props.onChange!({ target: { value: String(Number(input.props.value) + by) } } as Parameters<NonNullable<ComponentProps<'input'>['onChange']>>[0]);
    }
    expect(onChange.mock.calls).toEqual([[1_100], [950]]);
  });

  test('aria-valuetext is in dollars, with the verdict word if there is one', () => {
    expect(attr(ruler(), 'aria-valuetext')).toEqual(['$2,000']);
    expect(attr(ruler({ value: 1_234, word: 'Danger' }), 'aria-valuetext')).toEqual(['$1,234, Danger']);
  });

  const hatchFrom = (safeUpTo: number) => Number(ruler({ safeUpTo }).match(/ti-hatch-wide" d="M(\d+)/)?.[1]);
  test('the hatching is above the safe amount, and covers everything at zero', () => {
    expect(hatchFrom(0)).toBe(0);
    expect(hatchFrom(2_000)).toBeGreaterThan(hatchFrom(500));
    expect(ruler({ safeUpTo: 20_000 })).not.toContain('ti-stroke-hatch');
    expect(label({ safeUpTo: 0 })).toContain('no amount is safe here');
    expect(label({ safeUpTo: 475.9 })).toContain('ice holds up to $475 ');   // not overstated
    expect(label({ safeUpTo: 20_000 })).toContain('any amount holds if you sell first');
  });

  test('the longest caption is on one line: between the edges or, on a phone, on its own', () => {
    const css = readFileSync('components/ink/system.css', 'utf8');
    const [, least, share, most] = css.match(/^\.ti-ruler-ends \.pen-small \{ font-size: clamp\((\d+)px, ([\d.]+)cqw, (\d+)px\); white-space: nowrap; \}$/m)!.map(Number);
    const own = Number(css.match(/^@container \(max-width: (\d+)px\) \{ \.ti-ruler-ends \{ flex-wrap: wrap; \} \.ti-ruler-ends > :nth-child\(2\) \{ order: 1; flex-basis: 100%;/m)![1]);
    const [pen, print] = ['nanum-pen', 'besley-400'].map((font) => fontWidth(`public/fonts/${font}.ttf`)) as [ReturnType<typeof fontWidth>, ReturnType<typeof fontWidth>];
    const says = Math.max(...['any amount holds if you sell first', 'ice holds up to $19,500', 'no amount is safe here'].map(pen));
    // The ruler is the screen without 20 px margins: 360, 375 and 430, the edge of the rule, a wide screen.
    for (const width of [320, 335, 390, own, own + 1, 595, 720, 956]) {
      const ends = width > own ? (print('$100') + print('$20,000')) * 16 + 2 * 8 : 0;
      expect([width, says * Math.min(most!, Math.max(least!, (share! * width) / 100)) + ends <= width]).toEqual([width, true]);
    }
  });

  test('not computed: no hatching and no promises', () => {
    for (const safeUpTo of [undefined, null]) {
      expect(ruler({ safeUpTo })).not.toContain('ti-stroke-hatch');
      expect(label({ safeUpTo })).not.toMatch(/safe|holds/);
    }
    expect(label({ safeUpTo: null })).toContain('Safe amount not checked');
  });

  test('own limit: the last position is exactly the limit, no NaN', () => {
    expect(stopsOf(100, 1_234).slice(-2)).toEqual([1_200, 1_234]);
    expect(stopsOf(10, 60)).toEqual([...new Set(stopsOf(10, 60))].sort((a, b) => a - b));
    for (const over of [{ value: 1_234, max: 1_234 }, { value: 60, max: 60 }, { value: 90_000 }, { value: 7, min: 0.5, max: 9 }]) {
      expect(ruler({ safeUpTo: 500, ...over })).not.toMatch(/NaN|Infinity|undefined/);
    }
  });
});

describe('time tags', () => {
  const SELL: TimeTag = { id: 'sell', label: 'You sell', at: 11, says: 'When you sell', drop: false };
  const LINKED: TimeTag = { id: 'g1', label: 'linked', at: 0 };
  const box = { axis: 88, x: (i: number) => 16 + (i + 1) * 50, step: 50, max: 11, width: 640, marks: [] };

  /** A tag as the browser sees it: live handlers, only the necessary nodes. */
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

  test('arrows move by one step, not past 0 and 11', () => {
    const middle = tag('g1', [{ ...LINKED, at: 5 }, SELL]);
    for (const key of ['ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowUp', 'Home', 'End']) middle.press(key);
    expect(middle.onMove.mock.calls).toEqual([4, 4, 6, 6, 0, 11].map((at) => ['g1', at]));

    const first = tag('g1');
    first.press('ArrowLeft');
    const last = tag('sell');
    last.press('ArrowRight');
    expect([...first.onMove.mock.calls, ...last.onMove.mock.calls]).toEqual([]);
    last.press('Tab');
    expect(last.preventDefault).toHaveBeenCalledTimes(1);   // Tab moves on by itself
  });

  test('dragging: the step changes when the tag is closer to the next mark; it does not go past the edge', () => {
    const t = tag('g1');
    t.drag(400);                       // no press, just the cursor over the tag
    t.down(170);                       // the tag is at 66 + 100 and was grabbed 4 px to the right
    for (const x of [190, 200, 260, 5_000, -5_000]) t.drag(x);
    expect(t.onMove.mock.calls).toEqual([1, 2, 11, 0].map((at) => ['g1', at]));
    t.free();
    t.drag(400);
    expect(t.onMove).toHaveBeenCalledTimes(4);

    const right = tag('g1');
    right.down(170, 2);                // right mouse button
    right.drag(400);
    expect(right.onMove).not.toHaveBeenCalled();
  });

  test('Delete, Backspace and the button remove an event; focus moves to the neighbouring tag', () => {
    const t = tag('g1');
    t.press('Delete');
    t.press('Backspace');
    t.remove!(t.send({}));
    expect(t.onDrop.mock.calls).toEqual([['g1'], ['g1'], ['g1']]);
    expect(t.focus.mock.calls).toEqual([['sell'], ['sell'], ['sell']]);
  });

  test("'You sell' cannot be removed", () => {
    const t = tag('sell');
    t.press('Delete');
    t.press('Backspace');
    expect(t.remove).toBeUndefined();
    expect(t.onDrop).not.toHaveBeenCalled();
  });

  const rules = (tags: TimeTag[]) => html(<TimeRuler tags={tags} onMove={() => {}} onDrop={() => {}} />);

  test('server: 12 steps of 2 hours, a tag has a name, a place and a time in words', () => {
    const markup = rules([{ ...LINKED, at: 3 }, SELL]);
    expect(attr(markup, 'role')).toEqual(['slider', 'slider']);
    expect(attr(markup, 'aria-label')).toEqual(['linked', 'Remove linked', 'When you sell']);
    expect(attr(markup, 'aria-valuemax')).toEqual(['11', '11']);
    expect(attr(markup, 'aria-valuetext')).toEqual(['8 h', '24 h']);
    expect(text(markup)).toBe('8 h 24 h now 6 h 12 h 18 h linked You sell');   // the "24 h" mark gave its place to the time of the tag
    expect(markup).not.toMatch(/NaN|undefined/);
  });

  test.each([
    ['apart', [0, 4, 7, 11]], ['close together', [5, 6, 6, 7]], ['in the same hour', [4, 4, 4, 4]], ['at the left edge', [0, 0, 1, 1]], ['at the right edge', [11, 11, 11, 10]],
  ])('tags do not overlap and do not go outside the ruler: %s', (_, at) => {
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

  test.each([640, 343])("the point is under its tag at every step, the 'remove' button is next to it and inside the ruler: %i px", (width) => {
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

describe('first render in the browser', () => {
  afterEach(() => void vi.unstubAllGlobals());

  test('matches the server one: line widths are measured after hydration', () => {
    const page = () => html(<TimeRuler tags={[{ id: 'g1', label: 'linked', at: 3 }]} onMove={() => {}} />);
    const server = page();
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ measureText: () => ({ width: 1 }) }) }) });
    expect(page()).toBe(server);
  });
});
