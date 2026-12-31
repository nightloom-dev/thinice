import { readFileSync } from 'node:fs';
import type { ComponentProps, ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup as html, renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { Button, Down, Field, Pick, Tabs } from '../../components/ink/forms.tsx';
import { inPen, usdSmall } from '../../components/ink/pen.ts';
import { Amount, Back, Notice, OneLine, printed, Sum, Verdict } from '../../components/ink/text.tsx';
import { fontWidth } from './font';
import { gluedText, text } from './text';

// The tests have no DOM: while `live.on` is set the Sum state lives in an array, and calling the component re-renders
// it.
const live = vi.hoisted(() => ({ on: false, cells: [] as { current: unknown }[], next: 0 }));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return {
    ...react,
    useState: (initial: unknown) => {
      if (!live.on) return react.useState(initial);
      const cell = (live.cells[live.next++] ??= { current: initial });
      return [cell.current, (value: unknown) => { cell.current = value; }];
    },
  };
});

describe('Sum: the amount is edited in place', () => {
  const onChange = vi.fn();
  beforeEach(() => { live.on = true; live.cells.length = 0; onChange.mockClear(); });
  afterEach(() => { live.on = false; });

  type Input = Required<ComponentProps<'input'>>;
  const draw = (value = 2_000) => {
    live.next = 0;
    return Sum({ value, onChange }) as ReactElement<Record<string, unknown>>;
  };
  const open = (value?: number) => (draw(value).props.onClick as () => void)();
  const input = (value?: number) => draw(value).props as unknown as Input;
  const type = (typed: string, value?: number) => input(value).onChange({ target: { value: typed } } as Parameters<Input['onChange']>[0]);
  const press = (key: string, value?: number) => {
    const preventDefault = vi.fn();
    input(value).onKeyDown({ key, preventDefault } as unknown as Parameters<Input['onKeyDown']>[0]);
    return preventDefault;
  };
  const leave = (value?: number) => input(value).onBlur({} as Parameters<Input['onBlur']>[0]);

  test('pressing gives a field with the same amount and its text selected', () => {
    expect(draw().type).toBe('button');
    expect(draw().props['aria-label']).toBe('Amount, $2,000. Change');
    open();
    expect(draw().type).toBe('input');
    expect(input()).toMatchObject({ value: '$2,000', autoFocus: true, 'aria-label': 'Amount' });
    const select = vi.fn();
    input().onFocus({ target: { select } } as unknown as Parameters<Input['onFocus']>[0]);
    expect(select).toHaveBeenCalledOnce();
  });

  test('readOnly: pressing does not open the field, focus stays on the button', () => {
    const locked = () => { live.next = 0; return Sum({ value: 2_000, onChange, readOnly: true }) as ReactElement<Record<string, unknown>>; };
    expect(locked().props).toMatchObject({ 'aria-disabled': true });
    expect(locked().props.disabled).toBeUndefined();
    (locked().props.onClick as () => void)();
    expect(locked().type).toBe('button');
  });

  test.each([
    ['2k', 2_000], ['1.5K', 1_500], ['$3,000', 3_000], ['$ 700', 700], ['1234.6', 1_235],
    ['5', 100], ['99', 100], ['20001', 20_000], ['500k', 20_000], ['9'.repeat(400), 20_000],
  ])("'%s' is $%i", (typed, amount) => {
    open(500);
    type(typed, 500);
    press('Enter', 500);
    expect(onChange.mock.calls).toEqual([[amount]]);
    expect(draw(500).type).toBe('button');
  });

  test('leaving the field saves', () => {
    open();
    type('700');
    leave();
    expect(onChange.mock.calls).toEqual([[700]]);
    expect(draw().type).toBe('button');
  });

  test('Escape cancels', () => {
    open();
    type('700');
    press('Escape');
    expect(onChange).not.toHaveBeenCalled();
    expect(draw().type).toBe('button');
  });

  test.each(['', '$', '0', '-500', 'abc', '1.2.3', '5m'])("an unclear '%s' does not change the amount", (typed) => {
    open();
    type(typed);
    press('Enter');
    expect(onChange).not.toHaveBeenCalled();
    expect(draw().type).toBe('button');
  });

  test('less than a dollar: the button name and the field have cents, like the visible amount', () => {
    expect(draw(0.3).props).toMatchObject({ 'aria-label': 'Amount, $0.30. Change', children: '$0.30' });
    open(0.3);
    expect(input(0.3).value).toBe('$0.30');
  });

  test.each([1234.56, 64_000, 0.6, 0.001])('the text was not touched: the amount %d stays and is neither rounded nor cut', (value) => {
    open(value);
    leave(value);
    expect(onChange).not.toHaveBeenCalled();
  });

  test('after Enter and Escape focus returns to the amount and the same Enter does not press it; after leaving with the mouse it does not return', () => {
    for (const key of ['Enter', 'Escape']) {
      open();
      expect(press(key)).toHaveBeenCalledOnce();
      expect(draw().props.autoFocus).toBe(true);
    }
    open();
    leave();
    expect(draw().props.autoFocus).toBe(false);
  });

  test('regular keys do not close the field', () => {
    open();
    expect(press('5')).not.toHaveBeenCalled();
    expect(draw().type).toBe('input');
  });
});

describe('Verdict', () => {
  test('both amounts are text, the percentage is computed, break-even is in words', () => {
    const markup = html(<Verdict token="LOFI" amount={2_000} back={707} reason="if 6 linked wallets sell first." breakEven={18.3} />);
    expect(text(markup)).toBe('Buying LOFI for $2,000 $707 back −65% if 6 linked wallets sell first. To break even, the price has to rise 18%');
    expect(markup).toMatch(/^<div class="ti-verdict"><h1 /);
  });

  test('the pen gets the rest of the line: neither the print before it nor its own words are wider than the styles are told', () => {
    const print = fontWidth('public/fonts/besley-800.ttf'), pen = fontWidth('public/fonts/nanum-pen.ttf');
    const tight = Number(readFileSync('components/ink/tokens.css', 'utf8').match(/^\.print-headline \{.* letter-spacing: -([\d.]+)em;/m)![1]);
    for (const verb of ['for', 'worth', 'shows'] as const) {
      for (const amount of [2, 50, 222, 2_000, 20_000, 222_222, 9_999_999]) {
        for (const share of [0.01, 0.6, 0.99]) {
          const markup = html(<Verdict title="Uni" verb={verb} amount={amount} back={amount * share} />);
          const [, used, ems] = markup.match(/--used:([\d.]+)em;[^"]*--n:([\d.]+)/)!.map(Number) as [number, number, number];
          const line = ` ${verb} ${usdSmall(amount)}`;
          expect(used, line).toBeGreaterThanOrEqual(print(line) - tight * line.length);
          expect(ems, line).toBeGreaterThanOrEqual(pen(inPen(amount * share)) + 0.62 * pen(' back'));
        }
      }
    }
  });

  test('a name of any length is on one line: the styles are told no less than its width, and not much more', () => {
    const print = fontWidth('public/fonts/besley-800.ttf'), read = (file: string) => readFileSync(`components/ink/${file}.css`, 'utf8');
    const tight = Number(read('tokens').match(/^\.print-headline \{.* letter-spacing: -([\d.]+)em;/m)![1]);
    const real = (line: string) => print(line) - tight * line.length;
    for (let code = 32; code < 127; code++) {
      const char = String.fromCharCode(code);
      expect(printed(char), char).toBeGreaterThanOrEqual(real(char) - 0.005);
    }
    for (const name of ['HIPPO', 'SUDENG', 'haSUI', 'MANIFEST', 'SPRING_SUI', 'SCALLOP_SUI', 'wUSDC']) expect(printed(`Buying ${name}`) / real(`Buying ${name}`), name).toBeLessThan(1.09);
    expect(html(<OneLine text="Bought LOFI" />)).toBe(`<span class="one-line" style="--n:${printed('Bought LOFI').toFixed(2)}">Bought LOFI</span>`);
    // The two triangles of a coin don't get smaller with the letters.
    const css = read('system'), px = (rule: RegExp) => css.match(rule)!.slice(1).map(Number) as [number, number, number?];
    expect(css).toContain('.one-line { display: inline-block; max-width: 100%; font-size: clamp(16px, calc((100cqw - var(--and, 0px)) / var(--n)), 1em);');
    const [wide, gap] = px(/^\.print-headline \.ti-pick svg \{ width: (\d+)px; .*margin-left: (\d+)px;/m), [narrow, near] = px(/max-width: 560px\) \{ \.print-headline \.ti-pick svg \{ width: (\d+)px; .*margin-left: (\d+)px;/);
    expect(px(/^\.one-line:has\(\.ti-pick\) \{ --and: (\d+)px; \}/m)).toEqual([2 * (wide + gap)]);
    expect(px(/max-width: 560px\) \{ \.one-line:has\(\.ti-pick\) \{ --and: (\d+)px; \}/)).toEqual([2 * (narrow + near)]);
  });

  test('in profit: how much the price may fall', () => {
    expect(text(html(<Verdict title="Holding LOFI" verb="worth" amount={2_000} back={1_990} breakEven={-4} />)))
      .toBe('Holding LOFI worth $2,000 $1,990 back You stay in profit until the price falls 4%');
  });

  test.each([[0.42, 'rise 0.4%'], [0.96, 'rise 1%'], [999.4, 'rise 999%'], [999.6, 'rise about 11×'], [1234.5, 'rise about 13×'], [10_157, 'rise about 100×'], [123_456, 'rise about 1,200×'], [-0.5, 'falls 0.5%']])("break-even %d is '%s'", (by, words) => {
    expect(text(html(<Verdict token="LOFI" amount={1_000} back={900} breakEven={by} />))).toMatch(new RegExp(`${words}$`));
  });

  test('the longest reason has its space, and the break-even is under it: another reason does not move it', () => {
    const under = (reason: string) => /<div class="print-lead">(.*)<\/div><\/div>$/.exec(html(<Verdict token="LOFI" amount={1_000} back={900} breakEven={11} reason={reason} room="−50% if all of them sell first." />))![1]!;
    const even = '<span class="ti-even">To break even, ';
    expect(under('if you sell first.').split(even)[0]).toBe('<div data-room="−50% if all of them sell first."><div><b>−10%</b> if you sell first.</div></div>');
    expect(under('if you sell first.').split(even)[1]).toBe(under('if all of them sell first.').split(even)[1]);
  });

  test('nothing comes back: no price is high enough', () => {
    expect(text(html(<Verdict token="LOFI" amount={1_000} back={0} breakEven={Infinity} />))).toBe('Buying LOFI for $1,000 $0 back A higher price changes nothing.');
  });

  test('a screen reader gets the phrase of the wait once', () => {
    const heard = (next?: string) => text(html(<Verdict title="This wallet" verb="shows" wait={{ say: 'reading the coins', next }} />).replace(/<(\w+)[^>]*aria-hidden="true"[^>]*>.*?<\/\1>/g, ''));
    expect(heard()).toBe('This wallet shows … reading the coins…');
    expect(heard('The coins first, then their prices.')).toBe('This wallet shows … reading the coins The coins first, then their prices.');
  });

  test.each([0, 0.01, NaN])('break-even %d is not shown, and there is no empty block under the heading', (by) => {
    const markup = html(<Verdict token="LOFI" amount={1_000} back={900} breakEven={by} />);
    expect(text(markup)).toBe('Buying LOFI for $1,000 $900 back');
    expect(markup).not.toContain('print-lead');
    expect(html(<Verdict token="LOFI" amount={1_000} back={900} breakEven={by} reason="if you sell first." />)).toContain('print-lead');
  });

  test('a tick only when it holds, and a gesture from outside beats the loss', () => {
    expect(html(<Verdict token="LOFI" amount={1_000} back={990} />)).toContain('ti-tick');
    expect(html(<Verdict token="LOFI" amount={1_000} back={960} />)).not.toContain('ti-tick');
    expect(html(<Verdict token="LOFI" amount={1_000} back={990} state="cracks" />)).not.toContain('ti-tick');
  });

  test('words instead of an amount: no amount back, their space in the line is accounted for', () => {
    const markup = html(<Verdict title="Buying LOFI for $2,000" say="the pool didn’t answer" reason="No number is better than a wrong one." />);
    expect(text(markup)).toBe('Buying LOFI for $2,000 the pool didn’t answer No number is better than a wrong one.');
    expect(markup).toMatch(/--n:\d+\.\d\d/);
    expect(markup).not.toContain('role="status"');
  });

  test('words that are not known yet: the phrase stands in their place, and their line is kept for them', () => {
    const wait = { say: 'reading the pool', line: { usual: [2], got: 0 } };
    const markup = html(<Verdict title="Buying LOFI" say={null} wait={wait} reason="Looking." />);
    expect(text(markup)).toBe('Buying LOFI reading the pool Looking.');
    expect(markup).toMatch(/<span class="[^"]*ti-say[^"]*"[^>]*>\u00a0<\/span>/);
    expect(markup).toContain('ti-progress');
    expect(markup).toContain('role="status"');
    // The answer: the phrase is gone, the line is at its end.
    const answer = html(<Verdict title="Buying LOFI" say="the pool didn’t answer" wait={{ ...wait, line: { usual: [2], got: 1 } }} reason="No number." />);
    expect(text(answer)).toBe('Buying LOFI the pool didn’t answer No number.');
    expect(answer).not.toContain('role="status"');
  });

  test('with onAmount the amount is a button inside the heading, without it there is none', () => {
    const markup = html(<Verdict token="LOFI" amount={2_000} back={707} onAmount={() => {}} />);
    expect(markup).toMatch(/<h1.*<button[^>]*aria-label="Amount, \$2,000\. Change"[^>]*>.*\$2,000.*<\/button>.*<\/h1>/);
    expect(html(<Verdict token="LOFI" amount={2_000} back={707} />)).not.toContain('<button');
  });

  test('the coin name is only text', () => {
    expect(html(<Verdict token="<img src=x>" amount={2_000} back={707} />)).not.toContain('<img');
  });
});

test("Amount: both amounts are text, 'back' is separated by a space", () => {
  const markup = html(<Amount label="Ice cracks" amount={12_000} back={10_440} />);
  expect(text(markup)).toBe('Ice cracks $12,000 $10,440 back');
  expect(gluedText(markup)).toContain('$10,440 back');
});

describe('Notice', () => {
  const news = html(
    <Notice title="Linked wallets sold." wallets={[3, 2, 1]} sold={1} amount={900} back={500} actions={<Button size="sm">See it</Button>} />,
  );

  test('a named region, both amounts and the action', () => {
    expect(news).toMatch(/^<aside [^>]*aria-label="News"/);
    expect(html(<Notice title="Checked 14 minutes ago." label="This check is old" />)).toContain('aria-label="This check is old"');
    expect(gluedText(news)).toBe('Linked wallets sold. $900 $500 back See it');
  });

  test('wallets: sold ones are crossed out, the count is in words; too many are shown without circles', () => {
    const svg = news.match(/<svg class="ti-dots".*?<\/svg>/)![0];
    expect(svg).toContain('role="img" aria-label="1 of 3 sold"');
    expect(svg.match(/<circle/g)).toHaveLength(3);
    expect(svg.match(/<path/g)).toHaveLength(1);
    expect(html(<Notice title="10 of 390 sold." wallets={Array(390).fill(1)} sold={10} />)).not.toContain('ti-dots');
  });
});

describe('Pick', () => {
  const options = [{ id: 'buy', label: 'Buying' }, { id: 'hold', label: 'Holding' }];

  test('a real select with a name and the selected word', () => {
    const markup = html(<Pick label="Buying or holding" value="hold" options={options} onChange={() => {}} />);
    expect(markup).toMatch(/<select aria-label="Buying or holding">/);
    expect(markup).toContain('<option value="hold" selected="">Holding</option>');
    expect(markup).toContain('<span aria-hidden="true">Holding</span>');
  });

  test('selecting gives the id', () => {
    const onChange = vi.fn();
    const select = find(Pick({ label: 'Mode', value: 'buy', options, onChange }), 'select')[0]!;
    (select.props.onChange as (event: unknown) => void)({ target: { value: 'hold' } });
    expect(onChange.mock.calls).toEqual([['hold']]);
  });
});

describe('Tabs', () => {
  test('with links it is a named nav, the current page is marked, news is in pen', () => {
    const markup = html(<Tabs label="This wallet" value="watch" line items={[{ id: 'hand', label: 'In hand now', href: '/w' }, { id: 'watch', label: 'Watching', href: '/w/watch', news: 1 }]}>Wallet 0x12</Tabs>);
    expect(markup).toContain('<nav class="ti-tabs" aria-label="This wallet">');
    expect(markup.match(/aria-current="page"/g)).toHaveLength(1);
    expect(markup).toMatch(/<a [^>]*aria-current="page"[^>]*>Watching/);
    expect(gluedText(markup)).toBe('In hand nowWatching 1 newWallet 0x12');
  });

  test('without links it is a group of buttons, pressing gives the id', () => {
    const onChange = vi.fn();
    const props = { label: 'Period', value: '7', onChange, items: [{ id: '7', label: '7 days' }, { id: '30', label: '30 days', news: 0 }] };
    const markup = html(<Tabs {...props} />);
    expect(markup).toContain('role="group" aria-label="Period"');
    expect(markup).toContain('<button type="button" aria-pressed="true">7 days</button><button type="button" aria-pressed="false">30 days</button>');
    (find(Tabs(props), 'button')[1]!.props.onClick as () => void)();
    expect(onChange.mock.calls).toEqual([['30']]);
  });
});

test('Button: with href it is a link, without it a button that does not submit the form', () => {
  expect(html(<Button variant="primary">Fix this trade</Button>)).toBe('<button type="button" class="ti-btn print-row ti-btn-primary">Fix this trade</button>');
  const link = html(<Button variant="text" href="/t/x/map">Show the wallets</Button>);
  expect(link).toMatch(/^<a [^>]*href="\/t\/x\/map"/);
  expect(link).toContain('class="ti-text print-base"');
});

test('Field: the label is bound to the field, even a hidden one', () => {
  expect(html(<Field label="Search" hideLabel size="sm" placeholder="Token" />))
    .toBe('<label class="ti-field print-base"><span class="ti-sr">Search</span><input type="text" placeholder="Token" class="ti-input ti-input-sm print-base"/></label>');
});

test('the amount in the heading has a tap target of at least 44 px', () => {
  expect(readFileSync('components/ink/screens.css', 'utf8')).toMatch(/\.sum::after \{[^}]*height: max\(100%, 44px\)/);
});

test('all parts render on the server without document and without React warnings', () => {
  const warn = vi.spyOn(console, 'error').mockImplementation(() => {});
  expect(typeof document).toBe('undefined');
  const page = renderToString(
    <>
      <Verdict token="LOFI" amount={12_000} back={11_900} breakEven={1} onAmount={() => {}} />
      <Verdict title="Watching" say="all quiet" as="h2" />
      <Amount amount={500} back={100} /><Back /><Sum value={500} onChange={() => {}} />
      <Notice title="Old" wallets={[2, 1]} sold={2} amount={2} back={1}>Check again.</Notice>
      <Button>Go</Button><Field label="You pay" /><Down open /><Down />
      <Pick label="Token" value="a" options={[{ id: 'a', label: 'A' }]} onChange={() => {}} />
      <Tabs label="Period" value="a" items={[{ id: 'a', label: 'A', news: 2 }]} line>7 days</Tabs>
    </>,
  );
  expect(page.match(/class="ti-down"/g)).toHaveLength(2);
  expect(warn).not.toHaveBeenCalled();
  warn.mockRestore();
});

/** Elements with a tag in the tree of a part: live handlers without a DOM. */
function find(node: ReactNode, tag: string): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap((child) => find(child, tag));
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as ReactElement<Record<string, unknown>>;
  return [...(element.type === tag ? [element] : []), ...find(element.props.children as ReactNode, tag)];
}
