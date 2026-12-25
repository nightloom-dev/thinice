import { readFileSync } from 'node:fs';
import { isValidElement, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Dots, EventList, FactList, HoldingsTable, Log, ScenarioList } from '../../components/ink/lists.tsx';
import { Mistake } from '../../components/ink/mistake.tsx';
import { DIAGNOSES } from '../../components/wallet/diagnoses.ts';
import type { Diagnosis } from '../../src/contracts';
import { text } from './text.ts';

// React пишет о ключах и неверной разметке в console.error: в этих частях такого быть не должно.
beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => {
  expect(console.error).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

/** Кнопки части по порядку. Без DOM: части без хуков, их разметка — просто дерево. */
function buttons(node: ReactNode): ComponentProps<'button'>[] {
  if (Array.isArray(node)) return node.flatMap(buttons);
  if (!isValidElement<{ children?: ReactNode }>(node)) return [];
  return [...(node.type === 'button' ? [node.props as ComponentProps<'button'>] : []), ...buttons(node.props.children)];
}
const press = (part: ReactElement, index: number) => buttons(part)[index]!.onClick!({} as never);
/** Разметка по строкам: каждая начинается со своего тега. */
const rows = (markup: string, start = '<tr') => markup.split(start).slice(1).map((row) => start + row);

const WAYS = [
  { id: 'you', label: 'You sell first', back: 940 },
  { id: 'all', label: 'All big sellers sell first', back: 0.4 },
  { id: 'holder', label: 'Largest holder sells first', back: null },
  { id: 5, label: '5% of supply sells first' },
];

test('исходы: выбор отдаёт id, выбранный отмечен aria-pressed и кольцом', () => {
  const onChange = vi.fn();
  const list = ScenarioList({ items: WAYS, value: 'you', onChange });
  expect(buttons(list).map((button) => button['aria-pressed'])).toEqual([true, false]);
  press(list, 1);
  expect(onChange.mock.calls).toEqual([['all']]);
  const shown = html(list);
  expect(shown.match(/ti-stroke-ring/g)).toHaveLength(1);
  expect(text(shown)).toContain('You sell first $940');
  // Меньше доллара — не ноль.
  expect(text(shown)).toContain('All big sellers sell first under $1');
});

test('исход без суммы не нажимается: ждём — пусто, посчитать не удалось — «Not checked»', () => {
  const list = ScenarioList({ items: WAYS.slice(2), value: 'holder', onChange: vi.fn() });
  expect(buttons(list)).toEqual([]);
  const shown = html(list);
  expect(shown).not.toContain('aria-pressed');
  expect(shown).not.toContain('ti-stroke-ring');
  expect(text(shown.replaceAll('\u00a0', ' '))).toBe('Largest holder sells first Not checked 5% of supply sells first');
});

test('события: нажатие добавляет и убирает, час виден только у отмеченного, Done возвращает', () => {
  const onChange = vi.fn();
  const onDone = vi.fn();
  const items = [{ id: 'linked', label: 'Linked wallets sell', at: 'in 2 h' }, { id: 'sui', label: 'SUI falls', at: 'in 5 h' }];
  const list = EventList({ items, value: ['linked'], onChange, onDone });
  press(list, 0);
  press(list, 1);
  press(list, 2);
  expect(onDone).toHaveBeenCalledOnce();
  expect(onChange.mock.calls).toEqual([[[]], [['linked', 'sui']]]);
  expect(buttons(list).slice(1).map((button) => button['aria-checked'])).toEqual([true, false]);
  expect(text(html(list))).toBe('Before you sell Done Linked wallets sell in 2 h SUI falls');
});

const FACTS = [
  { id: 'pool', name: 'Pool', says: '$90K', truth: '$3K moves it 20%', detail: <p>Fee 0.25%</p> },
  { id: 'mint', name: 'Contract', says: 'Verified', state: 'holds' as const, truth: 'nothing dangerous' },
  { id: 'holders', name: 'Holders', says: '120 wallets', detail: <p>Source is down</p> },
];

test('факт раскрывается и закрывается', () => {
  const onOpen = vi.fn();
  const closed = FactList({ rows: FACTS, onOpen });
  expect(buttons(closed).map((button) => button['aria-expanded'])).toEqual([false, false]);
  expect(html(closed)).not.toContain('Fee 0.25%');
  press(closed, 0);
  const open = FactList({ rows: FACTS, open: 'pool', onOpen });
  expect(buttons(open).map((button) => button['aria-expanded'])).toEqual([true, false]);
  expect(html(open)).toContain('Fee 0.25%');
  expect(html(open)).not.toContain('Source is down');
  press(open, 0);
  expect(onOpen.mock.calls).toEqual([['pool'], [null]]);
});

test('факт без truth — «Not checked» без жеста, пока ждём — пусто; галочка только у holds', () => {
  const [pool, contract, holders] = rows(html(<FactList rows={FACTS} onOpen={() => {}} />), '<div class="ti-fact"');
  expect(text(holders!)).toBe('Holders 120 wallets Not checked');
  expect(holders).not.toContain('ti-stroke');
  expect(pool).not.toContain('ti-tick');
  expect(contract).toContain('ti-tick');
  const waiting = html(<FactList rows={[FACTS[2]!]} onOpen={() => {}} waiting />);
  expect(text(waiting)).toBe('Facts Holders 120 wallets');
});

test('факты: место под ответ и «we checked» занято до ответа — страница не прыгает', () => {
  const asked = FACTS.map(({ id, name, says }) => ({ id, name, says }));
  const waiting = html(<FactList rows={asked} onOpen={() => {}} waiting />);
  const failed = html(<FactList rows={asked} onOpen={() => {}} />);
  // Неразрывный пробел держит строку: у пустой ячейки высоты нет.
  expect(waiting.match(/<span class="ti-fact-none print-row">\u00a0<\/span>/g)).toHaveLength(asked.length);
  expect(failed.match(/<span class="ti-fact-none print-row">Not checked<\/span>/g)).toHaveLength(asked.length);
  for (const shown of [waiting, failed]) expect(shown).toContain('Facts<span class="ti-pen pen-note" data-ink="word">\u00a0</span></h2>');
  // Источники отвечают порознь: ждёт одна строка — пустая только она.
  const one = html(<FactList rows={[{ ...asked[0]!, waiting: true }, ...asked.slice(1)]} onOpen={() => {}} />);
  expect(one).toContain('aria-busy="true"');
  expect(one.match(/>Not checked</g) ?? []).toHaveLength(asked.length - 1);
  expect(html(<FactList rows={FACTS} onOpen={() => {}} />)).toContain('Facts<span class="ti-pen pen-note" data-ink="word">we checked</span></h2>');
  // На телефоне ячейки стоят столбиком: строка без ответа той же высоты, что ответ пером.
  const css = ['tokens', 'system', 'screens'].map((name) => readFileSync(`components/ink/${name}.css`, 'utf8')).join('\n');
  const number = (rule: RegExp) => Number(rule.exec(css)![1]);
  expect(number(/^\.ti-fact-none \{ line-height: (\d+)px/m)).toBe(
    number(/^ {2}\.ti-fact \.pen-total \{ font-size: (\d+)px/m) * number(/^\.pen-total \{.* line-height: ([\d.]+);/m),
  );
});

test('чьи слова: подпись стоит вне черты; она и заголовок «Facts» видны при любой ширине', () => {
  const [row] = rows(html(<FactList rows={[{ ...FACTS[0]!, who: 'Trackers show' }]} onOpen={() => {}} />), '<div class="ti-fact"');
  expect(row).toMatch(/<span class="ti-fact-who print-base">Trackers show <\/span><span class="ti-struck">/);
  const css = readFileSync('components/ink/system.css', 'utf8');
  expect(css).toMatch(/^\.ti-fact-who \{ display: block;/m);
  expect(css).not.toMatch(/\.ti-fact(s-head|-who) \{[^}]*display: none/);
  // Заголовок общий для всех строк: чужими словами он наши числа не называет.
  expect(html(<FactList rows={FACTS} onOpen={() => {}} />)).not.toMatch(/tracker/i);
});

test('журнал: таблица с заголовками, старая сумма зачёркнута, нынешняя в кольце, будущая без суммы', () => {
  const shown = html(
    <Log
      rows={[
        { id: 'a', when: 'Dec 1', what: 'You bought', pen: 480, state: 'old' },
        { id: 'b', when: 'Now', what: 'Linked wallets sold', href: '/t/x', note: '3 wallets', pen: 310, state: 'now', action: <button type="button">Check again</button> },
        { id: 'c', what: 'They sell the rest', state: 'next' },
        { id: 'd', what: 'Bought', print: 'Good price', pen: '−$12', mark: 'through' },
        { id: 'e', what: 'Sold', print: 'On time', ok: true },
      ]}
    />,
  );
  const [head, old, now, next, wrong, right] = rows(shown);
  expect(head!.match(/<th scope="col"/g)).toHaveLength(3);
  expect(text(old!)).toBe('Dec 1 You bought $480');
  expect(old).toContain('ti-mark');
  expect(now).toMatch(/pen-now.*\$310.*ti-stroke-ring/);
  expect(now).toContain('<a href="/t/x">Linked wallets sold</a>');
  expect(now).toContain('Check again');
  expect(text(next!)).toBe('They sell the rest');
  // Перо не знает минуса «−».
  expect(text(wrong!)).toBe('Bought Good price -$12');
  expect(right).toContain('ti-tick');
  // Галочка скрыта от чтения с экрана — рядом есть слова. У остальных строк их нет.
  expect(text(right!)).toBe('Sold On time Clean trade');
  expect(shown.match(/Clean trade/g)).toHaveLength(1);
});

test('журнал: сумма говорит, что она такое, только в узком списке, где шапки нет', () => {
  const [, sum, none] = rows(html(<Log rows={[{ id: 'a', what: 'LOFI', pen: 420, unit: 'lost' }, { id: 'b', what: 'NEW', pen: 7 }]} head={['When', 'Trade', 'Lost']} />));
  expect(text(sum!)).toBe('LOFI $420 lost');
  expect(text(none!)).toBe('NEW $7');
  const [wide, narrow] = readFileSync('components/ink/system.css', 'utf8').split(/(?=@container \(max-width: 820px\) \{\s*\.ti-log thead \{ display: none; \})/);
  expect(wide).toContain('.ti-log td small { display: none; }');
  expect(narrow).toMatch(/^[^@]*@container[^@]*\.ti-log td small \{ display: block;/);
});

test('журнал: подпись стоит и под парой «было — стало», и под «Not checked», и пером её не пишут', () => {
  const unit = 'comes back';
  const [, pair, none, now] = rows(html(<Log rows={[
    { id: 'a', what: 'LOFI', print: '$400', pen: 103, unit }, { id: 'b', what: 'NEW', print: 'Not checked', unit }, { id: 'c', what: 'OLD', pen: 7, state: 'now', unit },
  ]} />));
  expect(text(pair!)).toBe('LOFI $400 $103 comes back');
  expect(text(none!)).toBe('NEW Not checked comes back');
  expect(text(now!)).toBe('OLD $7 comes back');
  // Подпись — вне штрихов: сразу за последним из них.
  for (const row of [pair!, now!]) expect(row).toMatch(/<\/span><small>comes back<\/small><\/td>/);
  expect(now).toMatch(/<td class="ti-pen pen-now"><span class="ti-log-sum" data-ink="word">/);
});

test('монеты: непроверенная — «Not checked», а не $0, и в итог не входит', () => {
  const shown = html(
    <HoldingsTable
      total
      rows={[
        { id: '0x1::a::A', token: 'AAA', paperUsd: 600, handUsd: 594, href: '/t/a' },
        { id: '0x2::a::A', token: 'AAA', paperUsd: 400, handUsd: 100, why: 'This wallet is the market' },
        { id: '0x3::b::B', token: 'BBB' },
        { id: '0x4::c::C', token: 'CCC', paperUsd: 70 },
      ]}
    />,
  );
  const [, good, bad, unknown, noExit, total] = rows(shown);
  expect(text(good!)).toBe('AAA $600 $594');
  expect(good).toContain('ti-tick');
  expect(good).not.toContain('ti-struck');
  expect(text(bad!)).toBe('AAA $400 $100 This wallet is the market');
  expect(bad).toContain('ti-struck');
  expect(bad).not.toContain('ti-tick');
  expect(text(unknown!)).toBe('BBB Not checked Not checked');
  expect(text(noExit!)).toBe('CCC $70 Not checked');
  expect(noExit).not.toContain('ti-struck');
  expect(text(total!)).toBe('Total checked $1,000 $694');
  expect(shown).not.toMatch(/\$0(?!\d)/);
});

test('ни одной проверенной монеты — итога нет', () => {
  expect(html(<HoldingsTable total rows={[{ id: '0x3::b::B', token: 'BBB' }]} />)).not.toContain('<tfoot');
});

test('у каждой ошибки свой рисунок, название и сумма', () => {
  const kinds = Object.keys(DIAGNOSES) as Diagnosis['kind'][];
  const drawings = kinds.map((kind) => {
    const shown = html(<Mistake kind={kind} detail="Two trades." costUsd={41} />);
    expect(text(shown)).toBe(`${DIAGNOSES[kind]} Two trades. $41 lost`);
    return /<path[^>]* d="([^"]+)"/.exec(shown)![1];
  });
  expect(kinds).toHaveLength(4);
  expect(new Set(drawings).size).toBe(4);
});

test('ошибка: убыток не посчитан — словами, меньше доллара — не ноль', () => {
  expect(text(html(<Mistake kind="tilt" detail="Bought again." costUsd={null} />))).toBe('Tilt Bought again. Cost not checked');
  expect(text(html(<Mistake kind="fomo" detail="Bought high." costUsd={0.4} />))).toBe('FOMO Bought high. under $1 lost');
  expect(text(html(<Mistake kind="fomo" detail="Bought high." costUsd={0} />))).toBe('FOMO Bought high. cost nothing');
});

test('кошельки точками: проданные зачёркнуты и названы, пустой список и нулевые доли не ломают рисунок', () => {
  const shown = html(<Dots sizes={[4, 1, 0]} sold={2} />);
  expect(shown).toContain('aria-label="2 of 3 sold"');
  expect(shown.match(/<circle/g)).toHaveLength(3);
  expect(shown.match(/<path/g)).toHaveLength(2);
  expect(html(<Dots sizes={[0, 0]} sold={0} />)).not.toContain('NaN');
  expect(html(<Dots sizes={[]} sold={0} />)).toBe('');
});
