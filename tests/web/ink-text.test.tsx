import { readFileSync } from 'node:fs';
import type { ComponentProps, ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup as html, renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { Button, Down, Field, Pick, Tabs } from '../../components/ink/forms.tsx';
import { Amount, Back, Notice, Sum, Verdict } from '../../components/ink/text.tsx';
import { gluedText, text } from './text';

// DOM в тестах нет: пока `live.on`, состояние Sum лежит в массиве, «перерисовываем» вызовом компонента.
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

describe('Sum: сумма правится на месте', () => {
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

  test('по нажатию — поле с той же суммой, текст в нём выделен', () => {
    expect(draw().type).toBe('button');
    expect(draw().props['aria-label']).toBe('Amount, $2,000. Change');
    open();
    expect(draw().type).toBe('input');
    expect(input()).toMatchObject({ value: '$2,000', autoFocus: true, 'aria-label': 'Amount' });
    const select = vi.fn();
    input().onFocus({ target: { select } } as unknown as Parameters<Input['onFocus']>[0]);
    expect(select).toHaveBeenCalledOnce();
  });

  test('readOnly: нажатие поле не открывает, фокус остаётся на кнопке', () => {
    const locked = () => { live.next = 0; return Sum({ value: 2_000, onChange, readOnly: true }) as ReactElement<Record<string, unknown>>; };
    expect(locked().props).toMatchObject({ 'aria-disabled': true });
    expect(locked().props.disabled).toBeUndefined();
    (locked().props.onClick as () => void)();
    expect(locked().type).toBe('button');
  });

  test.each([
    ['2k', 2_000], ['1.5K', 1_500], ['$3,000', 3_000], ['$ 700', 700], ['1234.6', 1_235],
    ['5', 100], ['99', 100], ['20001', 20_000], ['500k', 20_000], ['9'.repeat(400), 20_000],
  ])('«%s» — это $%i', (typed, amount) => {
    open(500);
    type(typed, 500);
    press('Enter', 500);
    expect(onChange.mock.calls).toEqual([[amount]]);
    expect(draw(500).type).toBe('button');
  });

  test('уход с поля сохраняет', () => {
    open();
    type('700');
    leave();
    expect(onChange.mock.calls).toEqual([[700]]);
    expect(draw().type).toBe('button');
  });

  test('Escape отменяет', () => {
    open();
    type('700');
    press('Escape');
    expect(onChange).not.toHaveBeenCalled();
    expect(draw().type).toBe('button');
  });

  test.each(['', '$', '0', '-500', 'abc', '1.2.3', '5m'])('непонятное «%s» сумму не меняет', (typed) => {
    open();
    type(typed);
    press('Enter');
    expect(onChange).not.toHaveBeenCalled();
    expect(draw().type).toBe('button');
  });

  test('меньше доллара: имя кнопки и поле — с центами, как видимая сумма', () => {
    expect(draw(0.3).props).toMatchObject({ 'aria-label': 'Amount, $0.30. Change', children: '$0.30' });
    open(0.3);
    expect(input(0.3).value).toBe('$0.30');
  });

  test.each([1234.56, 64_000, 0.6, 0.001])('текст не тронули — сумма %d остаётся, а не округляется и не режется', (value) => {
    open(value);
    leave(value);
    expect(onChange).not.toHaveBeenCalled();
  });

  test('после Enter и Escape фокус возвращается на сумму, и тот же Enter её не нажмёт; после ухода мышью — нет', () => {
    for (const key of ['Enter', 'Escape']) {
      open();
      expect(press(key)).toHaveBeenCalledOnce();
      expect(draw().props.autoFocus).toBe(true);
    }
    open();
    leave();
    expect(draw().props.autoFocus).toBe(false);
  });

  test('обычные клавиши поле не закрывают', () => {
    open();
    expect(press('5')).not.toHaveBeenCalled();
    expect(draw().type).toBe('input');
  });
});

describe('Verdict', () => {
  test('обе суммы — текстом, процент посчитан сам, безубыток словами', () => {
    const markup = html(<Verdict token="LOFI" amount={2_000} back={707} reason="if 6 linked wallets sell first." breakEven={18.3} />);
    expect(text(markup)).toBe('Buying LOFI for $2,000 $707 back −65% if 6 linked wallets sell first. To break even, the price has to rise 18%');
    expect(markup).toMatch(/^<div class="ti-verdict"><h1 /);
  });

  test('в плюсе — сколько цена может упасть', () => {
    expect(text(html(<Verdict title="Holding LOFI worth" amount={2_000} back={1_990} breakEven={-4} />)))
      .toBe('Holding LOFI worth $2,000 $1,990 back You stay in profit until the price falls 4%');
  });

  test.each([[0.42, 'rise 0.4%'], [0.96, 'rise 1%'], [999.4, 'rise 999%'], [999.6, 'rise about 11×'], [1234.5, 'rise about 13×'], [10_157, 'rise about 100×'], [123_456, 'rise about 1,200×'], [-0.5, 'falls 0.5%']])('безубыток %d — «%s»', (by, words) => {
    expect(text(html(<Verdict token="LOFI" amount={1_000} back={900} breakEven={by} />))).toMatch(new RegExp(`${words}$`));
  });

  test.each([0, 0.01, NaN, Infinity])('безубыток %d не пишем, и пустого блока под заголовком нет', (by) => {
    const markup = html(<Verdict token="LOFI" amount={1_000} back={900} breakEven={by} />);
    expect(text(markup)).toBe('Buying LOFI for $1,000 $900 back');
    expect(markup).not.toContain('print-lead');
    expect(html(<Verdict token="LOFI" amount={1_000} back={900} breakEven={by} reason="if you sell first." />)).toContain('print-lead');
  });

  test('галочка только когда держит, и жест снаружи сильнее потери', () => {
    expect(html(<Verdict token="LOFI" amount={1_000} back={990} />)).toContain('ti-tick');
    expect(html(<Verdict token="LOFI" amount={1_000} back={960} />)).not.toContain('ti-tick');
    expect(html(<Verdict token="LOFI" amount={1_000} back={990} state="cracks" />)).not.toContain('ti-tick');
  });

  test('слова вместо суммы: ни одной суммы назад, место в строке посчитано', () => {
    const markup = html(<Verdict title="Buying LOFI for $2,000" say="the pool didn’t answer" reason="No number is better than a wrong one." />);
    expect(text(markup)).toBe('Buying LOFI for $2,000 the pool didn’t answer No number is better than a wrong one.');
    expect(markup).toMatch(/--n:\d+\.\d\d/);
    expect(markup).not.toContain('role="status"');
    expect(html(<Verdict title="Buying LOFI" say="reading the pool" busy reason="Looking." />)).toContain('role="status"');
  });

  test('с onAmount сумма — кнопка внутри заголовка, без него — нет', () => {
    const markup = html(<Verdict token="LOFI" amount={2_000} back={707} onAmount={() => {}} />);
    expect(markup).toMatch(/<h1.*<button[^>]*aria-label="Amount, \$2,000\. Change"[^>]*>.*\$2,000.*<\/button>.*<\/h1>/);
    expect(html(<Verdict token="LOFI" amount={2_000} back={707} />)).not.toContain('<button');
  });

  test('имя монеты — только текст', () => {
    expect(html(<Verdict token="<img src=x>" amount={2_000} back={707} />)).not.toContain('<img');
  });
});

test('Amount: обе суммы текстом, «back» отделён пробелом', () => {
  const markup = html(<Amount label="Ice cracks" amount={12_000} back={10_440} />);
  expect(text(markup)).toBe('Ice cracks $12,000 $10,440 back');
  expect(gluedText(markup)).toContain('$10,440 back');
});

describe('Notice', () => {
  const news = html(
    <Notice title="Linked wallets sold." wallets={[3, 2, 1]} sold={1} amount={900} back={500} actions={<Button size="sm">See it</Button>} />,
  );

  test('область с именем, обе суммы и действие', () => {
    expect(news).toMatch(/^<aside [^>]*aria-label="News"/);
    expect(html(<Notice title="Checked 14 minutes ago." label="This check is old" />)).toContain('aria-label="This check is old"');
    expect(gluedText(news)).toBe('Linked wallets sold. $900 $500 back See it');
  });

  test('кошельки: зачёркнуты проданные, счёт — словами; слишком много — без кругов', () => {
    const svg = news.match(/<svg class="ti-dots".*?<\/svg>/)![0];
    expect(svg).toContain('role="img" aria-label="1 of 3 sold"');
    expect(svg.match(/<circle/g)).toHaveLength(3);
    expect(svg.match(/<path/g)).toHaveLength(1);
    expect(html(<Notice title="10 of 390 sold." wallets={Array(390).fill(1)} sold={10} />)).not.toContain('ti-dots');
  });
});

describe('Pick', () => {
  const options = [{ id: 'buy', label: 'Buying' }, { id: 'hold', label: 'Holding' }];

  test('настоящий select с именем и выбранным словом', () => {
    const markup = html(<Pick label="Buying or holding" value="hold" options={options} onChange={() => {}} />);
    expect(markup).toMatch(/<select aria-label="Buying or holding">/);
    expect(markup).toContain('<option value="hold" selected="">Holding</option>');
    expect(markup).toContain('<span aria-hidden="true">Holding</span>');
  });

  test('выбор отдаёт id', () => {
    const onChange = vi.fn();
    const select = find(Pick({ label: 'Mode', value: 'buy', options, onChange }), 'select')[0]!;
    (select.props.onChange as (event: unknown) => void)({ target: { value: 'hold' } });
    expect(onChange.mock.calls).toEqual([['hold']]);
  });
});

describe('Tabs', () => {
  test('со ссылками — nav с именем, текущая страница отмечена, новости пером', () => {
    const markup = html(<Tabs label="This wallet" value="watch" line items={[{ id: 'hand', label: 'In hand now', href: '/w' }, { id: 'watch', label: 'Watching', href: '/w/watch', news: 1 }]}>Wallet 0x12</Tabs>);
    expect(markup).toContain('<nav class="ti-tabs" aria-label="This wallet">');
    expect(markup.match(/aria-current="page"/g)).toHaveLength(1);
    expect(markup).toMatch(/<a [^>]*aria-current="page"[^>]*>Watching/);
    expect(gluedText(markup)).toBe('In hand nowWatching 1 newWallet 0x12');
  });

  test('без ссылок — группа кнопок, нажатие отдаёт id', () => {
    const onChange = vi.fn();
    const props = { label: 'Period', value: '7', onChange, items: [{ id: '7', label: '7 days' }, { id: '30', label: '30 days', news: 0 }] };
    const markup = html(<Tabs {...props} />);
    expect(markup).toContain('role="group" aria-label="Period"');
    expect(markup).toContain('<button type="button" aria-pressed="true">7 days</button><button type="button" aria-pressed="false">30 days</button>');
    (find(Tabs(props), 'button')[1]!.props.onClick as () => void)();
    expect(onChange.mock.calls).toEqual([['30']]);
  });
});

test('Button: с href — ссылка, без него — кнопка, которая не отправляет форму', () => {
  expect(html(<Button variant="primary">Fix this trade</Button>)).toBe('<button type="button" class="ti-btn print-row ti-btn-primary">Fix this trade</button>');
  const link = html(<Button variant="text" href="/t/x/map">Show the wallets</Button>);
  expect(link).toMatch(/^<a [^>]*href="\/t\/x\/map"/);
  expect(link).toContain('class="ti-text print-base"');
});

test('Field: подпись связана с полем, даже скрытая', () => {
  expect(html(<Field label="Search" hideLabel size="sm" placeholder="Token" />))
    .toBe('<label class="ti-field print-base"><span class="ti-sr">Search</span><input type="text" placeholder="Token" class="ti-input ti-input-sm print-base"/></label>');
});

test('у суммы в заголовке цель не меньше 44 px', () => {
  expect(readFileSync('components/ink/screens.css', 'utf8')).toMatch(/\.sum::after \{[^}]*height: max\(100%, 44px\)/);
});

test('все части рендерятся на сервере без document и без предупреждений React', () => {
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

/** Элементы тега в дереве части: живые обработчики без DOM. */
function find(node: ReactNode, tag: string): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap((child) => find(child, tag));
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as ReactElement<Record<string, unknown>>;
  return [...(element.type === tag ? [element] : []), ...find(element.props.children as ReactNode, tag)];
}
