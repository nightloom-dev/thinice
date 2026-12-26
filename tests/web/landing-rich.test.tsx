// «You’re rich, on paper» на лендинге. Числа берём из записи wallet.json: её перезаписывают.
import { readFileSync, statSync } from 'node:fs';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import HomePage from '../../app/page';
import { Rich } from '../../components/landing/rich';
import wallet from '../../components/landing/wallet.json';
import { lossLevel, usd, usdSmall } from '../../components/ink/pen.ts';
import { EXAMPLES } from '../../components/smart-input';
import { day } from '../../components/ui';
import { Hand } from '../../components/wallet/hand';
import type { WalletReport } from '../../src/contracts';
import { browser, El } from './dom.ts';
import { fontWidth } from './font.ts';
import { gluedText, text } from './text.ts';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock('../../components/swap', () => ({ useAccount: () => undefined, Connect: () => null }));

const page = html(<Rich />);
const inside = (markup: string, pattern: RegExp) => gluedText(markup.match(pattern)![1]!);
/** Отрезки полосы, как их рисует страница. `left` — где начинается штриховка, в процентах отрезка. */
const bar = [...page.matchAll(/<li( class="is-thin")? style="flex-grow:([\d.]+)"><span class="print-event">(.*?)<\/span>(?:<svg class="hatch" style="left:([\d.]+)%;width:([\d.]+)%")?/g)]
  .map(([, thin, grow, symbol, left, width]) => ({ thin: !!thin, grow: Number(grow), symbol: symbol!, left: left && Number(left), width: width && Number(width) }));
const thin = wallet.positions.filter(({ paperUsd }) => paperUsd / wallet.paperUsd < 1 / 100);
const wide = wallet.positions.slice(0, -thin.length);

test('суммы — те же, что показывает «In hand now» на этой записи', () => {
  const report: WalletReport = {
    ...wallet, stamp: wallet.stamp as WalletReport['stamp'], positions: wallet.positions.map((coin) => ({ ...coin, amount: '1', note: null })),
    unpriced: Array.from({ length: wallet.unpriced }, (_, i) => ({ coinType: `0x${i}::a::A`, symbol: 'A', amount: '1' })),
    diagnoses: [], mistakesUsd: 0, thinIceNotMeasured: 0, pricesMissing: 0,
  };
  const hand = html(<Hand report={report} own />), [, says] = hand.match(/<h1[^>]*>(.*?)<\/h1>/s)!;
  const paper = inside(page, /<p class="paper">(.*?)<\/p>/), back = inside(page, /<p class="ti-pen[^>]*><span>(.*?)<\/span><small>/);
  expect(text(says!)).toBe(`Your wallet shows ${paper} ${back} back`);
  // И штрих тот же.
  const stroke = (markup: string) => markup.match(/<path class="ti-stroke" d="([^"]+)"/)![1];
  expect(stroke(page.slice(page.indexOf('class="paper"')))).toBe(stroke(says!));
  // По монетам: у диктора на лендинге и в строках таблицы.
  const spoken = inside(page, /<p class="ti-sr">(.*?)<\/p>/);
  const rows = [...hand.matchAll(/<tr><th scope="row">.*?<\/tr>/gs)].map(([row]) => text(row));
  wide.forEach((coin, i) => {
    expect(rows[i]).toContain(`${usd(coin.paperUsd)} ${usd(coin.handUsd)}`);
    expect(spoken).toContain(`${coin.symbol} pays ${usd(coin.handUsd)} of ${usd(coin.paperUsd)}`);
  });
});

test('полоса в масштабе: доли отрезков — доли стоимости, мелочь — одним отрезком в конце', () => {
  expect(thin.length).toBeGreaterThan(1);
  expect(bar.map(({ symbol }) => symbol)).toEqual([...wide.map(({ symbol }) => symbol), `${thin.length} more`]);
  const all = bar.reduce((sum, { grow }) => sum + grow, 0), sum = (of: 'paperUsd' | 'handUsd') => thin.reduce((total, coin) => total + coin[of], 0);
  wide.forEach(({ paperUsd }, i) => expect(bar[i]!.grow / all).toBeCloseTo(paperUsd / wallet.paperUsd, 6));
  expect(bar.at(-1)!.grow / all).toBeCloseTo(sum('paperUsd') / wallet.paperUsd, 6);
  expect(bar.map((coin) => coin.thin)).toEqual([...wide.map(() => false), true]);
  expect(text(page)).toContain(`${thin.length} more pays ${usdSmall(sum('handUsd'))} of ${usdSmall(sum('paperUsd'))}.`);
});

test('заштриховано справа то, что не вернётся, и только у монет, которые не держат', () => {
  const losing = wide.filter(({ paperUsd, handUsd }) => lossLevel(paperUsd, handUsd) !== 'solid');
  expect(losing.length).toBeGreaterThan(2);
  expect(bar.filter(({ left }) => left !== undefined).map(({ symbol }) => symbol)).toEqual(losing.map(({ symbol }) => symbol));
  for (const { symbol, handUsd, paperUsd } of losing) {
    const { left, width } = bar.find((coin) => coin.symbol === symbol)!;
    expect(left).toBeCloseTo((handUsd / paperUsd) * 100, 6);
    expect(Number(left) + Number(width)).toBeCloseTo(100, 6);
  }
});

test('без скрипта видно всё: ни состояния пера, ни спрятанной штриховки', () => {
  expect(page).not.toMatch(/data-both|data-writing|--hatched/);
  const css = readFileSync('components/landing/rich.css', 'utf8');
  expect(css.match(/var\(--hatched[^)]*\)/g)).toEqual(['var(--hatched, 1)']);
  expect(css).toMatch(/@media screen and \(prefers-reduced-motion: no-preference\) \{\s*\.hatch \{ clip-path: .*--hatched/);
  expect(css).not.toMatch(/visibility|opacity|@keyframes|transition/);
});

test('дата записи — на странице, рядом с тем, чего в суммах нет', () => {
  expect(text(html(<HomePage />))).toContain(`A real wallet on ${day(wallet.stamp.at)}. Not counted: LP positions, staking, lending and ${wallet.unpriced} coins with no price`);
});

test('запись: кошелёк из примера «A wallet», итог — сумма монет, до 10 КБ', () => {
  expect(wallet.address).toBe(EXAMPLES.find(([what]) => what === 'A wallet')![1]);
  expect(readFileSync('components/landing/record.mjs', 'utf8')).toContain(`'${wallet.address}'`);
  for (const of of ['paperUsd', 'handUsd'] as const) expect(wallet.positions.reduce((sum, coin) => sum + coin[of], 0)).toBeCloseTo(wallet[of], 4);
  expect(statSync('components/landing/wallet.json').size).toBeLessThan(10_000);
});

test('подписи монет помещаются: в строке — над своим отрезком, в столбце — справа от полосы', () => {
  // Самая жирная печать шире настоящей 700: запас.
  const print = fontWidth('public/fonts/besley-800.ttf');
  for (const vw of [901, 1000, 1200, 1440, 1920]) {
    const size = Math.min(24, Math.max(15, vw * 0.015)), across = vw - 2 * Math.max(20, Math.min(vw * 0.0333, 48));
    // Под последней монетой строки места хватает: над мелочью подписи нет.
    for (const { symbol, paperUsd } of wide.slice(0, -1)) expect(print(symbol) * size, `${symbol}, ${vw} px`).toBeLessThan((across * paperUsd) / wallet.paperUsd);
  }
  for (const { symbol } of bar) expect(print(symbol) * 17 + 12, symbol).toBeLessThan(128);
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
  // Окно 800 px. Любой блок высотой 200 лежит на 2000 px страницы: полоса начинает штриховаться на 1380 px прокрутки, кончает на 1580.
  vi.spyOn(El.prototype, 'getBoundingClientRect').mockImplementation(() => ({ top: 2000 - scrollY, height: 200 }));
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
    scrollTo: (to: number, ms = 1000) => {
      scrollY = to;
      events.dispatchEvent(new Event('scroll'));
      wait(ms);
    },
  };
}

test('штрихует прокрутка: вниз — по мере хода, назад — стирает; сумму пишет и стирает Both', () => {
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

test('рывок прокрутки: перо не быстрее руки — вся полоса за 0,7 с', () => {
  const { hatched, scrollTo } = open();
  scrollTo(3000, 160);
  expect(Number(hatched())).toBeGreaterThan(0.1);
  expect(Number(hatched())).toBeLessThan(0.3);
  wait(700);
  expect(Number(hatched())).toBe(1);
});

test('страницу открыли ниже раздела — уже заштриховано, заново не рисуем', () => {
  expect(Number(open(3000).hatched())).toBe(1);
});

test('prefers-reduced-motion: итог виден сразу и не меняется от прокрутки', () => {
  tab.reduced = true;
  const { hatched, sum, scrollTo } = open();
  for (const to of [0, 1480, 0]) {
    scrollTo(to);
    expect([hatched(), sum()]).toEqual([undefined, undefined]);
  }
});
