import { readFileSync } from 'node:fs';
import { isValidElement, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Dots, EventList, FactList, HoldingsTable, Log, ScenarioList } from '../../components/ink/lists.tsx';
import { Mistake } from '../../components/ink/mistake.tsx';
import { DIAGNOSES } from '../../components/wallet/diagnoses.ts';
import type { Diagnosis } from '../../src/contracts';
import { text } from './text.ts';

// React reports keys and invalid markup to console.error: these parts must not cause any.
beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => {
  expect(console.error).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

/** Buttons of a part in order. No DOM: the parts have no hooks, so their markup is just a tree. */
function buttons(node: ReactNode): ComponentProps<'button'>[] {
  if (Array.isArray(node)) return node.flatMap(buttons);
  if (!isValidElement<{ children?: ReactNode }>(node)) return [];
  return [...(node.type === 'button' ? [node.props as ComponentProps<'button'>] : []), ...buttons(node.props.children)];
}
const press = (part: ReactElement, index: number) => buttons(part)[index]!.onClick!({} as never);
/** Markup by rows: each one starts with its own tag. */
const rows = (markup: string, start = '<tr') => markup.split(start).slice(1).map((row) => start + row);

const WAYS = [
  { id: 'you', label: 'You sell first', back: 940 },
  { id: 'all', label: 'All big sellers sell first', back: 0.4 },
  { id: 'holder', label: 'Largest holder sells first', back: null },
  { id: 5, label: '5% of supply sells first' },
];

test('outcomes: selecting gives the id, the selected one is marked with aria-pressed and a ring', () => {
  const onChange = vi.fn();
  const list = ScenarioList({ items: WAYS, value: 'you', onChange });
  expect(buttons(list).map((button) => button['aria-pressed'])).toEqual([true, false]);
  press(list, 1);
  expect(onChange.mock.calls).toEqual([['all']]);
  const shown = html(list);
  expect(shown.match(/ti-mark-ring/g)).toHaveLength(1);
  expect(text(shown)).toContain('You sell first $940');
  // Less than a dollar is not zero.
  expect(text(shown)).toContain('All big sellers sell first $0.40');
});

test("an outcome without an amount cannot be pressed: empty while waiting, 'Not checked' when it could not be computed", () => {
  const list = ScenarioList({ items: WAYS.slice(2), value: 'holder', onChange: vi.fn() });
  expect(buttons(list)).toEqual([]);
  const shown = html(list);
  expect(shown).not.toContain('aria-pressed');
  expect(shown).not.toContain('ti-mark-ring');
  expect(text(shown.replaceAll('\u00a0', ' '))).toBe('Largest holder sells first Not checked 5% of supply sells first');
});

test('events: pressing adds and removes, the hour is visible only on a marked one, Done goes back', () => {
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

test('a fact expands and collapses', () => {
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

test("a fact without truth is 'Not checked' without a gesture and empty while waiting; only holds has a tick", () => {
  const [pool, contract, holders] = rows(html(<FactList rows={FACTS} onOpen={() => {}} />), '<div class="ti-fact"');
  expect(text(holders!)).toBe('Holders 120 wallets Not checked');
  expect(holders).not.toContain('ti-mark');
  expect(pool).not.toContain('ti-tick');
  expect(contract).toContain('ti-tick');
  const waiting = html(<FactList rows={[FACTS[2]!]} onOpen={() => {}} waiting />);
  expect(text(waiting)).toBe('Facts Holders 120 wallets');
});

test("facts: the space for the answer and 'we checked' is reserved before the answer, so the page does not jump", () => {
  const asked = FACTS.map(({ id, name, says }) => ({ id, name, says }));
  const waiting = html(<FactList rows={asked} onOpen={() => {}} waiting />);
  const failed = html(<FactList rows={asked} onOpen={() => {}} />);
  // A non-breaking space holds the line: an empty cell has no height.
  expect(waiting.match(/<span class="ti-fact-none print-row">\u00a0<\/span>/g)).toHaveLength(asked.length);
  expect(failed.match(/<span class="ti-fact-none print-row">Not checked<\/span>/g)).toHaveLength(asked.length);
  for (const shown of [waiting, failed]) expect(shown).toContain('Facts<span class="ti-pen pen-note" data-ink="word">\u00a0</span></h2>');
  // The sources answer separately: when one row waits, only that row is empty.
  const one = html(<FactList rows={[{ ...asked[0]!, waiting: true }, ...asked.slice(1)]} onOpen={() => {}} />);
  expect(one).toContain('aria-busy="true"');
  expect(one.match(/>Not checked</g) ?? []).toHaveLength(asked.length - 1);
  expect(html(<FactList rows={FACTS} onOpen={() => {}} />)).toContain('Facts<span class="ti-pen pen-note" data-ink="word">we checked</span></h2>');
  // On a phone the cells are stacked: a row without an answer is as high as an answer in pen.
  const css = ['tokens', 'system', 'screens'].map((name) => readFileSync(`components/ink/${name}.css`, 'utf8')).join('\n');
  const number = (rule: RegExp) => Number(rule.exec(css)![1]);
  expect(number(/^\.ti-fact-none \{ line-height: (\d+)px/m)).toBe(
    number(/^ {2}\.ti-fact \.pen-total \{ font-size: (\d+)px/m) * number(/^\.pen-total \{.* line-height: ([\d.]+);/m),
  );
});

test("whose words: the caption is outside the line; it and the 'Facts' heading are visible at any width", () => {
  const [row] = rows(html(<FactList rows={[{ ...FACTS[0]!, who: 'Trackers show' }]} onOpen={() => {}} />), '<div class="ti-fact"');
  expect(row).toMatch(/<span class="ti-fact-who print-base">Trackers show <\/span><span class="ti-struck">/);
  const css = readFileSync('components/ink/system.css', 'utf8');
  expect(css).toMatch(/^\.ti-fact-who \{ display: block;/m);
  expect(css).not.toMatch(/\.ti-fact(s-head|-who) \{[^}]*display: none/);
  // All rows share the heading, so it does not call our numbers someone else's words.
  expect(html(<FactList rows={FACTS} onOpen={() => {}} />)).not.toMatch(/tracker/i);
});

test('log: a table with headings, the old amount is crossed out, the current one is ringed, a future one has no amount', () => {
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
  expect(now).toMatch(/pen-now.*\$310.*ti-mark-ring/);
  expect(now).toContain('<a href="/t/x">Linked wallets sold</a>');
  expect(now).toContain('Check again');
  expect(text(next!)).toBe('They sell the rest');
  // The pen has no minus sign "−".
  expect(text(wrong!)).toBe('Bought Good price -$12');
  expect(right).toContain('ti-tick');
  // The tick is hidden from screen readers because the words are next to it. The other rows have no such words.
  expect(text(right!)).toBe('Sold On time Clean trade');
  expect(shown.match(/Clean trade/g)).toHaveLength(1);
});

test('log: the amount says what it is only in the narrow list, which has no header', () => {
  const [, sum, none] = rows(html(<Log rows={[{ id: 'a', what: 'LOFI', pen: 420, unit: 'lost' }, { id: 'b', what: 'NEW', pen: 7 }]} head={['When', 'Trade', 'Lost']} />));
  expect(text(sum!)).toBe('LOFI $420 lost');
  expect(text(none!)).toBe('NEW $7');
  const [wide, narrow] = readFileSync('components/ink/system.css', 'utf8').split(/(?=@container \(max-width: 820px\) \{\s*\.ti-log thead \{ display: none; \})/);
  expect(wide).toContain('.ti-log td small { display: none; }');
  expect(narrow).toMatch(/^[^@]*@container[^@]*\.ti-log td small \{ display: block;/);
});

test("log: the caption is also under a 'before and after' pair and under 'Not checked', and it is not in pen", () => {
  const unit = 'comes back';
  const [, pair, none, now] = rows(html(<Log rows={[
    { id: 'a', what: 'LOFI', print: '$400', pen: 103, unit }, { id: 'b', what: 'NEW', print: 'Not checked', unit }, { id: 'c', what: 'OLD', pen: 7, state: 'now', unit },
  ]} />));
  expect(text(pair!)).toBe('LOFI $400 $103 comes back');
  expect(text(none!)).toBe('NEW Not checked comes back');
  expect(text(now!)).toBe('OLD $7 comes back');
  // The caption is outside the strokes: right after the last of them.
  for (const row of [pair!, now!]) expect(row).toMatch(/<\/span><small>comes back<\/small><\/td>/);
  expect(now).toMatch(/<td class="ti-pen pen-now"><span class="ti-log-sum" data-ink="word">/);
});

test("coins: an unchecked one is 'Not checked', not $0, and is not part of the total", () => {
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

test('rows without a name are the empty lines of the form: a screen reader does not get them', () => {
  const body = (...rows: ComponentProps<typeof HoldingsTable>['rows']) => /<tbody[^>]*>/.exec(html(<HoldingsTable rows={rows} />))![0];
  const blank = { id: '1', token: '\u00a0', waiting: true };
  expect(body(blank, { ...blank, id: '2' })).toBe('<tbody aria-hidden="true">');
  expect(body({ id: '0x1::a::A', token: 'AAA', paperUsd: 600, waiting: true })).toBe('<tbody>');
});

test('no checked coin at all: no total', () => {
  expect(html(<HoldingsTable total rows={[{ id: '0x3::b::B', token: 'BBB' }]} />)).not.toContain('<tfoot');
});

test('every mistake has its own drawing, name and amount', () => {
  const kinds = Object.keys(DIAGNOSES) as Diagnosis['kind'][];
  const drawings = kinds.map((kind) => {
    const shown = html(<Mistake kind={kind} detail="Two trades." costUsd={41} />);
    expect(text(shown)).toBe(`${DIAGNOSES[kind]} Two trades. $41 lost`);
    return /<path[^>]* d="([^"]+)"/.exec(shown)![1];
  });
  expect(kinds).toHaveLength(4);
  expect(new Set(drawings).size).toBe(4);
});

test('mistake: a loss that was not computed is in words, less than a dollar is not zero', () => {
  expect(text(html(<Mistake kind="tilt" detail="Bought again." costUsd={null} />))).toBe('Tilt Bought again. Cost not checked');
  expect(text(html(<Mistake kind="fomo" detail="Bought high." costUsd={0.4} />))).toBe('FOMO Bought high. $0.40 lost');
  expect(text(html(<Mistake kind="fomo" detail="Bought high." costUsd={0} />))).toBe('FOMO Bought high. cost nothing');
});

test('wallets as dots: sold ones are crossed out and named, an empty list and zero shares do not break the drawing', () => {
  const shown = html(<Dots sizes={[4, 1, 0]} sold={2} />);
  expect(shown).toContain('aria-label="2 of 3 sold"');
  expect(shown.match(/<circle/g)).toHaveLength(3);
  expect(shown.match(/<path/g)).toHaveLength(2);
  expect(html(<Dots sizes={[0, 0]} sold={0} />)).not.toContain('NaN');
  expect(html(<Dots sizes={[]} sold={0} />)).toBe('');
});
