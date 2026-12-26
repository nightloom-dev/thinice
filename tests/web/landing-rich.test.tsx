// «You’re rich, on paper» на лендинге. Числа берём из записи wallet.json: её перезаписывают.
import { readFileSync, statSync } from 'node:fs';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import HomePage from '../../app/page';
import { Rich } from '../../components/landing/rich';
import wallet from '../../components/landing/wallet.json';
import { backText, lossLevel, usd, usdSmall } from '../../components/ink/pen.ts';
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
/** Отрезки полосы, как их рисует страница. `left` — где начинается штриховка, в процентах отрезка, `first` — какую её часть проводит первая стадия. */
const barOf = (markup: string) => [...markup.matchAll(/<li( class="is-thin")? style="flex-grow:([\d.]+)"><span class="print-event">(.*?)<\/span>(?:<svg class="hatch" style="left:([\d.]+)%;width:([\d.]+)%;--first:([\d.]+)")?/g)]
  .map(([, thin, grow, symbol, left, width, first]) => ({ thin: !!thin, grow: Number(grow), symbol: symbol!, left: left && Number(left), width: width && Number(width), first: first && Number(first) }));
const bar = barOf(page);
interface Coin { symbol: string; paperUsd: number; handUsd: number; lastUsd?: number; atMost?: boolean }
const coins: Coin[] = wallet.positions;
const thin = coins.filter(({ paperUsd }) => paperUsd / wallet.paperUsd < 1 / 100);
const wide = coins.slice(0, -thin.length);
/** Сумма пером и подпись под ней, пробелы — как их слышит человек. */
const written = (markup: string) => markup.match(/<p class="ti-pen[^>]*>(<span>.*?<\/small>)/)![1]!.replace('<small>', ' ').replace(/<[^>]+>/g, '');
const last = `${backText(wallet.lastUsd, wallet.atMost)} if you sell last`;

test('суммы — те же, что показывает «In hand now» на этой записи', () => {
  const report: WalletReport = {
    ...wallet, stamp: wallet.stamp as WalletReport['stamp'], positions: wallet.positions.map(({ coinType, symbol, paperUsd, handUsd }) => ({ coinType, symbol, paperUsd, handUsd, amount: '1', note: null })),
    unpriced: Array.from({ length: wallet.unpriced }, (_, i) => ({ coinType: `0x${i}::a::A`, symbol: 'A', amount: '1' })),
    diagnoses: [], mistakesUsd: 0, thinIceNotMeasured: 0, pricesMissing: 0,
  };
  const hand = html(<Hand report={report} own />), [, says] = hand.match(/<h1[^>]*>(.*?)<\/h1>/s)!;
  const paper = inside(page, /<p class="paper">(.*?)<\/p>/), spoken = inside(page, /<p class="ti-sr">(.*?)<\/p>/);
  expect(text(says!)).toBe(`Your wallet shows ${paper} ${spoken.match(/If you sell first, (.*?) comes back/)![1]} back`);
  // И штрих тот же.
  const stroke = (markup: string) => markup.match(/<path class="ti-stroke" d="([^"]+)"/)![1];
  expect(stroke(page.slice(page.indexOf('class="paper"')))).toBe(stroke(says!));
  // По монетам: у диктора на лендинге и в строках таблицы.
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

test('диктор называет обе суммы и вторую — по каждой монете, предел — словом «under»', () => {
  const spoken = inside(page, /<p class="ti-sr">(.*?)<\/p>/);
  expect(spoken).toContain(`${usd(wallet.paperUsd)} on paper. If you sell first, ${usd(wallet.handUsd)} comes back: `);
  expect(spoken).toContain(`. If you sell last, ${backText(wallet.lastUsd, wallet.atMost)} comes back: `);
  const after = spoken.slice(spoken.indexOf('If you sell last'));
  expect(wide.some(({ atMost }) => atMost)).toBe(true);
  for (const { symbol, lastUsd, atMost } of wide) expect(after).toContain(`${symbol} pays ${atMost ? `under ${usd(lastUsd!)}` : usdSmall(lastUsd!)}`);
});

test('заштриховано справа то, что не вернётся, если продать последним; первая стадия проводит потерю «first»', () => {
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

test('другая запись: пока не продали другие, монета держит — штрихует её только вторая стадия; предела нет — нет и «under»', async () => {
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

test('без скрипта видно всё: сумма «last», ни состояния пера, ни спрятанной штриховки', () => {
  expect(written(page)).toBe(last);
  expect(page).not.toMatch(/data-both|data-writing|--hatched/);
  const css = readFileSync('components/landing/rich.css', 'utf8');
  expect(new Set(css.match(/var\(--hatched[^)]*\)/g))).toEqual(new Set(['var(--hatched, 2)']));
  expect(css).toMatch(/@media screen and \(prefers-reduced-motion: no-preference\) \{\s*\.hatch \{\s*--shown: .*--hatched.*\s*clip-path: .*--shown/);
  expect(css).not.toMatch(/visibility|opacity|@keyframes|transition/);
});

test('дата записи — на странице, рядом с тем, чего в суммах нет', () => {
  expect(text(html(<HomePage />))).toContain(`A real wallet on ${day(wallet.stamp.at)}. Not counted: LP positions, staking, lending and ${wallet.unpriced} coins with no price or no exit quote. “Last” is after each coin’s biggest linked group.`);
});

test('запись: кошелёк из примера «A wallet», итог — сумма монет, до 10 КБ', () => {
  expect(wallet.address).toBe(EXAMPLES.find(([what]) => what === 'A wallet')![1]);
  expect(readFileSync('components/landing/record.mjs', 'utf8')).toContain(`'${wallet.address}'`);
  for (const of of ['paperUsd', 'handUsd'] as const) expect(wallet.positions.reduce((sum, coin) => sum + coin[of], 0)).toBeCloseTo(wallet[of], 4);
  // Вторая сумма — у каждой монеты, которую полоса рисует отдельно, и ни у одной другой: граница в скрипте та же, что в rich.tsx.
  expect(coins.filter(({ lastUsd }) => lastUsd !== undefined)).toEqual(wide);
  for (const { lastUsd, handUsd, symbol } of wide) expect(lastUsd, symbol).toBeLessThanOrEqual(handUsd);
  expect(coins.reduce((sum, { lastUsd, handUsd }) => sum + (lastUsd ?? handUsd), 0)).toBeCloseTo(wallet.lastUsd, 4);
  expect(wallet.atMost).toBe(wide.some(({ atMost }) => atMost));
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

test('сумма пером помещается на всех трёх стадиях: на телефоне — в свою строку, на экране — рядом с бумажной', () => {
  const pen = fontWidth('public/fonts/nanum-pen.ttf'), print = fontWidth('public/fonts/besley-800.ttf');
  // Самая широкая — в начале второй стадии: «under» уже стоит, а сумма ещё первая. Подпись — 3.6em своего размера, отступ — .22em.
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
  // Окно 800 px. Любой блок высотой 200 лежит на 2000 px страницы: полоса начинает штриховаться на 1380 px прокрутки, кончает на 1580.
  // Низ у всех — низ суммы под полосой, 2400 px: вторая стадия идёт с 1680 px до 1800.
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

test('вторая стадия: сумма видна целиком — штриховка идёт до «last», сумма уменьшается, подпись меняется; назад — обратно', () => {
  const { hatched, says, scrollTo } = open();
  const first = `${usd(wallet.handUsd)} if you sell first`, middle = `${backText((wallet.handUsd + wallet.lastUsd) / 2, wallet.atMost)} if you sell later`;
  expect(says()).toBe(first);
  for (const [to, drawn, words] of [[1680, 1, first], [1740, 1.5, middle], [1800, 2, last], [2500, 2, last], [1740, 1.5, middle], [1600, 1, first]] as const) {
    scrollTo(to, 2000);
    expect([Number(hatched()), says()], `${to} px`).toEqual([drawn, words]);
  }
});

test('рывок прокрутки: перо не быстрее руки — каждая стадия за 0,7 с', () => {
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

test('страницу открыли ниже раздела — уже заштриховано, заново не рисуем', () => {
  const { hatched, says } = open(3000);
  expect([Number(hatched()), says()]).toEqual([2, last]);
});

test('prefers-reduced-motion: итог виден сразу и не меняется от прокрутки', () => {
  tab.reduced = true;
  const { hatched, sum, says, scrollTo } = open();
  for (const to of [0, 1480, 1740, 0]) {
    scrollTo(to);
    expect([hatched(), sum(), says()]).toEqual([undefined, undefined, last]);
  }
});
