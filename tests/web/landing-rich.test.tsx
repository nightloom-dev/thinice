// The numbers come from the wallet.json recording because it gets overwritten.
import { readFileSync, statSync } from 'node:fs';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Rich } from '../../components/landing/rich';
import wallet from '../../components/landing/wallet.json';
import { backText, lossLevel, usd, usdSmall } from '../../components/ink/pen.ts';
import { EXAMPLES } from '../../components/smart-input';
import { Hand } from '../../components/wallet/hand';
import type { WalletReport } from '../../src/contracts';
import { browser, El } from './dom.ts';
import { fontWidth } from './font.ts';
import { gluedText, text } from './text.ts';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock('../../components/swap', () => ({ useAccount: () => undefined, Connect: () => null }));

const page = html(<Rich />);
const inside = (markup: string, pattern: RegExp) => gluedText(markup.match(pattern)![1]!);
/**
 * Segments of the bar as the page draws them. `left` is where the hatching starts, in percent of the segment;
 * `first` is which part of it the first stage draws.
 */
const barOf = (markup: string) => [...markup.matchAll(/<li( class="is-thin")? style="flex-grow:([\d.]+)"><span class="print-event">(.*?)<\/span>(?:<svg class="hatch" style="left:([\d.]+)%;width:([\d.]+)%;--first:([\d.]+)")?/g)]
  .map(([, thin, grow, symbol, left, width, first]) => ({ thin: !!thin, grow: Number(grow), symbol: symbol!, left: left && Number(left), width: width && Number(width), first: first && Number(first) }));
const bar = barOf(page);
interface Coin { symbol: string; paperUsd: number; handUsd: number; lastUsd?: number; atMost?: boolean }
const coins: Coin[] = wallet.positions;
const thin = coins.filter(({ paperUsd }) => paperUsd / wallet.paperUsd < 1 / 100);
const wide = coins.slice(0, -thin.length);
/** The amount in pen and the caption under it, with spaces as a person hears them. */
const written = (markup: string) => markup.match(/<p class="ti-pen[^>]*>(<span>.*?<\/small>)/)![1]!.replace('<small>', ' ').replace(/<[^>]+>/g, '');
const last = `${backText(wallet.lastUsd, wallet.atMost)} if you sell last`;

test("the amounts are the same as 'In hand now' shows for this recording", () => {
  const report: WalletReport = {
    ...wallet, stamp: wallet.stamp as WalletReport['stamp'], positions: wallet.positions.map(({ coinType, symbol, paperUsd, handUsd }) => ({ coinType, symbol, paperUsd, handUsd, amount: '1', note: null })),
    unpriced: Array.from({ length: wallet.unpriced }, (_, i) => ({ coinType: `0x${i}::a::A`, symbol: 'A', amount: '1' })),
    diagnoses: [], mistakesUsd: 0, thinIceNotMeasured: 0, pricesMissing: 0,
  };
  const hand = html(<Hand report={report} own />), [, says] = hand.match(/<h1[^>]*>(.*?)<\/h1>/s)!;
  const paper = inside(page, /<p class="paper">(.*?)<\/p>/), spoken = inside(page, /<p class="ti-sr">(.*?)<\/p>/);
  expect(text(says!)).toBe(`Your wallet shows ${paper} ${spoken.match(/If you sell first, (.*?) comes back/)![1]} back`);
  // And the same stroke.
  const stroke = (markup: string) => markup.match(/<svg class="ti-mark"[^>]* data-how="([^"]+)"/)![1];
  expect(stroke(page.slice(page.indexOf('class="paper"')))).toBe(stroke(says!));
  // By coin: for the screen reader on the landing page and in the table rows.
  const rows = [...hand.matchAll(/<tr><th scope="row">.*?<\/tr>/gs)].map(([row]) => text(row));
  wide.forEach((coin, i) => {
    expect(rows[i]).toContain(`${usd(coin.paperUsd)} ${usd(coin.handUsd)}`);
    expect(spoken).toContain(`${coin.symbol} pays ${usd(coin.handUsd)} of ${usd(coin.paperUsd)}`);
  });
});

test('the bar is to scale: segment shares are value shares, small coins are one segment at the end', () => {
  expect(thin.length).toBeGreaterThan(1);
  expect(bar.map(({ symbol }) => symbol)).toEqual([...wide.map(({ symbol }) => symbol), `${thin.length} more`]);
  const all = bar.reduce((sum, { grow }) => sum + grow, 0), sum = (of: 'paperUsd' | 'handUsd') => thin.reduce((total, coin) => total + coin[of], 0);
  wide.forEach(({ paperUsd }, i) => expect(bar[i]!.grow / all).toBeCloseTo(paperUsd / wallet.paperUsd, 6));
  expect(bar.at(-1)!.grow / all).toBeCloseTo(sum('paperUsd') / wallet.paperUsd, 6);
  expect(bar.map((coin) => coin.thin)).toEqual([...wide.map(() => false), true]);
  expect(text(page)).toContain(`${thin.length} more pays ${usdSmall(sum('handUsd'))} of ${usdSmall(sum('paperUsd'))}.`);
});

test("the screen reader names both amounts, and the second one for every coin, with the word 'under' for a bound", () => {
  const spoken = inside(page, /<p class="ti-sr">(.*?)<\/p>/);
  expect(spoken).toContain(`${usd(wallet.paperUsd)} on paper. If you sell first, ${usd(wallet.handUsd)} comes back: `);
  expect(spoken).toContain(`. If you sell last, ${backText(wallet.lastUsd, wallet.atMost)} comes back: `);
  const after = spoken.slice(spoken.indexOf('If you sell last'));
  expect(wide.some(({ atMost }) => atMost)).toBe(true);
  for (const { symbol, lastUsd, atMost } of wide) expect(after).toContain(`${symbol} pays ${atMost ? `under ${usd(lastUsd!)}` : usdSmall(lastUsd!)}`);
});

test("hatched on the right is what does not come back when you sell last; the first stage draws the loss of 'first'", () => {
  const losing = wide.filter(({ paperUsd, lastUsd }) => lossLevel(paperUsd, lastUsd!) !== 'solid');
  expect(losing.length).toBeGreaterThan(2);
  expect(bar.filter(({ left }) => left !== undefined).map(({ symbol }) => symbol)).toEqual(losing.map(({ symbol }) => symbol));
  for (const { symbol, handUsd, lastUsd, paperUsd } of losing) {
    const { left, width, first } = bar.find((coin) => coin.symbol === symbol)!;
    expect(left).toBeCloseTo((lastUsd! / paperUsd) * 100, 6);
    expect(Number(left) + Number(width)).toBeCloseTo(100, 6);
    expect(lossLevel(paperUsd, handUsd)).not.toBe('solid');
    expect(Number(first) * Number(width)).toBeCloseTo((1 - handUsd / paperUsd) * 100, 6);
  }
});

test("another recording: a coin holds until others sell, so only the second stage hatches it; without a bound there is no 'under'", async () => {
  vi.resetModules();
  vi.doMock('../../components/landing/wallet.json', () => ({ default: {
    ...wallet, paperUsd: 300, handUsd: 270, lastUsd: 180, atMost: false,
    positions: [
      { symbol: 'KEEPS', paperUsd: 100, handUsd: 99, lastUsd: 40 },
      { symbol: 'ALONE', paperUsd: 100, handUsd: 72, lastUsd: 72 },
      { symbol: 'HOLDS', paperUsd: 100, handUsd: 99, lastUsd: 98 },
    ],
  } }));
  const { Rich: Other } = await import('../../components/landing/rich');
  vi.doUnmock('../../components/landing/wallet.json');
  const other = html(<Other />);
  expect(barOf(other).map(({ symbol, left, first }) => [symbol, left, first])).toEqual([['KEEPS', 40, 0], ['ALONE', 72, 1], ['HOLDS', undefined, undefined]]);
  expect(written(other)).toBe('$180 if you sell last');
  expect(text(other)).not.toContain('under');
});

test("without a script everything is visible: the 'last' amount, no pen state and no hidden hatching", () => {
  expect(written(page)).toBe(last);
  expect(page).not.toMatch(/data-both|data-writing|--hatched/);
  const css = readFileSync('components/landing/rich.css', 'utf8');
  expect(new Set(css.match(/var\(--hatched[^)]*\)/g))).toEqual(new Set(['var(--hatched, 2)']));
  expect(css).toMatch(/@media screen and \(prefers-reduced-motion: no-preference\) \{\s*\.hatch \{\s*--shown: .*--hatched.*\s*clip-path: .*--shown/);
  expect(css).not.toMatch(/visibility|opacity|@keyframes|transition/);
});

test("recording: the wallet from the 'A wallet' example, the total is the sum of the coins, up to 10 KB", () => {
  expect(wallet.address).toBe(EXAMPLES.find(([what]) => what === 'A wallet')![1]);
  expect(readFileSync('components/landing/record.mjs', 'utf8')).toContain(`'${wallet.address}'`);
  for (const of of ['paperUsd', 'handUsd'] as const) expect(wallet.positions.reduce((sum, coin) => sum + coin[of], 0)).toBeCloseTo(wallet[of], 4);
  // Every coin that the bar draws separately has a second amount, and no other coin does: the script has the same
  // boundary as rich.tsx.
  expect(coins.filter(({ lastUsd }) => lastUsd !== undefined)).toEqual(wide);
  for (const { lastUsd, handUsd, symbol } of wide) expect(lastUsd, symbol).toBeLessThanOrEqual(handUsd);
  expect(coins.reduce((sum, { lastUsd, handUsd }) => sum + (lastUsd ?? handUsd), 0)).toBeCloseTo(wallet.lastUsd, 4);
  expect(wallet.atMost).toBe(wide.some(({ atMost }) => atMost));
  expect(statSync('components/landing/wallet.json').size).toBeLessThan(10_000);
});

test('coin captions fit: in a row above their segment, in a column to the right of the bar', () => {
  // The boldest print is wider than the real 700, which gives a margin.
  const print = fontWidth('public/fonts/besley-800.ttf');
  for (const vw of [901, 1000, 1200, 1440, 1920]) {
    const size = Math.min(24, Math.max(15, vw * 0.015)), across = vw - 2 * Math.max(20, Math.min(vw * 0.0333, 48));
    // The last coin of the row has enough space: small coins have no caption above them.
    for (const { symbol, paperUsd } of wide.slice(0, -1)) expect(print(symbol) * size, `${symbol}, ${vw} px`).toBeLessThan((across * paperUsd) / wallet.paperUsd);
  }
  for (const { symbol } of bar) expect(print(symbol) * 17 + 12, symbol).toBeLessThan(128);
});

test('the amount in pen fits at all three stages: in its own line on a phone, next to the paper amount on a wide screen', () => {
  const pen = fontWidth('public/fonts/nanum-pen.ttf'), print = fontWidth('public/fonts/besley-800.ttf');
  // The widest moment is the start of the second stage: "under" is already there and the amount is still the first
  // one. The caption is 3.6em of its own size, the margin is .22em.
  const wide = (size: number) => (pen(usd(wallet.handUsd)) + 0.22 + 0.36 * (pen('under ') + 3.6)) * size;
  const phone = Number(readFileSync('components/landing/rich.css', 'utf8').match(/font-size: min\(([\d.]+)vw, 130px\)/)![1]) / 100;
  for (const vw of [320, 375, 414, 700, 900]) expect(wide(Math.min(vw * phone, 130)), `${vw} px`).toBeLessThanOrEqual(vw - 40);
  for (const vw of [901, 1000, 1200, 1440, 1920]) {
    const across = vw - 2 * Math.max(20, Math.min(vw * 0.0333, 48));
    expect(wide(Math.max(92, Math.min(vw * 0.135, 200))) + 40 + print(usd(wallet.paperUsd)) * Math.min(vw * 0.056, 84), `${vw} px`).toBeLessThan(across);
  }
});

const tab = browser();
let events: EventTarget, scrollY = 0;
const opened: (() => void)[] = [];
beforeEach(() => {
  scrollY = 0;
  events = new EventTarget();
  Object.assign(window, { addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events) });
  vi.stubGlobal('requestAnimationFrame', (draw: FrameRequestCallback) => setTimeout(() => draw(performance.now()), 16));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  // An 800 px window. Every block is 200 high and lies at 2000 px of the page: hatching starts at 1380 px of scroll
  // and ends at 1580. The bottom of all of them is the bottom of the amount under the bar, 2400 px, so the second
  // stage runs from 1680 px to 1800.
  vi.spyOn(El.prototype, 'getBoundingClientRect').mockImplementation(() => ({ top: 2000 - scrollY, height: 200, bottom: 2400 - scrollY }));
  Object.defineProperty(El.prototype, 'offsetHeight', { configurable: true, get: () => 800 });
});
afterEach(() => {
  for (const close of opened.splice(0)) close();
  vi.restoreAllMocks();
});
const wait = (ms: number) => flushSync(() => { vi.advanceTimersByTime(ms); });
function open(from = 0) {
  scrollY = from;
  const box = tab.doc.createElement('div'), root = createRoot(box as unknown as Element);
  flushSync(() => root.render(<Rich />));
  opened.push(() => flushSync(() => root.unmount()));
  wait(16);
  return {
    hatched: () => box.querySelector('.bar')!.vars['--hatched'],
    sum: () => box.querySelector('.rich-sum')!.attrs['data-both'],
    says: () => box.querySelector('.rich-sum')!.querySelector('.ti-pen')!.childNodes.map((part) => part.textContent).join(' '),
    scrollTo: (to: number, ms = 1000) => {
      scrollY = to;
      events.dispatchEvent(new Event('scroll'));
      wait(ms);
    },
  };
}

test('scrolling draws the hatching: down it follows the movement, back it erases; Both writes and erases the amount', () => {
  const { hatched, sum, scrollTo } = open();
  expect([Number(hatched()), sum()]).toEqual([0, 'off']);
  scrollTo(1380);
  expect(Number(hatched())).toBe(0);
  scrollTo(1480);
  expect(Number(hatched())).toBe(0.5);
  scrollTo(1580);
  expect([Number(hatched()), sum()]).toEqual([1, 'on']);
  scrollTo(1430);
  expect(Number(hatched())).toBe(0.25);
  scrollTo(0);
  expect([Number(hatched()), sum()]).toEqual([0, 'off']);
});

test("second stage: the amount is fully visible, the hatching goes on to 'last', the amount shrinks and the caption changes; and back again", () => {
  const { hatched, says, scrollTo } = open();
  const first = `${usd(wallet.handUsd)} if you sell first`, middle = `${backText((wallet.handUsd + wallet.lastUsd) / 2, wallet.atMost)} if you sell later`;
  expect(says()).toBe(first);
  for (const [to, drawn, words] of [[1680, 1, first], [1740, 1.5, middle], [1800, 2, last], [2500, 2, last], [1740, 1.5, middle], [1600, 1, first]] as const) {
    scrollTo(to, 2000);
    expect([Number(hatched()), says()], `${to} px`).toEqual([drawn, words]);
  }
});

test('a scroll jerk: the pen is not faster than a hand, each stage takes 0.7 s', () => {
  const { hatched, says, scrollTo } = open();
  scrollTo(3000, 160);
  expect(Number(hatched())).toBeGreaterThan(0.1);
  expect(Number(hatched())).toBeLessThan(0.3);
  wait(700);
  expect(Number(hatched())).toBeGreaterThan(1.1);
  expect(Number(hatched())).toBeLessThan(1.3);
  expect(says()).toMatch(/if you sell later$/);
  wait(700);
  expect([Number(hatched()), says()]).toEqual([2, last]);
});

test('the page was opened below the section: already hatched, not drawn again', () => {
  const { hatched, says } = open(3000);
  expect([Number(hatched()), says()]).toEqual([2, last]);
});

test('prefers-reduced-motion: the result is visible at once and does not change with scrolling', () => {
  tab.reduced = true;
  const { hatched, sum, says, scrollTo } = open();
  for (const to of [0, 1480, 1740, 0]) {
    scrollTo(to);
    expect([hatched(), sum(), says()]).toEqual([undefined, undefined, last]);
  }
});
