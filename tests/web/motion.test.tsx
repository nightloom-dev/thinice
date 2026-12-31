import { readFileSync } from 'node:fs';
import { Profiler, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { navigates } from '../../components/early/here';
import { WhatIfChart } from '../../components/ink/chart.tsx';
import { Tabs } from '../../components/ink/forms.tsx';
import { FactList, type FactRow, ScenarioList } from '../../components/ink/lists.tsx';
import { STOPS } from '../../components/ink/ruler.tsx';
import { TimeRuler } from '../../components/ink/time.tsx';
import { MapView } from '../../components/map';
import { type Checked, PostView } from '../../components/post/view';
import { FixTrade } from '../../components/swap';
import { DEFAULT_LIMITS } from '../../components/swap/view';
import { TokenScreen } from '../../components/token-screen';
import { outcomeName, type ScreenState } from '../../components/token-screen/model';
import { WalletScreen } from '../../components/wallet';
import { Habits } from '../../components/wallet/habits';
import { Hand } from '../../components/wallet/hand';
import { curve, LOFI, token } from '../../e2e/mocks';
import { SCREEN_STALE_MS, SUI_DROP_PCT } from '../../lib/thresholds';
import type { Cluster, ClusterReport, Diagnosis, WalletReport } from '../../src/contracts';
import { browser, type El } from './dom.ts';
import { baseline, fontWidth } from './font.ts';

// Next link prefetching sets its own timers; only the pen timers are counted here.
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
const address = vi.hoisted(() => ({ search: '' }));
vi.mock('next/navigation', () => ({ usePathname: () => '/', useSearchParams: () => new URLSearchParams(address.search) }));
// The order is real and complete; only the wallet and the network in it are replaced.
const chain = vi.hoisted(() => ({ signTransaction: vi.fn(), executeTransaction: vi.fn() }));
vi.mock('@mysten/dapp-kit-react', () => ({
  createDAppKit: () => ({ signTransaction: chain.signTransaction }), useCurrentAccount: () => ({ address: '0xa1' }),
  useWallets: () => [], useWalletConnection: () => ({}),
}));
vi.mock('@mysten/sui/grpc', () => ({ SuiGrpcClient: class { core = { executeTransaction: chain.executeTransaction }; } }));
// The real one, taken before the fake timers: the React scheduler uses it too.
const immediate = setImmediate;
const tab = browser();

// The screen lives until the end of the test: fonts finish loading and re-render it when the window is already gone.
const opened: (() => void)[] = [];
afterEach(() => opened.splice(0).forEach((unmount) => unmount()));
function mount(first: ReactNode) {
  const box = tab.doc.createElement('div');
  const root = createRoot(box as unknown as Element);
  const show = (ui: ReactNode) => flushSync(() => root.render(ui));
  show(first);
  opened.push(() => flushSync(() => root.unmount()));
  return {
    box, show,
    writing: () => box.querySelector('[data-writing]')?.attrs['data-writing'],
  };
}
/** A press goes through React events: React keeps the handlers on the root. */
const press = (box: El, words: string) => {
  const target = box.querySelectorAll('[type]').find((el) => el.nodeName === 'BUTTON' && el.textContent.includes(words))!;
  flushSync(() => box.dispatchEvent(Object.defineProperty(new Event('click', { bubbles: true }), 'target', { value: target })));
};
const wait = (ms: number) => flushSync(() => vi.advanceTimersByTime(ms));
const ms = (el: El, name: '--ink-at' | '--ink-for') => parseInt(el.vars[name]!, 10);
const ends = (marks: El[]) => Math.max(...marks.map((el) => ms(el, '--ink-at') + ms(el, '--ink-for')));
// Writing has one observer for the whole lifetime of the module, so there is one `seen` per file too.
const screen = { seen: undefined as unknown as (target: El) => void };
/** The row got on the screen. */
const observe = () => {
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: (entries: unknown[]) => void) { screen.seen = (target) => callback([{ target, isIntersecting: true }]); }
    observe() {}
    unobserve() {}
  });
  return screen;
};

describe('token screen', () => {
  type Path = 'token' | 'curve' | 'clusters' | 'stress';
  const seller: Cluster = { id: 'linked-1', kind: 'linked', wallets: ['0xd1', '0xd2'], links: [], tokens: '4000000000000000', supplyPct: 0.4, netChange24h: '0', valueUsd: null };
  const report: ClusterReport = {
    check: { id: 'clusters', status: 'ok', title: '', detail: '', source: '' }, clusters: [seller], largestHolder: null, analysedWallets: 100, stamp: curve.stamp,
  };
  const bodies: Partial<Record<Path, unknown>> = { token: token(), curve, clusters: report };
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((done) => immediate(done)); };

  /**
   * The real screen. Responses in `late` arrive when the test says so; the quote always does. Every test has its
   * own coin.
   */
  const open = async (name: string, { amountUsd = 1_000, own = '', late = [] as Path[] } = {}) => {
    address.search = `?amount=${amountUsd}${own && `&own=${own}`}`;
    Object.assign(window, { location: { href: `https://thinice.test/t/x${address.search}` }, history: { replaceState: () => {} } });
    const answers: Partial<Record<Path, (body: unknown) => void>> = {};
    vi.stubGlobal('fetch', (to: string) => new Promise((done) => {
      const path = to.match(/^\/api\/(\w+)/)![1] as Path;
      answers[path] = (body) => done(Response.json(body));
      if (path in bodies && !late.includes(path)) answers[path](bodies[path]);
    }));
    const page = mount(<TokenScreen coinType={`0x1::${name}::${name}`} initialAmountUsd={amountUsd} />);
    await settle();
    const { box } = page;
    const [main, outs, chart] = ['.main', '.outs', '.beside'].map((part) => () => box.querySelector(part)!);
    /** What the pen writes there. What stays from before is not written, and the erased phrase leaves an empty word. */
    const inks = (part: () => El) => part().querySelectorAll('[data-ink]').filter((el) => !('data-ink-kept' in el.attrs) && (el.attrs['data-ink'] !== 'word' || el.textContent));
    /** Wrappers where the pen is writing now: the phrase, the outcomes, the chart. */
    const writing = () => [main!, outs!, chart!].map((part) => (part().attrs['data-writing'] ?? part().querySelector('[data-writing]')?.attrs['data-writing']) === 'on');
    return {
      box, writing, main: main!, outs: outs!, chart: chart!, inks,
      gives: async (path: Path, body: unknown = bodies[path]) => { answers[path]!(body); await settle(); },
      sum: () => main!().textContent.match(/\$[\d,]+ back/)?.[0],
      /** The main line of the chart. */
      line: () => inks(chart!).find((el) => el.attrs['data-ink'] === 'line')!,
      now: () => box.querySelectorAll('[data-ink-now]'),
      drag: (to: number) => {
        const range = box.querySelector('.ti-range') as unknown as Record<string, { onChange: (event: unknown) => void }>;
        const { onChange } = range[Object.keys(range).find((key) => key.startsWith('__reactProps'))!]!;
        flushSync(() => onChange({ target: { value: String(to) } }));
      },
      key: (words: string, key: string) => {
        const tag = box.querySelectorAll('.ti-tag').find((el) => el.attrs['aria-label']!.startsWith(words))!;
        flushSync(() => box.dispatchEvent(Object.defineProperty(Object.assign(new Event('keydown'), { key }), 'target', { value: tag })));
      },
      pick: (words: string) => press(box, words),
    };
  };
  const all = [true, true, true], none = [false, false, false];
  /** A screen where the check is already written. */
  const ready = async (name: string, options?: Parameters<typeof open>[1]) => {
    const screen = await open(name, options);
    wait(1_900);
    expect(screen.writing()).toEqual(none);
    return screen;
  };

  test("the check opened: the amount is crossed out, then '$… back', then the line, all in 1.8 s", async () => {
    const screen = await open('opens');
    expect(screen.writing()).toEqual(all);
    const [struck, back] = screen.inks(screen.main);
    expect([struck!.attrs['data-ink'], back!.textContent]).toEqual(['strike', expect.stringMatching(/^\$\d+ back$/)]);
    expect(ms(struck!, '--ink-at')).toBe(0);
    expect(ms(back!, '--ink-at')).toBeGreaterThanOrEqual(ends([struck!]));
    expect(ms(screen.line(), '--ink-at')).toBeGreaterThanOrEqual(ends([back!]));
    expect(ends([screen.main, screen.outs, screen.chart].flatMap(screen.inks))).toBeLessThanOrEqual(1_800);
    wait(1_799);
    expect(screen.writing()).toEqual([false, false, true]);
    wait(101);
    expect([screen.writing(), vi.getTimerCount()]).toEqual([none, 1]);   // only the "prices are stale" clock is left
  });

  test('callouts and the pool hatching appear when the line reaches them, not after it', async () => {
    tab.doc.width = 1_344;
    const screen = await open('notes', { own: 'linked-1.3_sell.9' });
    const line = screen.line();
    const [from, till] = [ms(line, '--ink-at'), ends([line])];
    const at = (words: string) => ms(screen.chart().querySelectorAll('.ti-chart-note').find((el) => el.textContent.includes(words))!, '--ink-at');
    expect(at('you buy')).toBeGreaterThanOrEqual(from);
    expect(at('of supply')).toBeGreaterThan(at('you buy'));
    expect(at('of supply')).toBeLessThan(till);
    expect(at('you sell')).toBeGreaterThan(at('of supply'));
    expect(Math.abs(at('you sell') - till)).toBeLessThanOrEqual(1);
    // The sale eats the pool depth, so the hatching comes with its caption. It is drawn before all other strokes.
    const [pool] = screen.inks(screen.chart);
    expect([pool!.attrs.class, ms(pool!, '--ink-at')]).toEqual(['ti-stroke ti-stroke-hatch', at('of supply')]);
  });

  test('a new outcome in 0.4 s: the ring, the line and the amount; other amounts and the candles are not written', async () => {
    const screen = await ready('outcome');
    const [sum, line] = [screen.sum(), screen.line().attrs.d];
    screen.pick('You sell first');
    expect(screen.writing()).toEqual(all);
    expect(screen.sum()).not.toBe(sum);
    expect(screen.line().attrs.d).not.toBe(line);
    expect(screen.inks(screen.outs).map((el) => el.attrs['data-ink'])).toEqual(['ring']);
    expect(ends([screen.main, screen.outs, screen.chart].flatMap(screen.inks))).toBeLessThanOrEqual(400);
    expect(screen.chart().querySelectorAll('.ti-candle').some((el) => 'data-ink' in el.attrs)).toBe(false);
    wait(400);
    expect(screen.writing()).toEqual(none);
    // The same outcome again is not a new answer.
    screen.pick('You sell first');
    expect(screen.writing()).toEqual(none);
  });

  test('exact quote: the same amount writes nothing, another one writes only the phrase; the clock is not an answer', async () => {
    /** The exact quote is requested once the ruler is released. */
    const quoted = async (name: string) => {
      const screen = await ready(name);
      screen.drag(20);
      wait(300);
      await settle();
      expect(screen.writing()).toEqual(none);
      return { screen, sum: screen.sum()!, usd: Number(screen.sum()!.replace(/\D/g, '')) };
    };
    const same = await quoted('same');
    await same.screen.gives('stress', { returnedUsd: same.usd + 10, queueUsd: same.usd, stamp: curve.stamp });
    expect([same.screen.sum(), same.screen.writing()]).toEqual([same.sum, none]);
    wait(120_000);
    expect(same.screen.writing()).toEqual(none);

    const other = await quoted('other');
    await other.screen.gives('stress', { returnedUsd: other.usd, queueUsd: other.usd - 9, stamp: curve.stamp });
    expect([other.screen.sum(), other.screen.writing()]).toEqual([`$${other.usd - 9} back`, [true, false, false]]);
  });

  test('returning to an open check: in place at once; another amount or coin is a new answer', async () => {
    await ready('back');
    expect((await open('back')).writing()).toEqual(none);
    expect((await open('back', { amountUsd: 5_000 })).writing()).toEqual([true, false, true]);
    expect((await open('back2')).writing()).toEqual(all);
  });

  test('ruler: the pen stands still during dragging; a new stroke kind is drawn alone for 0.2 s; a release does not rewrite it', async () => {
    const screen = await ready('ruler', { amountUsd: 100 });
    const [sum, ice] = [screen.sum(), screen.main().querySelector('[data-ink-live]')!.attrs['data-ink-live']];
    screen.drag(3);
    expect(screen.sum()).not.toBe(sum);
    expect([screen.writing(), screen.now()]).toEqual([none, []]);
    screen.drag(60);
    const [stroke] = screen.now();
    expect(stroke!.attrs['data-ink-live']).not.toBe(ice);
    expect([screen.writing(), screen.now().length, stroke!.vars['--ink-at'], stroke!.vars['--ink-for']]).toEqual([none, 1, '0ms', '200ms']);
    wait(300);
    expect([screen.writing(), screen.now()]).toEqual([none, []]);
    wait(1_000);
    expect(screen.writing()).toEqual(none);
    // Released: the screen responds to a new outcome again.
    screen.pick('You sell first');
    expect(screen.writing()).toEqual(all);
  });

  test('the black tag is moved: the amount and the line are in place at once', async () => {
    const screen = await ready('tags', { own: 'linked-1.6_sell.7' });
    const [sum, line] = [screen.sum(), screen.line().attrs.d];
    screen.key('When you sell', 'ArrowLeft');
    screen.key('When you sell', 'ArrowLeft');            // now the group sells after you
    expect(screen.sum()).not.toBe(sum);
    expect(screen.line().attrs.d).not.toBe(line);
    expect(screen.writing()).toEqual(none);
    wait(1_000);
    expect(screen.writing()).toEqual(none);
  });

  test('one phrase for the whole check: it is written once, an answer writes its number and moves the line to the next empty box', async () => {
    const screen = await open('loading', { late: ['token', 'clusters', 'curve'] });
    const says = () => screen.box.querySelector('.ti-busy')?.textContent;
    const boxes = () => screen.box.querySelector('.ti-boxes')!.childNodes.map(({ childNodes: [, value] }) => value!);
    /** The number in the box, or where the line of the pen is. */
    const form = () => boxes().map((box) => box.textContent || (box.querySelectorAll('.ti-progress').some((el) => !('data-got' in el.attrs)) ? 'line' : ''));
    /** The words that the pen is writing now. */
    const written = () => screen.box.querySelectorAll('[data-writing]').flatMap((el) => screen.inks(() => el)).map((el) => el.textContent);
    expect([says(), form(), written()]).toEqual(['reading the pool', ['line', '', ''], ['reading the pool']]);
    wait(30_000);
    expect([says(), form(), written()]).toEqual(['reading the pool', ['line', '', ''], []]);
    await screen.gives('token');
    expect([says(), form(), written()]).toEqual(['reading the pool', ['$120K', 'line', ''], ['$120K']]);
    wait(30_000);
    await screen.gives('curve');
    // Something can be said now, the wallets are still on their way.
    expect([says(), form()]).toEqual(['', ['$120K', expect.stringMatching(/^\$\d+$/), 'line']]);
    expect(screen.sum()).toMatch(/^\$\d+ back$/);
    wait(30_000);
    await screen.gives('clusters');
    expect([screen.box.querySelector('.ti-boxes'), screen.box.querySelectorAll('.ti-progress').filter((el) => !('data-got' in el.attrs))]).toEqual([null, []]);
  });

  test('the line of the wait never stands still, and the script goes on with it as the styles have begun', () => {
    const code = readFileSync('components/ink/wait.tsx', 'utf8'), css = readFileSync('components/ink/motion.css', 'utf8');
    const way = JSON.parse(code.match(/^const way = (\[\[.*\]\]) as const;$/m)![1]!) as [number, number][], last = way.at(-1)!;
    const frames = [...css.match(/^@keyframes ti-wait \{\n(.*?)\n\}/ms)![1]!.matchAll(/^ {2}(from|to|[\d.]+%) \{ clip-path: inset\(-1em calc\(100% - var\(--from\)(?: - (\.\d+) \* var\(--way\))?\) -1em -1em\); \}$/gm)]
      .map(([, at, share]) => [at === 'from' ? 0 : at === 'to' ? 100 : parseFloat(at!), Number(share ?? 0)]);
    expect(frames).toEqual([[0, 0], ...way.map(([times, share]) => [(times / last[0]) * 100, share])]);
    expect(css).toContain(`animation: ti-wait calc(var(--usual) * ${last[0]}) var(--creep)`);
    expect(css.match(/--creep: (.*?);/)![1]).toBe(code.match(/^const creep = '(.*)';$/m)![1]);
    // Slower and slower, for longer than anybody waits, and the end stays free for the answer.
    const speeds = way.map(([times, share], i) => (share - (way[i - 1]?.[1] ?? 0)) / (times - (way[i - 1]?.[0] ?? 0)));
    expect(speeds.every((speed, i) => speed > 0 && speed < (speeds[i - 1] ?? Infinity))).toBe(true);
    expect([last[0] >= 16, last[1] < 1]).toEqual([true, true]);
  });

  test('the line belongs to what is awaited now: the pen goes on with it where it is, and there is never more than one', async () => {
    const screen = await open('line', { late: ['token', 'clusters', 'curve'] });
    const line = () => screen.box.querySelectorAll('.ti-progress').filter((el) => !('data-got' in el.attrs));
    const [first] = line();
    for (const path of ['curve', 'clusters'] as const) {
      await screen.gives(path);
      // The pool box is still the first empty one: the same stroke, it doesn't start again.
      expect(line()).toEqual([first]);
    }
    await screen.gives('token');
    expect(line()).toEqual([]);
  });

  test('the answer gets better: only the digits are written again, the strike and the rest of the page stay', async () => {
    const screen = await open('better', { late: ['clusters'] });
    wait(1_900);
    const [first, strike] = [screen.sum()!, screen.main().querySelector('[data-ink-live]')];
    await screen.gives('clusters');
    expect(screen.sum()).toMatch(/^\$\d+ back$/);
    expect(screen.sum()).not.toBe(first);
    expect(screen.inks(screen.main).map((el) => el.textContent)).toEqual(expect.arrayContaining([screen.sum()]));
    // The same stroke, not a new one in its place.
    expect(screen.main().querySelector('[data-ink-live]')).toBe(strike);
    expect(screen.inks(screen.main)).not.toContain(strike);
    expect(screen.chart().querySelectorAll('.ti-candle').some((el) => 'data-ink' in el.attrs)).toBe(false);
  });

  test('an amount outside the measured curve: while the exact quote is on its way, the candles stay where they are', async () => {
    tab.doc.width = 1_344;
    const screen = await open('outside', { late: ['curve'] });
    const candles = () => screen.chart().querySelectorAll('.ti-candle').map((el) => el.attrs.d);
    expect(candles()).toEqual([]);                                  // no outcome yet, so no scale
    await screen.gives('curve', { ...curve, buy: curve.buy.filter(({ usd }) => usd < 6_000) });
    wait(1_900);
    const drawn = candles();
    expect(drawn).toHaveLength(2);
    screen.drag(STOPS.findIndex((usd) => usd >= 8_000));
    wait(300);
    await settle();
    expect([screen.sum(), screen.box.querySelector('.ti-busy')?.textContent, candles()]).toEqual([undefined, 'reading the pool', drawn]);
  });

  test('space is reserved in advance: the lines under the phrase, the outcomes and the chart height are the same before the answer, during writing and after', async () => {
    const screen = await open('layout', { late: ['curve'] });
    const shape = () => [
      screen.main().childNodes.map((el) => el.attrs.class), screen.main().querySelectorAll('.level').length, screen.main().querySelectorAll('.print-lead').length,
      screen.outs().querySelectorAll('.ti-scenario').length, (screen.chart().querySelector('.ti-chart') as unknown as { style: { height: string } }).style.height,
    ];
    const before = shape();
    await screen.gives('curve');
    expect([screen.writing(), shape()]).toEqual([all, before]);
    wait(1_900);
    expect([screen.writing(), shape()]).toEqual([none, before]);
  });

  test('space is reserved in advance: the SUI row before the token response, the map link while the wallets are on their way', async () => {
    const screen = await open('place', { late: ['token', 'clusters'] });
    /** Its number from the top. */
    const row = () => screen.outs().querySelectorAll('.ti-scenario').findIndex((el) => el.textContent.startsWith(`SUI falls ${SUI_DROP_PCT}%`));
    const link = () => screen.outs().childNodes.at(-1)!;
    const places = screen.outs().childNodes.length;
    expect(row()).toBe(4);
    expect([link().attrs.class, link().textContent]).toEqual(['map-open print-base', '\u00a0']);
    await screen.gives('token');
    expect(row()).toBe(4);
    await screen.gives('clusters');
    expect([row(), link().textContent, screen.outs().childNodes.length]).toEqual([4, 'Show the 2 linked wallets', places]);
  });

  test('space is reserved in advance: the height of the lines under the amount depends neither on waiting nor on the outcome', async () => {
    const css = readFileSync('components/ink/screens.css', 'utf8');
    // One rule for all states at every width: neither the waiting `[role]` nor `:has(.ti-busy)`.
    expect(css.match(/^.*\.main \.print-lead \{ min-height.*$/gm)).toHaveLength(4);
    expect(css.match(/^.*\.under \{ min-height.*$/gm)).toHaveLength(4);
    expect(css).not.toMatch(/print-lead\[role\]|:has\(\.ti-busy\) \{/);
    const screen = await open('under', { late: ['curve'] });
    const held = () => ['.print-lead', '.under'].map((name) => screen.main().querySelectorAll(name).length);
    expect(held()).toEqual([1, 1]);
    await screen.gives('curve');
    expect(held()).toEqual([1, 1]);
    for (const outcome of ['You sell first', 'SUI falls']) {
      screen.pick(outcome);
      expect(held()).toEqual([1, 1]);
    }
    // "Not checked" is in the same line as an amount in pen: the row has the same height, the words are on the same
    // baseline.
    const system = readFileSync('components/ink/system.css', 'utf8');
    const size = readFileSync('components/ink/tokens.css', 'utf8').match(/^\.pen-value \{.*font-size: (\d+px)/m)![1];
    const line = system.match(/^\.ti-scenario \.pen-value \{.*line-height: (\d+px)/m)![1];
    // The invisible line has no width: otherwise a long name wraps earlier on a phone.
    expect(css).toContain(`.ti-scenario-none::before { content: "\\a0"; display: inline-block; width: 0; font: ${size}/${line} var(--font-pen); }`);
    // The list next to the phrase is 340 px, on a 375 px phone 335: long names are set smaller there so that a row
    // does not become double.
    expect(css).toMatch(/^\.check \{.*grid-template-columns: minmax\(0, 1fr\) 340px;/m);
    expect(system).toMatch(/^\.ti-scenarios \{ container-type: inline-size;/m);
    const narrow = system.match(/^@container \(max-width: (\d+)px\) \{ \.ti-scenario \{ .*font-size: (\d+)px;/m)!;
    expect(Number(narrow[1])).toBeGreaterThan(364);   // this is how much the longest row takes at the regular size
    expect(Number(narrow[2])).toBeLessThanOrEqual(17);
  });

  test('a long outcome name wraps: equal space above and below, the ring is at the first line and does not touch the second', () => {
    const css = ['tokens', 'system'].map((name) => readFileSync(`components/ink/${name}.css`, 'utf8')).join('\n');
    const px = (rule: RegExp) => Number(css.match(rule)![1]);
    const [row, name] = [px(/--row: (\d+)px/), px(/^\.ti-scenario > span:first-child \{ --name: (\d+)px; padding-bottom: calc\(\(var\(--row\) - var\(--stroke-line\) - var\(--name\)\) \/ 2\); line-height: var\(--name\); \}/m)];
    const pen = baseline('public/fonts/nanum-pen.ttf', px(/^\.pen-value \{.*font-size: (\d+)px/m), px(/^\.ti-scenario \.pen-value \{.*line-height: (\d+)px/m));
    const size = px(/^@container .*\.ti-scenario \{ .*font-size: (\d+)px/m);
    const below = (row - 1 - name) / 2, above = pen - baseline('public/fonts/besley-400.ttf', size, name);   // the name and the amount are on one line
    expect(below).toBeGreaterThanOrEqual(0);                                     // a one-line row stays `--row`
    expect(Math.abs(above - below)).toBeLessThanOrEqual(1);
    // The ring does not grow with the row; the bottom of its stroke is above the capitals of the second line (they
    // are 0.75 of the size above the baseline).
    const over = px(/^\.ti-scenario \.ti-mark \{.* top: -6px;.* height: calc\(var\(--row\) - var\(--stroke-line\) \+ (\d+)px\); \}/m);
    expect(row - 1 + over - 6 + px(/--stroke-ring: (\d+)px/) / 2).toBeLessThanOrEqual(pen + name - size * 0.75);
  });

  test('selecting an outcome does not change the row height: the words and their width are the same, on a phone the name stays on one line', () => {
    const names = [...(['you', 'linked', 'holder', 'all', 1] as const).map(outcomeName), 'Linked wallets sell 16.69%', 'Largest holder sells 44.61%', 'All big sellers sell 26.67%', 'The creator sells 54.44%'];
    const list = (value?: string) => html(<ScenarioList items={names.map((label) => ({ id: label, label, back: 12_345 }))} value={value} onChange={vi.fn()} />);
    // A selected row is the same markup with a ring on top, outside the flow. It has no rules of its own: a bold name
    // is wider and would wrap.
    const css = ['tokens', 'system', 'screens'].map((name) => readFileSync(`components/ink/${name}.css`, 'utf8')).join('\n');
    for (const name of names) expect(list(name).replace(/<svg.*?<\/svg>/, '').replace('aria-pressed="true"', 'aria-pressed="false"')).toBe(list());
    expect(css).toMatch(/^\.ti-mark \{.* position: absolute;/m);
    expect(css.match(/\.ti-scenario(\[aria-pressed|:has)[^{]*\{[^}]*\}/g)).toBeNull();
    // The list is 335 on a 375 px screen and 320 on 360 px.
    const [, gap, size, tight] = css.match(/^@container \(max-width: \d+px\) \{ \.ti-scenario \{ gap: var\(--space-(\d)\); font-size: (\d+)px; letter-spacing: -(\.\d+)em; \} \}/m)!;
    const print = fontWidth('public/fonts/besley-400.ttf'), pen = fontWidth('public/fonts/nanum-pen.ttf');
    const space = Number(css.match(new RegExp(`--space-${gap}: (\\d+)px`))![1]), pens = Number(css.match(/^\.pen-value \{.*font-size: (\d+)px/m)![1]);
    const base = Number(css.match(/^\.print-base \{.*font-size: (\d+)px/m)![1]);
    const name = (words: string) => (print(words) - words.length * Number(tight)) * Number(size);
    const wide = (sum: string) => Math.max(...names.map(name)) + space + pen(sum) * pens;
    for (const sum of ['$1,234', '$12,345', '$0.40', '$0.97']) expect(wide(sum), sum).toBeLessThanOrEqual(320);
    // "under $0.01" with a long name wraps like the bounds do: it is narrower than "under $1,234".
    expect(pen('under $0.01')).toBeLessThan(pen('under $1,234'));
    // "Not checked" in print is wider than an amount: it needs a list of at least 327 px (see the comment at
    // `.ti-scenario`).
    expect(wide('') + print('Not checked') * base).toBeLessThanOrEqual(327);
    // The same for a row that has nothing to calculate.
    for (const [row, note] of [['Linked wallets sell first', 'Already sold'], ['All big sellers sell first', 'No others'], ['Largest holder sells first', 'See above'], ['Largest holder sells first', 'None found'], ['Largest holder sells first', 'The creator'], ['SUI falls 10%', 'Not in this pool']] as const) {
      expect(name(row) + space + print(note) * base, note).toBeLessThanOrEqual(327);
    }
  });

  test.each([
    ['largest holder inside the group, like LOFI', { clusters: [seller, { ...seller, id: 'linked-2', wallets: ['0xd3', '0xd4'] }], largestHolder: { address: '0xd1', tokens: '3000000000000000', supplyPct: 0.3 } }, 5],
    ['no sellers', { clusters: [] }, 5],
  ])('space is reserved in advance: with fewer outcomes than expected the block has the same height, the links under the list appear in their place: %s', async (name, part, left) => {
    const screen = await open(`fewer${name.length}`, { late: ['clusters'] });
    const rows = () => screen.outs().querySelectorAll('.ti-scenario').length;
    const names = () => screen.outs().querySelectorAll('.ti-scenario').map((el) => el.childNodes[0]!.textContent);
    const before = names();
    const places = screen.outs().childNodes.length;
    const links = () => screen.outs().childNodes.slice(-2).filter((el) => el.textContent.trim())
      .map((el) => (el.style as { visibility?: string }).visibility ?? '');
    const css = readFileSync('components/ink/screens.css', 'utf8');
    // The space is for as many rows as there are while waiting; a row is `--row`, the rule is only for the token
    // screen.
    const held = Number(css.match(/^main > \.check > \.outs:has\(\.ti-scenarios\) \{ min-height: calc\((\d) \* var\(--row\) \+ /m)![1]);
    expect(rows()).toBe(held);
    // With fewer rows the link would move up from under the finger.
    expect(links()).toEqual(['hidden']);
    await screen.gives('clusters', { ...report, ...part });
    expect([rows(), screen.outs().childNodes.length]).toEqual([left, places]);
    // Nothing moves up: only the last row can go, the others keep their place and say why there is no amount.
    expect(names().map((row) => row.replace(/ [\d.]+%$| first$/g, ''))).toEqual(before.slice(0, left).map((row) => row.replace(/ [\d.]+%$| first$/g, '')));
    expect(new Set(links())).toEqual(new Set(['']));
  });

  test('a screen reader gets the single final amount at once', async () => {
    const screen = await open('reader');
    const heard = (el: El): string => (el.attrs['aria-hidden'] === 'true' ? '' : el.data + el.childNodes.map(heard).join(''));
    const said = heard(screen.main());
    expect(said.match(/\$[\d,]+ back/g)).toEqual([screen.sum()]);
    // The chart captions are for the eyes: aria-label and the table are what is read aloud.
    expect(screen.chart().querySelectorAll('.ti-chart-note').map(heard).join('')).toBe('');
    for (const step of [300, 700, 900]) {
      wait(step);
      expect(heard(screen.main())).toBe(said);
    }
  });

  test('the black tag sways once per session, a press stops it', async () => {
    vi.resetModules();                                   // a session is the lifetime of the module
    const { TimeRuler } = await import('../../components/ink/time.tsx');
    const ruler = (sellAt: number) => <TimeRuler tags={[{ id: 'sui', label: 'SUI', at: 3 }, { id: 'sell', label: 'You sell', at: sellAt }]} onMove={() => {}} />;
    const nudged = (box: El) => box.querySelectorAll('[data-nudge]').map((el) => el.textContent);
    const first = mount(ruler(9));
    expect(nudged(first.box)).toEqual(['You sell']);
    first.show(ruler(8));
    flushSync(() => tab.doc.dispatchEvent(new Event('pointerdown')));
    expect([nudged(first.box), vi.getTimerCount()]).toEqual([[], 0]);
    expect(nudged(mount(ruler(9)).box)).toEqual([]);
  });

  test('reduced motion: the check, a new outcome and the tags are ready at once', async () => {
    tab.reduced = true;
    const screen = await open('reduced', { own: 'linked-1.3_sell.9' });
    expect([screen.writing(), screen.box.querySelectorAll('[data-nudge]')]).toEqual([none, []]);
    screen.pick('You sell first');
    expect(screen.writing()).toEqual(none);
  });
});

describe('width not measured yet', () => {
  const css = readFileSync('components/ink/screens.css', 'utf8');
  const tags = [{ id: 'sell', label: 'You sell', at: 9 }];
  const px = (el: El, name: string) => parseFloat((el as unknown as { style: Record<string, string> }).style[name]!);

  test.each([1_200, 335])('chart: captions and tags are hidden, in place after measuring, the height is the same: %i px', (width) => {
    const chart = <WhatIfChart onMove={() => {}} />;
    const server = html(chart);
    expect(server).toMatch(/^<div class="c-day unsized">/);
    expect(css).toMatch(/^\.unsized \{ visibility: hidden; overflow: clip; \}$/m);

    tab.doc.width = width;
    const day = mount(chart).box.childNodes[0]!;
    expect(day.attrs.class).toBe('c-day');
    const marks = day.querySelector('.ti-chart')!.childNodes.filter((el) => ['now', '24 h'].includes(el.textContent));
    expect(marks.map((el) => el.textContent)).toEqual(['now', '24 h']);
    for (const el of marks) expect(px(el, 'left')).toBeLessThan(width);
    // On a phone the chart is lower: a margin in the styles removes the difference before measuring.
    const less = Number(css.match(/^@media \(max-width: 663px\) \{ \.unsized > \.ti-chart \{ margin-bottom: -(\d+)px; \} \}$/m)![1]);
    const before = Number(server.match(/class="ti-chart [^"]*" style="height:(\d+)px"/)![1]);
    expect(px(day.querySelector('.ti-chart')!, 'height')).toBe(width < 620 ? before - less : before);
  });

  test('the time ruler does the same', () => {
    const ruler = <TimeRuler tags={tags} onMove={() => {}} />;
    expect(html(ruler)).toMatch(/^<div class="ti-time print-base unsized"/);
    tab.doc.width = 335;
    expect(mount(ruler).box.childNodes[0]!.attrs.class).toBe('ti-time print-base');
  });
});

describe('post from X', () => {
  type Status = NonNullable<NonNullable<Checked['explain']>['data']>['claims'][number]['status'];
  const post = (text: string, claims: [string, Status][], answered = true, state?: ScreenState): ReactNode => {
    const checked: Checked = {
      state, text, coin: { coinType: LOFI, amountUsd: 500 }, claims: claims.map(([quote]) => ({ quote, type: 'safety' })),
      explain: answered ? { data: { text: '', by: 'ai', level: 'solid', pricesAt: null, claims: claims.map(([quote, status]) => ({ quote, status })) } } : undefined,
    };
    return <PostView checked={checked} onRetry={() => {}} />;
  };
  /** What the pen writes, by time: a quote or a status word. */
  const written = (box: El) => box.querySelectorAll('[data-writing]').flatMap((el) => el.querySelectorAll('[data-ink]'))
    .sort((a, b) => ms(a, '--ink-at') - ms(b, '--ink-at'))
    .map((el) => (el.closest('[data-ink-whole]') ?? el).textContent.replace(/[.,]$/, ''))
    .filter((words, i, all) => words && words !== all[i - 1]);

  test('quotes are crossed out by their place in the text, not in the order of the AI response, and the answer comes right after its quote', () => {
    const { box } = mount(post('LP is burned forever, nobody can sell and it is 100x soon. The whole team is doxxed', [
      ['The whole team is doxxed', 'contradicted'], ['100x soon', 'not checkable'], ['nobody can sell', 'supported'], ['LP is burned forever', 'contradicted'],
    ]));
    expect(written(box)).toEqual(['LP is burned forever', 'contradicted', 'nobody can sell', 'supported', 'not checkable', 'The whole team is doxxed', 'contradicted']);
  });

  const coinState: ScreenState = { token: { data: token() }, curve: { data: curve }, clusters: { error: { code: 'UPSTREAM_UNAVAILABLE', message: '' } }, amountUsd: 500 };

  test('the post has no amount: statuses are written without waiting for the token responses and are not written a second time with them', () => {
    const burned = (state?: ScreenState) => post('LP is burned forever', [['LP is burned forever', 'contradicted']], true, state);
    const page = mount(burned());
    expect(page.writing()).toBe('on');
    wait(2_100);
    expect(page.writing()).toBeUndefined();
    page.show(burned(coinState));
    expect(page.box.textContent).toMatch(/\$\d+ back/);
    expect(page.writing()).toBeUndefined();
  });

  test('the amount from the post is in the same reading order; statuses that came before it are written once, together with it', () => {
    const aped = (state?: ScreenState) => post('LP is burned. Aped $500, nobody can sell', [['LP is burned', 'contradicted'], ['nobody can sell', 'supported']], true, state);
    const page = mount(aped());
    expect(written(page.box)).toEqual(['checking the post']);
    expect(page.box.textContent).not.toMatch(/contradicted|supported/);
    page.show(aped(coinState));
    expect(page.writing()).toBe('on');
    expect(written(page.box)).toEqual(['LP is burned', 'contradicted', '$500', expect.stringMatching(/^\$\d+ back$/), 'nobody can sell', 'supported']);
    expect(ends(page.box.querySelector('[data-writing]')!.querySelectorAll('[data-ink]'))).toBeLessThanOrEqual(2_000);
  });

  test('a post of 4000 characters with 50 claims takes 2 s in total, and every status word has time', () => {
    const quotes = Array.from({ length: 50 }, (_, i) => `promise number ${i} is that this coin can never ever go down`);
    const page = mount(post(quotes.join('. '), quotes.map((quote) => [quote, 'contradicted'])));
    const marks = page.box.querySelector('[data-writing]')!.querySelectorAll('[data-ink]');
    expect(marks.length).toBeGreaterThan(600);
    expect(ends(marks)).toBeLessThanOrEqual(2_000);
    // The quotes have twelve times more words, but a quote is one gesture: the answer gets more time than the quote.
    const answers = marks.filter((el) => el.attrs['data-ink'] === 'word');
    expect(answers).toHaveLength(50);
    expect(answers.reduce((sum, el) => sum + ms(el, '--ink-for'), 0)).toBeGreaterThan(900);
    wait(2_100);
    expect(page.writing()).toBeUndefined();
  });

  test('waiting for the answer: the pen writes only that; it arrived: written once; the same post again: in place at once', () => {
    const answer = (answered: boolean) => post('no one can mint', [['no one can mint', 'supported']], answered);
    const page = mount(answer(false));
    expect(written(page.box)).toEqual(['checking the post']);
    page.show(answer(true));
    expect(page.writing()).toBe('on');
    wait(2_100);
    page.show(answer(true));
    expect(page.writing()).toBeUndefined();
    page.show(answer(false));
    page.show(answer(true));
    expect(page.writing()).toBeUndefined();
    expect(mount(answer(true)).writing()).toBeUndefined();
  });

  test('reduced motion: ready at once', () => {
    tab.reduced = true;
    const page = mount(post('it is safe', [['safe', 'contradicted']]));
    expect([page.writing(), vi.getTimerCount()]).toEqual([undefined, 0]);
    expect(page.box.textContent).toContain('contradicted');
  });
});

describe('wallet map', () => {
  const wallet = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;
  const wallets = Array.from({ length: 390 }, (_, i) => wallet(i + 1));
  const group: Cluster = { id: 'linked-1', kind: 'linked', wallets, links: [], tokens: '4000000000000000', supplyPct: 6.7, netChange24h: '0', valueUsd: null };
  // Every test has its own coin: an answer that was shown is not written a second time.
  const map = (name: string, sold: string[] | null = [], linked = group) => {
    const state: ScreenState = {
      token: { data: token() }, curve: { data: curve }, wider: { data: curve }, amountUsd: 1_000,
      clusters: { data: { check: { id: 'clusters', status: 'warn', title: '', detail: '', source: '' }, clusters: [linked], largestHolder: null, analysedWallets: 400, stamp: curve.stamp } },
    };
    return <MapView coinType={name} state={state} sold={sold && new Set(sold)} onSold={() => {}} onRetry={() => {}} />;
  };
  const inked = (box: El) => box.querySelector('.map')!.querySelectorAll('[data-ink]');
  const phrase = (box: El) => box.querySelector('.ti-verdict')!.textContent;
  /** A map where the group is already ringed. */
  const ready = (name: string) => {
    const page = mount(map(name));
    wait(1_300);
    return page;
  };

  test('opened: the pen rings the group and captions it in 1.2 s, the circles are there at once; the second time it does not write', () => {
    const page = mount(map('open'));
    expect(page.writing()).toBe('on');
    expect(inked(page.box).map((el) => [el.nodeName, el.attrs['data-ink']])).toEqual([['path', 'ring'], ['P', 'word']]);
    expect(inked(page.box)[0]!.attrs.pathLength).toBe('1');
    expect(ends(inked(page.box))).toBeLessThanOrEqual(1_200);
    expect(phrase(page.box)).toMatch(/^You sell first,.*\$\d+ back/);
    wait(1_300);
    expect([page.writing(), inked(page.box)]).toEqual([undefined, []]);
    expect(mount(map('open')).writing()).toBeUndefined();
  });

  test('opened with a crossed-out group: circles, rings with captions, then crosses, all in 1.2 s, the amount is right from the start', () => {
    // A quarter of the wallets got the coin by transfer: the group has two rings and two captions.
    const members = wallets.map((address, i) => ({ address, tokens: '10000000000000', boughtAt: i % 4 ? new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString() : null }));
    const page = mount(map('sold at once', null, { ...group, members }));
    const of = (...inks: string[]) => inked(page.box).filter((el) => inks.includes(el.attrs['data-ink']!));
    const [dots, hoops, crosses] = [of('dot'), of('ring', 'word'), of('strike')];
    expect([dots.length, hoops.length, crosses.length]).toEqual([dots.length, 4, dots.length]);
    expect(dots.length).toBeGreaterThan(30);
    const begins = (marks: El[]) => Math.min(...marks.map((el) => ms(el, '--ink-at')));
    expect(begins(hoops)).toBeGreaterThanOrEqual(ends(dots));
    expect(begins(crosses)).toBeGreaterThanOrEqual(ends(hoops));
    expect(ends(crosses)).toBeLessThanOrEqual(1_200);
    // The crosses have enough time to be seen: at least a fifth of the writing.
    expect(ends(crosses) - begins(crosses)).toBeGreaterThanOrEqual(240);
    const said = phrase(page.box);
    expect(said).toMatch(/^390 linked wallets sell first,.*\$\d+ back/);
    wait(1_300);
    expect([page.writing(), inked(page.box), phrase(page.box)]).toEqual([undefined, [], said]);
  });

  test('390 wallets are crossed out one by one in 0.5 s, the phrase with the amount changes once, after the last one', () => {
    const page = ready('all');
    const before = phrase(page.box);
    page.show(map('all', wallets));
    const crosses = inked(page.box);
    expect(crosses.map((el) => el.attrs['data-ink'])).toEqual(Array(60).fill('strike'));   // the map does not draw more
    const starts = crosses.map((el) => ms(el, '--ink-at'));
    expect(new Set(starts).size).toBe(60);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
    const last = ends(crosses);
    const said = [before];
    let changed = 0;
    for (let at = 1; at <= 1_000; at++) {
      wait(1);
      if (phrase(page.box) === said.at(-1)) continue;
      said.push(phrase(page.box));
      changed = at;
    }
    expect(said).toHaveLength(2);
    expect(said[1]).toMatch(/^390 linked wallets sell first,.*\$\d+ back/);
    expect(changed).toBeGreaterThanOrEqual(last);
    expect(changed).toBeLessThanOrEqual(500);
    expect(page.writing()).toBeUndefined();
  });

  test('one more wallet: only one new cross, the previous one stays; removed: nothing to write, the amount is there at once', () => {
    const page = ready('one');
    page.show(map('one', [wallet(1)]));
    wait(300);
    page.show(map('one', [wallet(1), wallet(2)]));
    expect(inked(page.box).map((el) => [ms(el, '--ink-at'), ms(el, '--ink-for')])).toEqual([[0, 200]]);
    expect(phrase(page.box)).toContain('1 of 390');
    wait(300);
    expect(phrase(page.box)).toContain('2 of 390');
    page.show(map('one'));
    expect([page.writing(), vi.getTimerCount()]).toEqual([undefined, 0]);
    expect(phrase(page.box)).toContain('You sell first');
  });

  test('a press finishes the crosses and the amount instantly', () => {
    const page = ready('press');
    page.show(map('press', wallets));
    wait(50);
    expect(phrase(page.box)).toContain('You sell first');
    flushSync(() => tab.doc.dispatchEvent(new Event('pointerdown')));
    expect(page.writing()).toBeUndefined();
    expect(phrase(page.box)).toContain('390 linked wallets sell first');
  });

  test('reduced motion: ringed, crossed out and computed at once', () => {
    tab.reduced = true;
    const page = mount(map('reduced'));
    expect([page.writing(), vi.getTimerCount()]).toEqual([undefined, 0]);
    page.show(map('reduced', wallets));
    expect([page.writing(), vi.getTimerCount()]).toEqual([undefined, 0]);
    expect(phrase(page.box)).toContain('390 linked wallets sell first');
    const opened = mount(map('reduced, sold at once', null));
    expect([opened.writing(), vi.getTimerCount()]).toEqual([undefined, 0]);
    expect(phrase(opened.box)).toContain('390 linked wallets sell first');
    expect(opened.box.querySelector('.map')!.querySelectorAll('[pathLength]')).toHaveLength(60 + 1);   // crosses and the ring
  });
});

describe('order', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      ok: true, tx: 'serialized', expectedOut: '495000000000000', minOut: '490000000000000',
      route: [{ dex: 'cetus', pool: '0xp', feePct: 0.25 }], quotedAt: new Date().toISOString(),
    })));
    for (const call of [chain.signTransaction, chain.executeTransaction]) call.mockReset();
  });
  /** The answer of the wallet or the network: it arrives when the test says so. */
  const later = (call: typeof chain.signTransaction) => {
    let answer!: { resolve: (value: unknown) => void; reject: (error: Error) => void };
    call.mockReturnValueOnce(new Promise((resolve, reject) => { answer = { resolve, reject }; }));
    const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((done) => immediate(done)); };
    return {
      gives: (value: unknown) => { answer.resolve(value); return settle(); },
      fails: (reason: string) => { answer.reject(new Error(reason)); return settle(); },
      settle,
    };
  };
  const SIGNED = { bytes: 'AA==', signature: 'sig' };
  const DONE = { $kind: 'Transaction', Transaction: { digest: 'd', status: { success: true }, balanceChanges: [] } };
  const HELD = {
    $kind: 'FailedTransaction',
    FailedTransaction: { digest: 'd', status: { success: false, error: { message: 'abort', MoveAbort: { abortCode: '3', location: { module: 'guard' } } } } },
  };
  const buy = async () => {
    const page = mount(<FixTrade token={{ symbol: 'LOFI', decimals: 9 }} curve={curve} amountUsd={500} limits={DEFAULT_LIMITS} onLimits={() => {}} />);
    const [wallet, network] = [later(chain.signTransaction), later(chain.executeTransaction)];
    await wallet.settle();
    press(page.box, 'Buy for');
    const outcome = () => page.box.querySelector('.outcome');
    return {
      page, wallet, network, outcome,
      stamp: () => outcome()?.querySelector('.stamp')?.textContent.trim(),
      /** What the pen draws, by time. */
      drawn: () => outcome()!.querySelectorAll('[data-ink]').sort((a, b) => ms(a, '--ink-at') - ms(b, '--ink-at')),
    };
  };
  /** A word, a tick or a cross. */
  const signs = (marks: El[]) => marks.map((el) => (el.attrs['data-ink'] === 'word' ? 'word' : el.attrs.class === 'ti-tick' ? 'tick' : el.attrs['data-how']));

  test('the wallet is asking: no word; signed: sending; the network accepted: sent with a tick in 0.6 s', async () => {
    const order = await buy();
    expect(chain.signTransaction).toHaveBeenCalledOnce();
    expect(order.stamp()).toBeUndefined();
    expect(chain.executeTransaction).not.toHaveBeenCalled();

    await order.wallet.gives(SIGNED);
    expect(chain.executeTransaction).toHaveBeenCalledOnce();
    expect([order.stamp(), order.page.writing()]).toEqual(['sending', 'on']);
    expect(ends(order.drawn())).toBeLessThanOrEqual(600);
    // The network is silent: the word stays the same however long the wait.
    wait(60_000);
    expect([order.stamp(), order.page.writing()]).toEqual(['sending', undefined]);

    await order.network.gives(DONE);
    expect([order.stamp(), order.page.writing()]).toEqual(['sent', 'on']);
    expect(signs(order.drawn())).toEqual(['word', 'tick']);
    expect(ends(order.drawn())).toBeLessThanOrEqual(600);
    wait(700);
    expect(order.page.writing()).toBeUndefined();
  });

  test("the limit was hit: a cross, then 'not sent'; the answer does not wait for sending to be written", async () => {
    const order = await buy();
    await order.wallet.gives(SIGNED);
    wait(50);
    expect([order.stamp(), order.page.writing()]).toEqual(['sending', 'on']);
    await order.network.gives(HELD);
    expect([order.stamp(), order.page.writing()]).toEqual(['not sent', 'on']);
    expect(signs(order.drawn())).toEqual(['cross', 'word']);
    expect(ends(order.drawn())).toBeLessThanOrEqual(600);
    expect(order.page.box.textContent).toContain('never left your wallet');
  });

  test("rejected in the wallet: 'not sent' without sending, nothing went to the network", async () => {
    const order = await buy();
    await order.wallet.fails('Rejected in wallet');
    expect(order.stamp()).toBe('not sent');
    expect(chain.executeTransaction).not.toHaveBeenCalled();
  });

  test('a second buy is written again', async () => {
    const order = await buy();
    await order.wallet.gives(SIGNED);
    await order.network.gives(DONE);
    wait(700);
    const [wallet, network] = [later(chain.signTransaction), later(chain.executeTransaction)];
    press(order.page.box, 'Back to the order');
    await wallet.settle();
    expect(order.stamp()).toBeUndefined();
    press(order.page.box, 'Buy for');
    await wallet.gives(SIGNED);
    expect([order.stamp(), order.page.writing()]).toEqual(['sending', 'on']);
    await network.gives(DONE);
    expect([order.stamp(), order.page.writing()]).toEqual(['sent', 'on']);
  });

  test('reduced motion: the word is in place at once, without timers', async () => {
    tab.reduced = true;
    const order = await buy();
    await order.wallet.gives(SIGNED);
    expect([order.stamp(), order.page.writing(), vi.getTimerCount()]).toEqual(['sending', undefined, 0]);
  });
});

describe('«A tracker says»', () => {
  const rows = (...truths: (string | undefined)[]): FactRow[] => truths.map((truth, i) => (
    { id: `row-${i}`, name: 'Holders', says: '400 analysed', state: truth ? 'cracks' : undefined, truth, waiting: !truth, detail: <p>detail</p> }));
  const list = (about: string, all: FactRow[], open?: string) => <FactList about={about} rows={all} open={open} onOpen={() => {}} />;
  const states = (box: El) => box.querySelectorAll('.ti-fact').map((row) => row.childNodes[0]!.attrs['data-writing']);

  test('off screen an edit waits to be shown, each row for its own; once shown it is written one time', () => {
    const screen = observe();
    const all = rows('12 linked wallets', '$13K moves it 20%', undefined);
    const page = mount(list('seen', all));
    expect(states(page.box)).toEqual(['wait', 'wait', undefined]);   // the third one is still being checked: nothing to write
    wait(60_000);
    expect(states(page.box)).toEqual(['wait', 'wait', undefined]);
    const row = page.box.querySelectorAll('.ti-fact')[1]!.childNodes[0]!;
    screen.seen(row);
    expect(states(page.box)).toEqual(['wait', 'on', undefined]);
    expect(ends(row.querySelectorAll('[data-ink]'))).toBeLessThanOrEqual(600);
    wait(700);
    expect(states(page.box)).toEqual(['wait', undefined, undefined]);
    // The person drags the amount: the gesture changed, not the words.
    page.show(list('seen', all.map((fact) => ({ ...fact, state: fact.truth ? 'through' : undefined }))));
    expect(states(page.box)[1]).toBeUndefined();
    expect(states(mount(list('seen', all)).box)[1]).toBeUndefined();
    expect(states(mount(list('other coin', all)).box)[1]).toBe('wait');
  });

  test('a waiting row can be expanded: this does not write its edit', () => {
    observe();
    const page = mount(list('unfold', rows('12 linked wallets')));
    page.show(list('unfold', rows('12 linked wallets'), 'row-0'));
    expect(page.box.querySelector('.ti-fact-more')!.textContent).toBe('detail');
    expect(states(page.box)).toEqual(['wait']);
  });

  test('without IntersectionObserver and with reduced motion everything is visible at once', () => {
    expect(states(mount(list('no observer', rows('12 linked wallets'))).box)).toEqual([undefined]);
    observe();
    tab.reduced = true;
    expect(states(mount(list('reduced', rows('12 linked wallets'))).box)).toEqual([undefined]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('tabs', () => {
  const names = ['In hand now', 'How it trades', 'Watching'];
  const open = () => {
    const onChange = vi.fn((id: string) => page.show(tabs(id)));
    const tabs = (value: string) => <Tabs label="Wallet" value={value} onChange={onChange} items={names.map((label) => ({ id: label, label }))} />;
    const page = mount(tabs(names[0]!));
    const buttons = page.box.querySelector('.ti-tabs')!.childNodes;
    // There is no layout here: tab positions and widths are set by hand.
    const moves = buttons.map((el, i) => {
      const animate = vi.fn();
      Object.assign(el, { offsetLeft: [0, 130, 270][i], offsetWidth: [100, 110, 80][i], animate });
      return animate;
    });
    return { page, buttons, moves, onChange };
  };

  test('the line moves from the previous tab to the new one in 0.16 s', () => {
    const { page, moves } = open();
    press(page.box, 'Watching');
    expect(moves.map((move) => move.mock.calls.length)).toEqual([0, 0, 1]);
    // The same line in the coordinates of the new tab: from 0 to 100, and the tab is at 270 to 350.
    expect(moves[2]!.mock.calls[0]).toEqual([
      { left: ['-270px', '0px'], right: ['250px', '0px'] },
      { duration: 160, easing: 'ease-out', pseudoElement: '::after' },
    ]);
  });

  test('while the line moves the tabs work from the keyboard: the same buttons, the next one can be pressed at once', () => {
    const { page, buttons, moves, onChange } = open();
    const before = [...buttons];
    press(page.box, 'How it trades');
    // The line is still moving: no time has passed. The buttons are the same (focus stays), real and not disabled.
    const now = page.box.querySelector('.ti-tabs')!.childNodes;
    expect(now.every((el, i) => el === before[i] && el.nodeName === 'BUTTON')).toBe(true);
    for (const off of ['disabled', 'tabindex', 'aria-hidden', 'inert']) expect(now.filter((el) => off in el.attrs)).toEqual([]);
    expect(now.map((el) => el.attrs['aria-current'] ?? el.attrs['aria-pressed'])).toEqual(['false', 'true', 'false']);
    press(page.box, 'Watching');
    expect(onChange.mock.calls).toEqual([['How it trades'], ['Watching']]);
    expect(moves.map((move) => move.mock.calls.length)).toEqual([0, 1, 1]);
    expect(vi.getTimerCount()).toBe(0);
  });

  test('first render, the same tab and reduced motion: the line is in place at once', () => {
    const { page, moves } = open();
    press(page.box, 'In hand now');
    tab.reduced = true;
    press(page.box, 'Watching');
    expect(moves.flatMap((move) => move.mock.calls)).toEqual([]);
  });
});

describe('wallet', () => {
  const report = (address: string, part: Partial<WalletReport> = {}): WalletReport => ({
    address, paperUsd: 0, handUsd: 0, positions: [], unpriced: [], diagnoses: [], mistakesUsd: 0, thinIceNotMeasured: 0, pricesMissing: 0,
    stamp: { source: 'Sui GraphQL', at: '2026-12-22T14:32:05Z' }, ...part,
  });
  const wallet = (address: string, coins: number, handUsd = 40) => report(address, {
    paperUsd: 100 * coins, handUsd: handUsd * coins,
    positions: Array.from({ length: coins }, (_, i) => ({ coinType: `${address}${i}::a::A`, symbol: 'A', amount: '1', paperUsd: 100, handUsd, note: null })),
  });
  const hand = (of?: WalletReport) => <Hand report={of} own={false} />;

  /** What the pen writes: the headline and the rows. */
  const parts = (box: El) => box.querySelectorAll('[data-writing]');
  const words = (el: El) => el.querySelectorAll('[data-ink]');

  test('30 coins at once: the headline, then the rows from top to bottom, each one is crossed out first and then written, all in 1.4 s', () => {
    const page = mount(hand());
    expect(parts(page.box).map((el) => words(el).at(-1)!.textContent)).toEqual(['reading the coins']);
    page.show(hand(wallet('0xa', 30)));
    const [headline, ...rows] = parts(page.box);
    expect(ends(words(headline!))).toBeLessThanOrEqual(701);         // the delay and the duration are rounded separately
    expect(rows.map((el) => words(el).map((mark) => mark.dataset.ink))).toEqual(Array(30).fill(['strike', 'word']));
    const starts = rows.map((el) => parseInt(el.vars['--ink-row']!, 10));
    expect(starts).toEqual([0, 130, 260, 390, 520, ...Array(25).fill(650)]);
    for (const row of rows) {
      const [strike, word] = words(row);
      expect(ms(strike!, '--ink-at')).toBe(300);
      expect(ms(word!, '--ink-at')).toBeGreaterThan(300);
      expect(ends([word!])).toBeLessThanOrEqual(701);
    }
    wait(1_500);
    expect(parts(page.box)).toEqual([]);
  });

  test('coins one by one: each row is written when its quote comes, the headline when all have come', () => {
    const { positions, unpriced, ...report } = wallet('0xe', 3);
    const coins = positions.map(({ coinType, symbol, amount, paperUsd }) => ({ coinType, symbol, amount, paperUsd }));
    const live = (sold: typeof positions, done = false) =>
      <Hand address="0xe" own={false} coins={coins} unpriced={unpriced} positions={sold} hand={done ? { ...report, positions, unpriced } : undefined} />;
    const page = mount(<Hand address="0xe" own={false} />);
    wait(1_300);
    page.show(live([]));
    expect(parts(page.box)).toEqual([]);                             // on paper everything is printed, the phrase stays
    page.show(live([positions[2]!]));
    expect(parts(page.box).map((el) => words(el).at(-1)!.textContent)).toEqual(['$40']);
    page.show(live([positions[2]!, positions[0]!]));
    expect(parts(page.box).map((el) => parseInt(el.vars['--ink-row']!, 10))).toEqual([130, 0]);
    wait(1_000);
    page.show(live(positions));
    page.show(live(positions, true));
    const [headline, last, ...more] = parts(page.box);
    expect([words(headline!).map((el) => el.dataset.ink).slice(0, 2), words(last!).at(-1)!.textContent, more]).toEqual([['strike', 'word'], '$40', []]);
  });

  test('another account on the same page: not for a moment do the sums of the first one stand under the address of the second', async () => {
    const [first, second] = ['a1', 'b2'].map((byte) => `0x${byte.repeat(32)}`) as [string, string];
    const reports = [wallet(first, 3), wallet(second, 5)];
    vi.stubGlobal('fetch', async (url: string) => Response.json(reports.find(({ address }) => url.includes(address))));
    const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((done) => immediate(done)); };
    /** What each commit has put on the page, before its effects run. */
    const seen: string[] = [], page = mount(null);
    const at = (address: string) => <Profiler id="wallet" onRender={() => { seen.push(page.box.textContent); }}><WalletScreen address={address} home /></Profiler>;
    page.show(at(first));
    await settle();
    expect(seen.at(-1)).toMatch(/0xa1a1…a1a1.*\$120 back/);
    page.show(at(second));
    await settle();
    expect(seen.at(-1)).toMatch(/0xb2b2…b2b2.*\$200 back/);
    expect(seen.filter((says) => says.includes('0xb2b2') && says.includes('$120'))).toEqual([]);
  });

  test('"Back" to a wallet: its last answer is on the first frame, so the page is as high as it was; any other visit asks again', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url);
      return Response.json({ ...wallet(new URLSearchParams(url.split('?')[1]).get('address')!, 3), stamp: { source: 'Sui GraphQL', at: new Date().toISOString() } });
    });
    const visit = async (address: string, how: 'push' | 'traverse') => {
      navigates(`/w/${address}`, how);
      asked.length = 0;
      const page = mount(<WalletScreen address={address} />), frame = page.box.textContent.includes('$120 back');
      for (let i = 0; i < 20; i++) await new Promise((done) => immediate(done));
      expect(page.box.textContent).toContain('$120 back');
      page.show(null);
      return [frame ? 'there' : 'awaited', asked.length];
    };
    const [first, second] = ['c3', 'd4'].map((byte) => `0x${byte.repeat(32)}`) as [string, string];
    expect(await visit(first, 'push')).toEqual(['awaited', 1]);
    expect(await visit(first, 'traverse')).toEqual(['there', 0]);
    expect(await visit(first, 'push')).toEqual(['awaited', 1]);
    expect(await visit(second, 'traverse')).toEqual(['awaited', 1]);
    wait(SCREEN_STALE_MS);
    expect(await visit(second, 'traverse')).toEqual(['awaited', 1]);
  });

  test('back on the tab: the table is in place at once; the amount changed: it is written', () => {
    mount(hand(wallet('0xb', 3)));
    expect(mount(hand(wallet('0xb', 3))).writing()).toBeUndefined();
    expect(mount(hand(wallet('0xb', 3, 40.1))).writing()).toBeUndefined();   // the screen shows the same $40 and $120
    expect(mount(hand(wallet('0xb', 3, 20))).writing()).toBe('on');
  });

  const lost = (kind: Diagnosis['kind'], day: number, costUsd: number): Diagnosis =>
    ({ kind, digest: `trade-${day}`, at: `2026-12-${day}T10:00:00Z`, symbol: 'LOFI', costUsd, estimate: false });
  const month = (address: string) => report(address, { diagnoses: [lost('fomo', 10, 420), lost('fomo', 20, 30), lost('tilt', 21, 12)] });
  const habits = (of?: WalletReport, days = 30) => <Habits report={of} days={days} own={false} />;
  /** Rows of the screen that the pen writes: the drawing with the amount of a mistake and its trades. The headline is not a row. */
  const lines = (box: El) => box.querySelectorAll('[data-writing]').filter((el) => !el.querySelector('.print-headline'));
  const written = (box: El) => lines(box).map((el) => [el.attrs['data-writing'], el.nodeName]);

  test('trades: the drawing of a mistake and the amount of each trade are written when their row gets on the screen, in up to 0.8 s', () => {
    const screen = observe();
    const page = mount(habits());
    const plain = () => page.box.querySelector('.unseen')!.childNodes.flatMap((el) => el.childNodes.slice(1).map((name) => name.childNodes[0]!.textContent));
    // The report is on its way: nothing is there that would have to move. Only a found mistake has a drawing.
    for (const name of ['.ti-mistake', '.unseen']) expect(page.box.querySelectorAll(name)).toEqual([]);
    expect(written(page.box)).toEqual([]);
    page.show(habits(month('0xc')));
    expect(page.box.querySelectorAll('.ti-mistake').map((el) => el.childNodes[0]!.childNodes.length)).toEqual([1, 1]);
    expect(plain()).toEqual(['Too big.', 'Overpaid pool.']);
    const [drawing, row] = ['DIV', 'TR'].map((name) => ['wait', name]);
    expect(written(page.box)).toEqual([drawing, row, row, drawing, row]);
    wait(60_000);
    const rows = lines(page.box);
    screen.seen(rows[0]!);
    screen.seen(rows[2]!);
    expect(written(page.box).map(([state]) => state)).toEqual(['on', 'wait', 'on', 'wait', 'wait']);
    expect(rows[0]!.querySelectorAll('[data-ink]').map((el) => el.dataset.ink)).toEqual(['ring', 'word']);
    expect(ends(rows[0]!.querySelectorAll('[data-ink]'))).toBeLessThanOrEqual(800);
    expect(rows[2]!.querySelectorAll('[data-ink]').map((el) => el.textContent)).toEqual(['$420']);
    wait(900);
    expect(written(page.box)).toHaveLength(3);
    // Back on the tab: what was written is in place, the rest still waits.
    expect(written(mount(habits(month('0xc'))).box)).toHaveLength(3);
  });

  test('another period: what changed is written, the rest stays', () => {
    const screen = observe();
    const page = mount(habits(month('0xd'), 7));
    for (const el of page.box.querySelectorAll('[data-writing]')) screen.seen(el);
    wait(900);
    expect(written(page.box)).toEqual([]);
    page.show(habits(month('0xd'), 30));
    // FOMO: the amount grew and a trade from December 10 was added. The previous trade and the other mistakes stay.
    const now = page.box.querySelectorAll('[data-writing]');
    expect(now.map((el) => el.querySelectorAll('[data-ink]').at(-1)!.textContent)).toEqual(['$462 lost to mistakes', '$450 lost', '$420']);
  });

  test('trades on their way: one phrase and one line until the report is there, then the pen writes the answer in the same place', () => {
    observe();
    const answer = { address: '0xaa', stamp: report('0xaa', {}).stamp };
    const at = (part: object, of?: WalletReport) => <Habits {...part} report={of} days={30} own={false} />;
    const page = mount(at({}));
    const [phrase] = page.box.querySelectorAll('.ti-busy'), [line] = page.box.querySelectorAll('.ti-progress');
    const words = () => page.box.querySelectorAll('[data-ink]').filter((el) => el.dataset.ink === 'word').map((el) => el.textContent).filter(Boolean);
    expect([page.writing(), words(), 'data-got' in line!.attrs]).toEqual(['on', ['reading the trades'], false]);
    wait(1_200);
    expect(page.writing()).toBeUndefined();
    // Parts of the answer lengthen the line, they write nothing.
    page.show(at({ coins: [], ...answer }));
    expect(page.writing()).toBeUndefined();
    expect(page.box.querySelectorAll('.ti-progress')).toEqual([line]);
    page.show(at({ coins: [], ...answer }, month('0xaa')));
    expect([page.writing(), words()]).toEqual(['on', ['$462 lost to mistakes', '$450 lost', '$30', '$420', '$12 lost', '$12']]);
    // It is erased where it stood.
    expect([page.box.querySelectorAll('.ti-busy'), page.box.querySelectorAll('.ti-progress'), 'data-got' in line!.attrs]).toEqual([[phrase], [line], true]);
  });

  test("log: ten trades are visible, the others are behind 'Show all'", () => {
    observe();
    const trades = Array.from({ length: 12 }, (_, i) =>
      ({ digest: `trade-${i}`, at: `2026-12-${22 - i}T10:00:00Z`, symbol: 'LOFI', side: 'sell' as const, usd: 100 + i }));
    const sums = (box: El) => box.querySelector('.journal')!.querySelectorAll('.ti-log-print').map((el) => el.textContent);
    const { box } = mount(habits(report('0xf', { trades })));
    expect(sums(box)).toEqual(trades.slice(0, 10).map(({ usd }) => `$${usd}`));
    press(box, 'Show all 12 trades');
    expect(sums(box)).toEqual(trades.map(({ usd }) => `$${usd}`));
    press(box, 'Show fewer');
    expect(sums(box)).toHaveLength(10);
    expect(mount(habits(report('0xf', { trades: trades.slice(0, 10) }))).box.textContent).not.toContain('Show all');
  });

  test('reduced motion: the table and the trades are ready at once', () => {
    observe();
    tab.reduced = true;
    expect(mount(hand(wallet('0xe', 30))).writing()).toBeUndefined();
    expect(mount(habits(month('0xe'))).writing()).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });
});
