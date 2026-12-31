import { readFileSync } from 'node:fs';
import type { ComponentProps, ReactElement } from 'react';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import type { Snapshot } from '../../components/demo';
import recorded from '../fixtures/web/screens.json';
import { Chart, WhatIfChart, type WhatIfChartProps } from '../../components/ink/chart.tsx';
import { start } from '../../components/ink/candles.ts';
import { Tabs } from '../../components/ink/forms.tsx';
import { penWidth } from '../../components/ink/marks.tsx';
import { placeNotes, type Note } from '../../components/ink/notes.ts';
import { sharePct, usd } from '../../components/ink/pen.ts';
import { TimeTags } from '../../components/ink/time.tsx';
import { events, inTurn, runScenario } from '../../components/token-screen/scenario.ts';
import type { Candle, ClusterReport, TokenResponse } from '../../src/contracts';
import { elements } from './elements';
import { text } from './text';

// Route responses recorded for LOFI on 2026-12-24, not the landing snapshot: the seller sizes below fit this pool.
const { token: bare, curve, clusters } = (recorded as unknown as Snapshot[])[0]!;
const amountUsd = 1000;
// The recording has no candles or addresses: these are made up, with a LOFI-like price.
const wave = (i: number) => 0.0047 * (1 + Math.sin(i / 5) / 20);
const candles: Candle[] = Array.from({ length: 96 }, (_, i) => ({
  at: new Date(Date.UTC(2026, 11, 19, 9 + i)).toISOString(),
  open: wave(i), high: wave(i) * 1.01, low: wave(i) * 0.98, close: wave(i + 1), volumeUsd: 100 + i,
}));
const token: TokenResponse = { ...bare, liquidity: { ...bare.liquidity, candles } };
const raw = (coins: number) => String(BigInt(coins) * 10n ** BigInt(token.rights.token.decimals!));
const linked = { ...clusters.clusters.find((c) => c.kind === 'linked')!, wallets: Array.from({ length: 390 }, (_, i) => `0xb${i}`) };
const report: ClusterReport = {
  ...clusters,
  clusters: [{ ...linked, id: 'linked-1', tokens: raw(3_000_000) }, { ...linked, id: 'creator-2', kind: 'creator', tokens: raw(500_000) }],
  largestHolder: { address: '0xa11', tokens: raw(1_200_000), supplyPct: 0.12 },
};
const [mint, freeze, upgrade] = token.rights.checks;
const risky: TokenResponse = { ...token, rights: { ...token.rights, checks: [{ ...mint, status: 'danger' }, { ...freeze, status: 'warn' }, upgrade] } };
const list = events({ token: risky, report });
const share = sharePct(linked.supplyPct);

const chart = (at: Record<string, number> = {}, sellAt = 8, more: Partial<WhatIfChartProps> = {}) => ({
  liquidity: token.liquidity, curves: curve, events: list, at, sellAt,
  scenario: runScenario({ curves: curve, amountUsd, events: list, at, sellAt, quoted: () => undefined }), ...more,
});
const draw = (props: WhatIfChartProps, width = 1100) => html(<Chart {...props} width={width} />);
const own = { onMove: () => {}, onDrop: () => {} };
const EVERYTHING = { 'linked-1': 3, 'creator-2': 5, holder: 5, sui: 7, mint: 8, freeze: 10 };
const noCandles = { liquidity: { ...token.liquidity, candles: undefined } };

const label = (markup: string) => markup.match(/role="img" aria-label="([^"]*)"/)![1]!;
const cells = (markup: string) => [...markup.matchAll(/<tr><th scope="row">(.*?)<\/th><td>(.*?)<\/td><td>(.*?)<\/td><\/tr>/g)].map(([, time, what, price]) => ({ time, what, price }));
const paths = (markup: string, kind: string) => [...markup.matchAll(new RegExp(`<path class="${kind}" d="([^"]*)"`, 'g'))].map((m) => m[1]!);
/** The cross is two straight pen strokes, the ring has its own class. */
const crosses = (markup: string) => paths(markup, 'ti-stroke ti-stroke-pen').filter((d) => /^M\S+ \S+l30 30M/.test(d));
const rings = (markup: string) => paths(markup, 'ti-stroke ti-stroke-ring');
const notesOf = (markup: string) => [...markup.matchAll(/<p class="[^"]*ti-chart-note" style="left:([\d.]+)px;top:([\d.]+)px;font-size:(\d+)px"[^>]*>(.*?)<\/p>/gs)].map(([, left, top, size, inner]) => {
  const words = inner!.replace(/<[^>]+>/g, '');
  return { words, left: Number(left), top: Number(top), w: penWidth(words, Number(size)), h: words.split('\n').length * Number(size) * 0.8 };
});

describe("'what if' chart", () => {
  test('the server renders without errors: no NaN or undefined at any width', () => {
    for (const props of [chart(), chart(EVERYTHING, 9, own), chart({}, 11, { holding: true }), chart({}, 0), chart({}, 8, { scenario: undefined, curves: undefined }), {}]) {
      expect(html(<WhatIfChart {...props} />)).not.toMatch(/NaN|Infinity|undefined/);
      for (const width of [335, 760, 1100]) expect(draw(props, width)).not.toMatch(/NaN|Infinity|undefined/);
    }
  });

  test('aria-label, captions and the table give the same amounts and prices', () => {
    const props = chart({ 'linked-1': 4 }, 8);
    const { frames, exitUsd } = props.scenario!;
    const { p0, price } = start(token.liquidity.candles);
    const markup = draw(props);
    const [before, after] = [price(p0 * frames[4]!.price!), price(p0 * frames[8]!.price!)];
    expect(label(markup)).toContain(`${price(p0)} now`);
    expect(label(markup)).toContain(`After 10 h: ${list[0]!.title} ${share} of supply, price ${before}`);
    expect(label(markup)).toContain(`After 18 h: you sell, ${usd(exitUsd!)}, price ${after}`);
    expect(notesOf(markup).map((n) => n.words)).toContain(`you sell, ${usd(exitUsd!)}`);
    expect(cells(markup)).toHaveLength(12);
    expect(cells(markup)[4]).toEqual({ time: '10 h', what: `${list[0]!.title} ${share} of supply`, price: before });
    expect(cells(markup)[8]).toEqual({ time: '18 h', what: `you sell, ${usd(exitUsd!)}`, price: after });
    expect(rings(markup)).toHaveLength(1);
    expect(crosses(markup)).toHaveLength(0);
  });

  test('there is a buy only when no coins are held yet', () => {
    expect(notesOf(draw(chart())).map((n) => n.words)).toContain('you buy');
    expect(text(draw(chart({}, 8, { holding: true })))).not.toContain('you buy');
  });

  test.each([335, 1100])('callouts do not overlap and do not go outside the chart: %i px', (width) => {
    for (const at of [{}, { 'linked-1': 4 }, { 'linked-1': 4, 'creator-2': 4, holder: 4 }, EVERYTHING] as Record<string, number>[]) {
      for (const sellAt of [0, 4, 8, 11]) {
        for (const mode of [{}, own]) {
          const notes = notesOf(draw(chart(at, sellAt, mode), width));
          expect(notes[0]!.words).toMatch(/^you (sell|can’t sell)/);   // your own sale is always captioned
          for (const [i, a] of notes.entries()) {
            expect(a.left).toBeGreaterThan(0);
            expect(a.left + a.w).toBeLessThanOrEqual(width);
            for (const b of notes.slice(i + 1)) {
              expect(a.left + a.w <= b.left || b.left + b.w <= a.left || a.top + a.h <= b.top || b.top + b.h <= a.top, `${a.words} / ${b.words}`).toBe(true);
            }
          }
        }
      }
    }
  });

  test('when tight, second lines go away, not events; why selling is impossible is visible right after your own sale', () => {
    const roomy = notesOf(draw(chart({ 'linked-1': 4 }))).map((n) => n.words);
    expect(roomy).toContainEqual(expect.stringMatching(new RegExp(`^${share} of supply sells\nprice -\\d+%$`)));
    for (const sellAt of [4, 8, 11]) {
      const crowded = notesOf(draw(chart(EVERYTHING, sellAt, own))).map((n) => n.words);
      // Your sale, six events, a buy: if even one caption is gone, nobody has second lines any more.
      if (crowded.length < 8) expect(crowded.join()).not.toContain('price');
      if (sellAt === 11) expect(crowded.slice(0, 2)).toEqual(['you can’t sell', 'sales blocked']);
    }
    // A ban after your sale does not affect it: it has its own place in time.
    expect(notesOf(draw(chart({ 'linked-1': 2, freeze: 10 }, 8)))[1]!.words).toContain(`${share} of supply sells`);
  });

  test('on a phone the break also says how much the price fell, next to the candles', () => {
    const markup = draw(chart({ 'linked-1': 4 }), 335);
    expect(paths(markup, 'ti-candle').join('')).not.toBe('');
    expect(notesOf(markup).map((n) => n.words)).toContainEqual(expect.stringMatching(new RegExp(`^${share} of supply sells\nprice -\\d+%$`)));
  });

  test.each([335, 1100])('no share: every seller has a name and a verb in the right number, with and without a second line: %i px', (width) => {
    const sale = (id: string, title: string, pen: string) => ({ ...list[0]!, id, title, pen, share: undefined });
    const sellers = [
      [sale('linked-1', '390 linked wallets sell', '390 linked wallets'), 'sell'], [sale('creator-2', 'The creator’s 10 wallets sell', 'the creator’s 10 wallets'), 'sell'],
      [sale('creator-2', 'The creator sells', 'the creator'), 'sells'], [sale('holder', 'The largest holder sells', 'the largest holder'), 'sells'],
      [sale('holder', 'The largest among analysed wallets sells', 'largest among analysed'), 'sells'], [sale('supply-1', '1% of supply sells', '1% of supply'), 'sells'],
    ] as const;
    for (const [event, verb] of sellers) {
      // You sell together with the seller: the seller has no price of its own and no second line either.
      for (const [step, words] of [[4, new RegExp(`^${event.pen} ${verb} price -\\d+%$`)], [8, new RegExp(`^${event.pen} ${verb}$`)]] as const) {
        const at = { [event.id]: step };
        const scenario = runScenario({ curves: curve, amountUsd, events: [event], at, sellAt: 8, quoted: () => undefined });
        const said = notesOf(draw(chart(at, 8, { events: [event], scenario }), width)).map((n) => n.words.replaceAll('\n', ' '));
        expect(said).toContainEqual(expect.stringMatching(words));
      }
    }
    // Several sellers: the verb pushes nobody out, a tight caption wraps.
    const crowd = notesOf(draw(chart({ 'linked-1': 4, 'creator-2': 7 }, 11), width)).map((n) => n.words.replaceAll('\n', ' '));
    for (const who of ['linked wallets', 'creator’s 390 wallets']) expect(crowd).toContainEqual(expect.stringMatching(new RegExp(`^${who} sell ${share}`)));
    // Minting is not a sale: it has its own verb.
    expect(notesOf(draw(chart({ mint: 4 }), width)).map((n) => n.words).join()).not.toMatch(/mints 1%\s+sell/);
  });

  test.each([335, 1120])('two groups with the same number of wallets are both captioned, also when the check is incomplete: %i px', (width) => {
    const wallets = linked.wallets.slice(0, 30);
    for (const [status, found] of [['ok', ''], ['unknown', 'found ']] as const) {
      const twins = events({ report: {
        ...clusters, check: { ...clusters.check, status }, clusters: ['a', 'b'].map((id) => ({ ...linked, id, wallets })), largestHolder: null,
      }, token });
      for (const sellAt of [8, 11]) {
        const at = inTurn(['a', 'b'], sellAt);
        const scenario = runScenario({ curves: curve, amountUsd, events: twins, at, sellAt, quoted: () => undefined });
        const markup = draw(chart(at, sellAt, { events: twins, scenario }), width);
        const said = notesOf(markup).map((n) => n.words.replaceAll('\n', ' '));
        for (const n of [1, 2]) {
          expect(said).toContainEqual(expect.stringMatching(new RegExp(`^${found}group ${n} sells ${share}( price |$)`)));
          expect(label(markup)).toMatch(new RegExp(`30 linked wallets${found && ' we found'} sell ${share} of supply \\(group ${n}\\)`));   // read aloud in full
        }
      }
    }
  });

  test('no caption without free space: it does not go on top of another one', () => {
    const note = (id: string): Note => ({ id, text: id, x: 10, y: 10, w: 90, h: 30, side: 'over' });
    const box = { x0: 0, x1: 100, y0: 0, y1: 100 };
    expect(placeNotes([note('a'), note('b'), note('c')], box, [], []).map((n) => n.id)).toEqual(['a', 'b']);
  });

  test("without candles there is no history: 'Not checked' on the left, percentages on the right", () => {
    const markup = draw(chart({ 'linked-1': 4 }, 8, noCandles));
    expect(paths(markup, 'ti-candle')).toEqual(['']);
    expect(paths(markup, 'ti-candle ti-candle-down')).toEqual(['']);
    expect(text(markup)).toContain('Price history: Not checked');
    expect(label(markup)).toContain('Price history: Not checked');
    expect(markup).not.toContain('Price history"');            // nothing to switch
    expect(markup).not.toContain(token.liquidity.stamp.source);
    for (const { price } of cells(markup)) expect(price).toMatch(/^[+−]?\d+\.\d%$/);
  });

  test("the answer is on its way: empty on the left; the source failed: 'Not checked'", () => {
    const waiting = draw(chart({ 'linked-1': 4 }, 8, { liquidity: undefined }));
    expect(text(waiting)).not.toContain('Price history');
    expect(label(waiting)).toMatch(/^What if\. After /);
    const refused = draw(chart({ 'linked-1': 4 }, 8, { liquidity: null }));
    expect(text(refused)).toContain('Price history: Not checked');
    expect(label(draw({}))).toBe('What if');
    expect(label(draw({ liquidity: null, scenario: null }))).toBe('What if. Price history: Not checked. The next 24 hours: Not checked');
  });

  test('nothing before the first candle: a young pool has fewer, and the tab says how many days there are', () => {
    const until = (candles: Candle[]) => ({ liquidity: { ...token.liquidity, candles, stamp: { ...token.liquidity.stamp, at: candles.at(-1)!.at } } });
    const bodies = (count: number) => paths(draw(chart({}, 8, until(candles.slice(-count)))), 'ti-candle(?: ti-candle-down)?').join('').split('M').length - 1;
    expect(bodies(1)).toBe(1);
    expect(bodies(3)).toBe(3);
    const hour = (i: number) => ({ ...candles[0]!, at: new Date(Date.UTC(2026, 0, 1, i)).toISOString() });
    const tabs = (hours: number, width = 1100) =>
      [...draw(chart({}, 8, until(Array.from({ length: hours }, (_, i) => hour(i)))), width).matchAll(/aria-pressed="\w+">(\d+ days)/g)].map((m) => m[1]);
    expect(tabs(40)).toEqual([]);
    expect(tabs(50)).toEqual([]);                             // 49 hours are the same two days, nothing to switch
    expect(tabs(74)).toEqual(['2 days', '3 days']);
    expect(tabs(100)).toEqual(['2 days', '4 days']);
    expect(tabs(168)).toEqual(['2 days', '7 days']);
    expect(tabs(400)).toEqual(['2 days', '7 days']);
    expect(tabs(400, 335)).toEqual([]);
  });

  test('selling is impossible: a cross and words instead of a ring and an amount', () => {
    const markup = draw(chart({ freeze: 3 }, 8));
    expect(crosses(markup)).toHaveLength(1);
    expect(rings(markup)).toHaveLength(0);
    expect(notesOf(markup)[0]!.words).toBe('you can’t sell');
    expect(label(markup)).toContain('After 18 h: you can’t sell');
    expect(text(markup)).not.toContain('you sell');
  });

  test('the trade is not sent: a cross at the price that blocked it, no scenario', () => {
    for (const price of [1.06, null]) {
      const markup = draw(chart({ 'linked-1': 4 }, 8, { notSent: { pen: 'price moved\nnot sent', price } }));
      expect(crosses(markup)).toHaveLength(1);
      expect(notesOf(markup).map((n) => n.words)).toEqual(['price moved\nnot sent']);
      expect(label(markup)).toContain('The trade was not sent: price moved not sent');
      expect(cells(markup)).toEqual([]);
      expect(markup).not.toMatch(/NaN|undefined/);
    }
  });

  test("the price is unknown: the line breaks off and the amount is 'Not checked'", () => {
    const props = chart({ 'linked-1': 4 }, 8, own);
    const scenario = { ...props.scenario!, exitUsd: null, soldBefore: NaN, frames: props.scenario!.frames.map((f) => (f.step < 4 ? f : { ...f, price: null })) };
    for (const frames of [scenario.frames, scenario.frames.map((f) => ({ ...f, price: null }))]) {
      const markup = draw({ ...props, scenario: { ...scenario, frames } });
      expect(markup).not.toMatch(/NaN|undefined/);
      expect(rings(markup)).toHaveLength(0);
      expect(notesOf(markup).map((n) => n.words.replaceAll('\n', ' ')).slice(0, 2)).toEqual(['you sell Not checked', `${share} of supply sells`]);   // it is visible who broke the line
      expect(label(markup)).toContain('you sell, Not checked, price Not checked');
      expect(cells(markup)[8]!.price).toBe('Not checked');
      expect(markup).not.toMatch(/you sell, \$/);
    }
  });

  test('pool depth: from 1000 px and only below the current price; what sellers took is hatched', () => {
    expect(text(draw(chart(), 999))).not.toContain('Money in the pool');
    expect(text(draw(chart(), 1000))).toContain('Money in the pool');
    const hatches = (at: Record<string, number>) => paths(draw(chart(at, 8)), 'ti-stroke ti-stroke-hatch').filter((d) => /^M\d+ [\d.]+L110\d /.test(d)).length;
    expect(hatches({})).toBe(0);
    expect(hatches({ 'linked-1': 4 })).toBe(1);
    expect(hatches({ 'linked-1': 9 })).toBe(0);                // they sold after you
  });

  test('the amount from the exact quote is at the sale; no sources or explanations under the chart', () => {
    const stamp = { source: 'Exact quote', at: '2026-01-02T03:04:00.000Z' };
    const quoted = runScenario({ curves: curve, amountUsd, events: list, at: {}, sellAt: 8, quoted: () => ({ usd: 777, stamp }) });
    const page = text(draw(chart({}, 8, { scenario: quoted })));
    expect(page).toContain('you sell, $777');
    expect(page).not.toMatch(/Exact quote|UTC|forecast/);
  });

  test('a number tells identical groups on the tags apart', () => {
    const twins = [1, 3].map((n) => ({ ...list[0]!, id: `linked-${n}`, pen: `${linked.wallets.length} linked wallets, group ${n}` }));
    const at = { 'linked-1': 2, 'linked-3': 6 };
    const props = { ...own, events: twins, scenario: runScenario({ curves: curve, amountUsd, events: twins, at, sellAt: 8, quoted: () => undefined }) };
    const tags = elements(() => Chart({ ...chart(at, 8, props), width: 1100 })).find((e) => e.type === TimeTags)!.props as unknown as ComponentProps<typeof TimeTags>;
    expect(tags.tags.map((t) => t.label)).toEqual(['group 1', 'group 3', 'You sell']);
  });

  test('own scenario: a tag moves an event and your own sale, your own sale cannot be removed', () => {
    const [onMove, onDrop] = [vi.fn(), vi.fn()];
    const props = chart({ 'linked-1': 3, 'creator-2': 5 }, 8, { onMove, onDrop });
    const inside = elements(() => Chart({ ...props, width: 1100 })) as ReactElement[];
    const tags = inside.find((e) => e.type === TimeTags)!.props as ComponentProps<typeof TimeTags>;
    const buttons = elements(() => TimeTags(tags));
    const press = (name: string, key: string) => buttons.find((e) => e.props['aria-label'] === name)!
      .props.onKeyDown!({ key, preventDefault: () => {} } as Parameters<NonNullable<ComponentProps<'button'>['onKeyDown']>>[0]);
    press(`When: ${list[0]!.title}`, 'ArrowRight');
    press('When you sell', 'ArrowLeft');
    expect(onMove.mock.calls).toEqual([['linked-1', 4], ['sell', 7]]);
    expect(buttons.filter((e) => String(e.props['aria-label']).startsWith('Remove'))).toHaveLength(2);
    press('When you sell', 'Delete');
    expect(onDrop).not.toHaveBeenCalled();
    expect(draw(chart({ 'linked-1': 3 }))).not.toContain('role="slider"');   // a ready outcome is only for viewing
  });

  test.each([335, 1100])('own scenario: before the curve answers, with the answer and after a refused trade the chart has the same height: %i px', (width) => {
    const height = (props: WhatIfChartProps) => Number(draw(props, width).match(/^<div class="ti-chart[^"]*" style="height:(\d+)px"/)![1]);
    const notSent = { pen: 'price moved\nnot sent', price: 1.06 };
    for (const at of [{}, { 'linked-1': 4 }, EVERYTHING] as Record<string, number>[]) {
      const ready = height(chart(at, 8, own));
      expect(height(chart(at, 8, { ...own, scenario: undefined, curves: undefined, events: undefined }))).toBe(ready);
      expect(height(chart(at, 8, { ...own, notSent }))).toBe(ready);
      expect(ready).toBeGreaterThan(height(chart(at, 8)));     // a ready outcome has no tags and no space for them
    }
  });

  test('the tab changes how much history is visible', () => {
    const props = { ...chart(), width: 1100 };
    const tabs = (elements(() => Chart(props)) as ReactElement[]).find((e) => e.type === Tabs)?.props as ComponentProps<typeof Tabs> | undefined;
    expect(tabs?.value).toBe('short');
    expect(tabs?.items.map((i) => i.id)).toEqual(['short', 'long']);
  });

  // jsdom does not know line widths: CSS does the wrapping, the candle coordinates keep the space for the second
  // line.
  test.each([720, 744, 1100, 1200])('tabs do not fit next to the price: a second line, and the candles start below it: %i px', (width) => {
    for (const props of [chart(), chart({ 'linked-1': 4 }), chart(EVERYTHING, 11, own)]) {
      const markup = draw(props, width);
      expect(markup).toMatch(/<div class="ti-chart-head" style="width:[\d.]+px"><p>.*?<\/p><div class="ti-chart-tools">/);
      const tops = paths(markup, 'ti-candle(?: ti-candle-down)?').flatMap((d) => [...d.matchAll(/M\S+ ([\d.]+)/g)].map((m) => Number(m[1])));
      expect(Math.min(...tops)).toBeGreaterThan(60);   // a 22 px price line and 30 px tabs
    }
    const css = readFileSync('components/ink/system.css', 'utf8');
    expect(css).toMatch(/\.ti-chart-head \{[^}]*flex-wrap: wrap;/);
    expect(css).toMatch(/\.ti-chart-head > p \{[^}]*white-space: nowrap;/);
  });
});
