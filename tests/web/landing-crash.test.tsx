// «Crash-test it before you buy» на лендинге. Числа берём из снимка: его перезаписывают.
import { readFileSync } from 'node:fs';
import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import { STOPS } from '../../components/ink/ruler';
import { Crash } from '../../components/landing/crash';
import { coins, putUsd, rows } from '../../components/landing/model';
import { tokenHref, usd, usdSmall } from '../../components/ui';
import { browser, type El } from './dom';

vi.mock('next/link', () => ({ default: ({ href, className, children }: { href: string; className: string; children: ReactNode }) => <a href={href} className={className}>{children}</a> }));
const tab = browser();
// Наблюдатель у Writing один на всё время жизни модуля, поэтому и `show` один на файл.
let show: (target: El) => void;

/** Секция в браузере. `seen` — строка попала на экран. */
function open() {
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: (entries: unknown[]) => void) { show = (target) => callback([{ target, isIntersecting: true }]); }
    observe() {}
    unobserve() {}
  });
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const box = tab.doc.createElement('div');
  const root = createRoot(box as unknown as Element);
  flushSync(() => root.render(<Crash />));
  const lines = () => box.querySelectorAll('.coin').map((el) => el.parentElement!);
  return {
    box, fetch, lines,
    seen: (i: number) => flushSync(() => show(lines()[i]!)),
    drag: (amountUsd: number) => {
      const range = box.querySelector('.ti-range') as unknown as Record<string, { onChange: (event: unknown) => void }>;
      const { onChange } = range[Object.keys(range).find((key) => key.startsWith('__reactProps'))!]!;
      flushSync(() => onChange({ target: { value: String(STOPS.indexOf(amountUsd)) } }));
    },
    /** Что видно в строках: монета, ссылка, сумма, штрих, галочка, сколько вернётся, причина. */
    read: () => lines().map((el) => ({
      symbol: el.querySelector('.coin')!.textContent, href: el.querySelector('.coin')!.attrs.href, put: el.querySelector('.put')!.textContent,
      ice: el.querySelector('[data-ink-live]')?.attrs['data-ink-live'], solid: el.querySelector('.ti-tick') !== null,
      back: el.querySelector('.ti-pen')?.textContent, reason: el.querySelector('.reason')!.textContent,
    })),
    close: () => flushSync(() => root.unmount()),
  };
}
const wait = (ms: number) => flushSync(() => vi.advanceTimersByTime(ms));
const expected = (amountUsd: number) => rows(coins, amountUsd).map(({ symbol, sumUsd, ice, solid, reason }, i) => ({
  symbol, ice, solid, reason, href: tokenHref(coins[i]!.coinType, amountUsd), put: usd(amountUsd), back: `${usdSmall(sumUsd!)} back`,
}));

test('четыре строки по снимку на $2,000, линейка меняет все сразу и без сети', () => {
  const page = open();
  expect(page.read()).toEqual(expected(putUsd));
  expect(page.read()).toHaveLength(4);
  const before = page.read();
  page.drag(500);
  expect(page.read()).toEqual(expected(500));
  page.read().forEach((row, i) => expect(row.back).not.toBe(before[i]!.back));
  expect(page.fetch).not.toHaveBeenCalled();
  page.close();
});

test('TURBOS: на $2,000 лёд проломлен, на $500 — трещина; галочка — только у монеты, которая держит', () => {
  const page = open();
  const row = (symbol: string) => page.read().find((r) => r.symbol === symbol)!;
  expect(row('TURBOS')).toMatchObject({ ice: 'through', solid: false, reason: 'Can mint more' });
  page.drag(500);
  expect(row('TURBOS')).toMatchObject({ ice: 'cracks', solid: false, reason: 'Can mint more' });
  expect(page.read().filter((r) => r.solid).map((r) => r.symbol)).toEqual(['TRUTH']);
  page.drag(10_000);
  expect(row('TRUTH')).toMatchObject({ ice: 'cracks', solid: false });
  page.drag(putUsd);
  expect(row('TRUTH')).toMatchObject({ ice: 'holds', solid: true });
  page.close();
});

test('строку пишет показ, до которой не долистали — ждёт и под пальцем; штрих рисуется только со сменой вида', () => {
  const page = open();
  const turbos = page.read().findIndex((row) => row.symbol === 'TURBOS');
  const now = () => page.lines().map((el) => el.querySelector('[data-ink-now]') !== null);
  const state = () => page.lines().map((el) => el.attrs['data-writing']);
  expect(state()).toEqual(['wait', 'wait', 'wait', 'wait']);
  page.seen(turbos);
  expect(state()[turbos]).toBe('on');
  wait(1000);
  expect(state().map((at, i) => at === (i === turbos ? undefined : 'wait'))).toEqual([true, true, true, true]);

  page.drag(1000);   // вид тот же
  expect(now()).toEqual([false, false, false, false]);
  page.drag(500);
  expect(now()).toEqual(coins.map((_, i) => i === turbos));
  expect(state().filter((at) => at === 'wait')).toHaveLength(3);
  wait(1000);
  expect(now()).toEqual([false, false, false, false]);
  page.close();
});

test('линейка без штриховки: сколько безопасно, у четырёх монет разное', () => {
  const markup = html(<Crash />);
  expect(markup).toContain('aria-label="You put in"');
  expect(markup).not.toContain('ti-hatch');
});

test('суммы нет — «Not checked» без штриха и без галочки', () => {
  const { curve } = coins[0]!;
  const { sell } = curve;
  curve.sell = [];
  try {
    const row = html(<Crash />).match(/<li.*?<\/li>/s)![0];
    expect(row).toContain('Not checked');
    expect(row).not.toMatch(/data-ink|ti-pen|ti-tick/);
  } finally {
    curve.sell = sell;
  }
});

test('у ссылки-монеты цель не меньше 44 px, и сумма под ней её не закрывает', () => {
  const css = readFileSync('components/landing/crash.css', 'utf8');
  expect(css).toMatch(/\.coin \{ position: relative; z-index: 1;/);
  expect(css).toMatch(/\.coin::after \{[^}]*height: max\(100%, var\(--control\)\)/);
});

test('линейка на главной обещаний не даёт — строка подписи под шкалой места не занимает', () => {
  expect(html(<Crash />)).toMatch(/<section class="crash">.*class="ti-ruler-ends"/s);
  expect(readFileSync('components/landing/crash.css', 'utf8')).toMatch(/^\.land \{\n(?: .*\n)*? {2}\.crash \.ti-ruler-ends \{ display: none; \}$/m);
});
