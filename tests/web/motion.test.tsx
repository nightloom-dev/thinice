// Движение на экранах (docs/design/MOTION.md): экран токена, пост из X, карта кошельков, заказ, «A tracker says», вкладки, кошелёк.
// Сама обёртка — в ink-writing.test.tsx, новость о позиции и журнал после покупки — в watch.test.tsx.
import { readFileSync } from 'node:fs';
import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { WhatIfChart } from '../../components/ink/chart.tsx';
import { Tabs } from '../../components/ink/forms.tsx';
import { FactList, type FactRow, ScenarioList } from '../../components/ink/lists.tsx';
import { STROKE } from '../../components/ink/pen.ts';
import { TimeRuler } from '../../components/ink/time.tsx';
import { MapView } from '../../components/map';
import { type Checked, PostView } from '../../components/post/view';
import { FixTrade } from '../../components/swap';
import { DEFAULT_LIMITS } from '../../components/swap/view';
import { TokenScreen } from '../../components/token-screen';
import { outcomeName, type ScreenState } from '../../components/token-screen/model';
import { Habits } from '../../components/wallet/habits';
import { Hand } from '../../components/wallet/hand';
import { curve, LOFI, token } from '../../e2e/mocks';
import { SUI_DROP_PCT } from '../../lib/thresholds';
import type { Cluster, ClusterReport, Diagnosis, WalletReport } from '../../src/contracts';
import { browser, type El } from './dom.ts';
import { baseline, fontWidth } from './font.ts';

// Предзагрузка ссылок Next ставит свои таймеры; здесь считаем только таймеры пера.
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
const address = vi.hoisted(() => ({ search: '' }));
vi.mock('next/navigation', () => ({ usePathname: () => '/', useSearchParams: () => new URLSearchParams(address.search) }));
// Заказ настоящий, целиком; чужие в нём только кошелёк и сеть.
const chain = vi.hoisted(() => ({ signTransaction: vi.fn(), executeTransaction: vi.fn() }));
vi.mock('@mysten/dapp-kit-react', () => ({
  createDAppKit: () => ({ signTransaction: chain.signTransaction }), useCurrentAccount: () => ({ address: '0xa1' }),
  useWallets: () => [], useWalletConnection: () => ({}),
}));
vi.mock('@mysten/sui/grpc', () => ({ SuiGrpcClient: class { core = { executeTransaction: chain.executeTransaction }; } }));
// Настоящий, до фейковых таймеров: его же взял планировщик React.
const immediate = setImmediate;
const tab = browser();

// Экран живёт до конца теста: шрифты догружаются и перерисовывают его, а окна к тому времени уже нет.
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
/** Нажатие идёт через события React: обработчики он держит на корне. */
const press = (box: El, words: string) => {
  const target = box.querySelectorAll('[type]').find((el) => el.nodeName === 'BUTTON' && el.textContent.includes(words))!;
  flushSync(() => box.dispatchEvent(Object.defineProperty(new Event('click', { bubbles: true }), 'target', { value: target })));
};
const wait = (ms: number) => flushSync(() => vi.advanceTimersByTime(ms));
const ms = (el: El, name: '--ink-at' | '--ink-for') => parseInt(el.vars[name]!, 10);
const ends = (marks: El[]) => Math.max(...marks.map((el) => ms(el, '--ink-at') + ms(el, '--ink-for')));
// Наблюдатель у Writing один на всё время жизни модуля, поэтому и `seen` один на файл.
const screen = { seen: undefined as unknown as (target: El) => void };
/** Строка попала на экран. */
const observe = () => {
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: (entries: unknown[]) => void) { screen.seen = (target) => callback([{ target, isIntersecting: true }]); }
    observe() {}
    unobserve() {}
  });
  return screen;
};

describe('экран токена', () => {
  type Path = 'token' | 'curve' | 'clusters' | 'stress';
  const seller: Cluster = { id: 'linked-1', kind: 'linked', wallets: ['0xd1', '0xd2'], links: [], tokens: '4000000000000000', supplyPct: 0.4, netChange24h: '0', valueUsd: null };
  const report: ClusterReport = {
    check: { id: 'clusters', status: 'ok', title: '', detail: '', source: '' }, clusters: [seller], largestHolder: null, analysedWallets: 100, stamp: curve.stamp,
  };
  const bodies: Partial<Record<Path, unknown>> = { token: token(), curve, clusters: report };
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((done) => immediate(done)); };

  /** Настоящий экран. Ответы из `late` приходят, когда скажет тест; котировка — всегда так. У каждого теста своя монета. */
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
    const inks = (part: () => El) => part().querySelectorAll('[data-ink]');
    /** Обёртки, где перо сейчас пишет: фраза, исходы, график. */
    const writing = () => [main!, outs!, chart!].map((part) => (part().attrs['data-writing'] ?? part().querySelector('[data-writing]')?.attrs['data-writing']) === 'on');
    return {
      box, writing, main: main!, outs: outs!, chart: chart!, inks,
      gives: async (path: Path, body: unknown = bodies[path]) => { answers[path]!(body); await settle(); },
      sum: () => main!().textContent.match(/\$[\d,]+ back/)?.[0],
      /** Главная линия графика. */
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
  /** Экран, на котором проверка уже дописана. */
  const ready = async (name: string, options?: Parameters<typeof open>[1]) => {
    const screen = await open(name, options);
    wait(1_900);
    expect(screen.writing()).toEqual(none);
    return screen;
  };

  test('проверка открылась: сумма зачёркнута, потом «$… back», потом линия — всё за 1,8 с', async () => {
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
    expect([screen.writing(), vi.getTimerCount()]).toEqual([none, 1]);   // остались часы «цены устарели»
  });

  test('выноски и штриховка пула — когда линия дошла до них, а не после неё', async () => {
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
    // Глубину пула съедает продажа: штриховка — вместе с её подписью. Рисуется она раньше всех остальных штрихов.
    const [pool] = screen.inks(screen.chart);
    expect([pool!.attrs.class, ms(pool!, '--ink-at')]).toEqual(['ti-stroke ti-stroke-hatch', at('of supply')]);
  });

  test('новый исход за 0,4 с: кольцо, линия и сумма; остальные суммы и свечи не пишутся', async () => {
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
    // Тот же исход ещё раз — не новый ответ.
    screen.pick('You sell first');
    expect(screen.writing()).toEqual(none);
  });

  test('точная котировка: сумма та же — ничего не пишется, другая — только фраза; часы — не ответ', async () => {
    /** Точную котировку спрашивают, когда линейку отпустили. */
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

  test('возврат на открытую проверку — сразу на месте; другая сумма или монета — новый ответ', async () => {
    await ready('back');
    expect((await open('back')).writing()).toEqual(none);
    expect((await open('back', { amountUsd: 5_000 })).writing()).toEqual([true, false, true]);
    expect((await open('back2')).writing()).toEqual(all);
  });

  test('линейка: пока тянут, перо стоит; новый вид штриха — он один и 0,2 с; отпустили — не переписывается', async () => {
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
    // Отпустили — экран снова отвечает на новый исход.
    screen.pick('You sell first');
    expect(screen.writing()).toEqual(all);
  });

  test('чёрную метку двигают — сумма и линия сразу на месте', async () => {
    const screen = await ready('tags', { own: 'linked-1.6_sell.7' });
    const [sum, line] = [screen.sum(), screen.line().attrs.d];
    screen.key('When you sell', 'ArrowLeft');
    screen.key('When you sell', 'ArrowLeft');            // теперь группа продаёт после тебя
    expect(screen.sum()).not.toBe(sum);
    expect(screen.line().attrs.d).not.toBe(line);
    expect(screen.writing()).toEqual(none);
    wait(1_000);
    expect(screen.writing()).toEqual(none);
  });

  test('черта загрузки растёт только от пришедших ответов, а не от времени', async () => {
    const screen = await open('loading', { late: ['token', 'clusters', 'curve'] });
    const line = () => (screen.box.querySelector('.ti-progress') as unknown as { style: { clipPath: string } }).style.clipPath.split(' ')[1];
    const says = () => screen.box.querySelector('.ti-busy')?.textContent;
    const seen = [];
    for (const path of ['token', 'clusters'] as const) {
      seen.push([says(), line()]);
      wait(30_000);
      expect([says(), line()]).toEqual(seen.at(-1));
      await screen.gives(path);
    }
    seen.push([says(), line()]);
    expect(seen).toEqual([['reading the pool', '100%'], ['reading the holders', '75%'], ['selling it on paper', '50%']]);
    // Слова пишет перо, каждую фразу один раз; исходы и график ждут ответа.
    expect(screen.box.querySelectorAll('[data-writing]').map((el) => el.textContent)).toEqual([expect.stringContaining('selling it on paper')]);
    await screen.gives('curve');
    expect([says(), screen.writing()]).toEqual([undefined, all]);
  });

  test('место занято заранее: строки под фразой, исходы и высота графика те же до ответа, пока пишется и после', async () => {
    const screen = await open('layout', { late: ['curve'] });
    const shape = () => [
      screen.main().childNodes.at(-1)!.nodeName, screen.main().querySelectorAll('.level').length, screen.main().querySelectorAll('.fine').length,
      screen.outs().querySelectorAll('.ti-scenario').length, (screen.chart().querySelector('.ti-chart') as unknown as { style: { height: string } }).style.height,
    ];
    const before = shape();
    await screen.gives('curve');
    expect([screen.writing(), shape()]).toEqual([all, before]);
    wait(1_900);
    expect([screen.writing(), shape()]).toEqual([none, before]);
  });

  test('место занято заранее: строка SUI — до ответа о монете, ссылка на карту — пока кошельки в пути', async () => {
    const screen = await open('place', { late: ['token', 'clusters'] });
    const rows = () => screen.outs().querySelectorAll('.ti-scenario').map((el) => el.textContent.replace(/(\$|Not checked).*/, '').trim());
    const link = () => screen.outs().childNodes.at(-1)!;
    const places = screen.outs().childNodes.length;
    expect(rows().at(-1)).toBe(`SUI falls ${SUI_DROP_PCT}%`);
    expect([link().attrs.class, link().textContent]).toEqual(['map-open print-base', '\u00a0']);
    await screen.gives('token');
    expect(rows().at(-1)).toBe(`SUI falls ${SUI_DROP_PCT}%`);
    await screen.gives('clusters');
    expect([link().textContent, screen.outs().childNodes.length]).toEqual(['Show the 2 linked wallets', places]);
  });

  test('место занято заранее: высота строк под суммой не зависит ни от ожидания, ни от исхода', async () => {
    const css = readFileSync('components/ink/screens.css', 'utf8');
    // На каждой ширине — одно правило на все состояния: ни `[role]` ожидания, ни `:has(.ti-busy)`.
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
    // «Not checked» стоит в той же строке, что сумма пером: ряд той же высоты, слова на той же линии.
    const system = readFileSync('components/ink/system.css', 'utf8');
    const size = readFileSync('components/ink/tokens.css', 'utf8').match(/^\.pen-value \{.*font-size: (\d+px)/m)![1];
    const line = system.match(/^\.ti-scenario \.pen-value \{.*line-height: (\d+px)/m)![1];
    // Ширины у невидимой строки нет: иначе длинное название на телефоне переносится раньше.
    expect(css).toContain(`.ti-scenario-none::before { content: "\\a0"; display: inline-block; width: 0; font: ${size}/${line} var(--font-pen); }`);
    // Список у фразы — 340 px, на телефоне 375 px — 335: здесь длинные названия набраны мельче, чтобы ряд не стал двойным.
    expect(css).toMatch(/^\.check \{.*grid-template-columns: minmax\(0, 1fr\) 340px;/m);
    expect(system).toMatch(/^\.ti-scenarios \{ container-type: inline-size;/m);
    const narrow = system.match(/^@container \(max-width: (\d+)px\) \{ \.ti-scenario \{ .*font-size: (\d+)px;/m)!;
    expect(Number(narrow[1])).toBeGreaterThan(364);   // столько занимает самый длинный ряд обычным кеглем
    expect(Number(narrow[2])).toBeLessThanOrEqual(17);
  });

  test('длинное имя исхода переносится: сверху и снизу поровну, кольцо — у первой строки и вторую не задевает', () => {
    const css = ['tokens', 'system'].map((name) => readFileSync(`components/ink/${name}.css`, 'utf8')).join('\n');
    const px = (rule: RegExp) => Number(css.match(rule)![1]);
    const [row, name] = [px(/--row: (\d+)px/), px(/^\.ti-scenario > span:first-child \{ --name: (\d+)px; padding-bottom: calc\(\(var\(--row\) - var\(--stroke-line\) - var\(--name\)\) \/ 2\); line-height: var\(--name\); \}/m)];
    const pen = baseline('public/fonts/nanum-pen.ttf', px(/^\.pen-value \{.*font-size: (\d+)px/m), px(/^\.ti-scenario \.pen-value \{.*line-height: (\d+)px/m));
    const size = px(/^@container .*\.ti-scenario \{ .*font-size: (\d+)px/m);
    const below = (row - 1 - name) / 2, above = pen - baseline('public/fonts/besley-400.ttf', size, name);   // имя и сумма — на одной линии
    expect(below).toBeGreaterThanOrEqual(0);                                     // ряд в одну строку остаётся `--row`
    expect(Math.abs(above - below)).toBeLessThanOrEqual(1);
    // Кольцо не растёт с рядом; низ его штриха выше заглавных букв второй строки (они — 0,75 размера над базовой линией).
    const over = px(/^\.ti-scenario \.ti-mark \{.* top: -6px;.* height: calc\(var\(--row\) - var\(--stroke-line\) \+ (\d+)px\); \}/m);
    expect(row - 1 + over - 6 + px(/--stroke-ring: (\d+)px/) / 2).toBeLessThanOrEqual(pen + name - size * 0.75);
  });

  test('выбор исхода не меняет высоту ряда: слова те же и той же ширины, на телефоне имя остаётся в одной строке', () => {
    const names = [...(['you', 'linked', 'holder', 'all', 1] as const).map(outcomeName), 'Linked wallets sell 16.69%', 'Largest holder sells 44.61%', 'All big sellers sell 26.67%', 'The creator sells 54.44%'];
    const list = (value?: string) => html(<ScenarioList items={names.map((label) => ({ id: label, label, back: 12_345 }))} value={value} onChange={vi.fn()} />);
    // Выбранный ряд — та же разметка и кольцо поверх, вне потока. Своих правил у него нет: жирное имя шире и переносится.
    const css = ['tokens', 'system', 'screens'].map((name) => readFileSync(`components/ink/${name}.css`, 'utf8')).join('\n');
    for (const name of names) expect(list(name).replace(/<svg.*?<\/svg>/, '').replace('aria-pressed="true"', 'aria-pressed="false"')).toBe(list());
    expect(css).toMatch(/^\.ti-mark \{ position: absolute;/m);
    expect(css.match(/\.ti-scenario(\[aria-pressed|:has)[^{]*\{[^}]*\}/g)).toBeNull();
    // Список на экране 375 px — 335, на 360 px — 320.
    const [, gap, size, tight] = css.match(/^@container \(max-width: \d+px\) \{ \.ti-scenario \{ gap: var\(--space-(\d)\); font-size: (\d+)px; letter-spacing: -(\.\d+)em; \} \}/m)!;
    const print = fontWidth('public/fonts/besley-400.ttf'), pen = fontWidth('public/fonts/nanum-pen.ttf');
    const space = Number(css.match(new RegExp(`--space-${gap}: (\\d+)px`))![1]), pens = Number(css.match(/^\.pen-value \{.*font-size: (\d+)px/m)![1]);
    const wide = (sum: string) => Math.max(...names.map((name) => (print(name) - name.length * Number(tight)) * Number(size))) + space + pen(sum) * pens;
    for (const sum of ['$1,234', '$12,345', '$0.40', '$0.97']) expect(wide(sum), sum).toBeLessThanOrEqual(320);
    // «under $0.01» с длинным именем переносится, как пределы: оно уже «under $1,234».
    expect(pen('under $0.01')).toBeLessThan(pen('under $1,234'));
    // «Not checked» печатью шире суммы: ему нужен список от 327 px (комментарий у `.ti-scenario`).
    expect(wide('') + print('Not checked') * Number(css.match(/^\.print-base \{.*font-size: (\d+)px/m)![1])).toBeLessThanOrEqual(327);
  });

  test.each([
    ['крупнейший держатель внутри группы, как у LOFI', { clusters: [seller, { ...seller, id: 'linked-2', wallets: ['0xd3', '0xd4'] }], largestHolder: { address: '0xd1', tokens: '3000000000000000', supplyPct: 0.3 } }, 5],
    ['продавцов нет', { clusters: [] }, 3],
  ])('место занято заранее: исходов меньше, чем ждали, — блок той же высоты, ссылки под списком появляются на своём месте: %s', async (_, part, left) => {
    const screen = await open(`fewer${left}`, { late: ['clusters'] });
    const rows = () => screen.outs().querySelectorAll('.ti-scenario').length;
    const places = screen.outs().childNodes.length;
    const links = () => screen.outs().childNodes.slice(-2).filter((el) => el.textContent.trim())
      .map((el) => (el.style as { visibility?: string }).visibility ?? '');
    const css = readFileSync('components/ink/screens.css', 'utf8');
    // Место — на столько рядов, сколько стоит в ожидании; ряд — `--row`, правило только для экрана токена.
    const held = Number(css.match(/^main > \.check > \.outs:has\(\.ti-scenarios\) \{ min-height: calc\((\d) \* var\(--row\) \+ /m)![1]);
    expect(rows()).toBe(held);
    // Рядов станет меньше — ссылка ушла бы вверх из-под пальца.
    expect(links()).toEqual(['hidden']);
    await screen.gives('clusters', { ...report, ...part });
    expect([rows(), screen.outs().childNodes.length]).toEqual([left, places]);
    expect(new Set(links())).toEqual(new Set(['']));
  });

  test('программа чтения с экрана получает сразу одну итоговую сумму', async () => {
    const screen = await open('reader');
    const heard = (el: El): string => (el.attrs['aria-hidden'] === 'true' ? '' : el.data + el.childNodes.map(heard).join(''));
    const said = heard(screen.main());
    expect(said.match(/\$[\d,]+ back/g)).toEqual([screen.sum()]);
    // Подписи графика — для глаз: вслух их читают aria-label и таблица.
    expect(screen.chart().querySelectorAll('.ti-chart-note').map(heard).join('')).toBe('');
    for (const step of [300, 700, 900]) {
      wait(step);
      expect(heard(screen.main())).toBe(said);
    }
  });

  test('чёрная метка покачивается один раз за сеанс, нажатие её останавливает', async () => {
    vi.resetModules();                                   // сеанс — это жизнь модуля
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

  test('reduced motion — проверка, новый исход и метки готовы сразу', async () => {
    tab.reduced = true;
    const screen = await open('reduced', { own: 'linked-1.3_sell.9' });
    expect([screen.writing(), screen.box.querySelectorAll('[data-nudge]')]).toEqual([none, []]);
    screen.pick('You sell first');
    expect(screen.writing()).toEqual(none);
  });
});

describe('ширина ещё не измерена', () => {
  const css = readFileSync('components/ink/screens.css', 'utf8');
  const tags = [{ id: 'sell', label: 'You sell', at: 9 }];
  const px = (el: El, name: string) => parseFloat((el as unknown as { style: Record<string, string> }).style[name]!);

  test.each([1_200, 335])('график: подписи и метки спрятаны, после измерения — на месте, высота та же: %i px', (width) => {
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
    // На телефоне график ниже: разницу до измерения снимает отступ в стилях.
    const less = Number(css.match(/^@media \(max-width: 663px\) \{ \.unsized > \.ti-chart \{ margin-bottom: -(\d+)px; \} \}$/m)![1]);
    const before = Number(server.match(/class="ti-chart [^"]*" style="height:(\d+)px"/)![1]);
    expect(px(day.querySelector('.ti-chart')!, 'height')).toBe(width < 620 ? before - less : before);
  });

  test('линейка времени — так же', () => {
    const ruler = <TimeRuler tags={tags} onMove={() => {}} />;
    expect(html(ruler)).toMatch(/^<div class="ti-time print-base unsized"/);
    tab.doc.width = 335;
    expect(mount(ruler).box.childNodes[0]!.attrs.class).toBe('ti-time print-base');
  });
});

describe('пост из X', () => {
  type Status = NonNullable<NonNullable<Checked['explain']>['data']>['claims'][number]['status'];
  const post = (text: string, claims: [string, Status][], answered = true, state?: ScreenState): ReactNode => {
    const checked: Checked = {
      state, text, coin: { coinType: LOFI, amountUsd: 500 }, claims: claims.map(([quote]) => ({ quote, type: 'safety' })),
      explain: answered ? { data: { text: '', by: 'ai', level: 'solid', pricesAt: null, claims: claims.map(([quote, status]) => ({ quote, status })) } } : undefined,
    };
    return <PostView checked={checked} onRetry={() => {}} />;
  };
  /** Что пишет перо, по времени: цитата или слово статуса. */
  const written = (box: El) => box.querySelectorAll('[data-writing]').flatMap((el) => el.querySelectorAll('[data-ink]'))
    .sort((a, b) => ms(a, '--ink-at') - ms(b, '--ink-at'))
    .map((el) => (el.closest('[data-ink-whole]') ?? el).textContent.replace(/[.,]$/, ''))
    .filter((words, i, all) => words && words !== all[i - 1]);

  test('цитаты зачёркиваются по месту в тексте, а не по порядку ответа AI, ответ — сразу за своей', () => {
    const { box } = mount(post('LP is burned forever, nobody can sell and it is 100x soon. The whole team is doxxed', [
      ['The whole team is doxxed', 'contradicted'], ['100x soon', 'not checkable'], ['nobody can sell', 'supported'], ['LP is burned forever', 'contradicted'],
    ]));
    expect(written(box)).toEqual(['LP is burned forever', 'contradicted', 'nobody can sell', 'supported', 'not checkable', 'The whole team is doxxed', 'contradicted']);
  });

  const coinState: ScreenState = { token: { data: token() }, curve: { data: curve }, clusters: { error: { code: 'UPSTREAM_UNAVAILABLE', message: '' } }, amountUsd: 500 };

  test('суммы в посте нет: статусы пишутся, не дожидаясь ответов о монете, и с ними второй раз не пишутся', () => {
    const burned = (state?: ScreenState) => post('LP is burned forever', [['LP is burned forever', 'contradicted']], true, state);
    const page = mount(burned());
    expect(page.writing()).toBe('on');
    wait(2_100);
    expect(page.writing()).toBeUndefined();
    page.show(burned(coinState));
    expect(page.box.textContent).toMatch(/\$\d+ back/);
    expect(page.writing()).toBeUndefined();
  });

  test('сумма из поста — в том же порядке чтения; статусы пришли раньше неё — всё пишется один раз, вместе', () => {
    const aped = (state?: ScreenState) => post('LP is burned. Aped $500, nobody can sell', [['LP is burned', 'contradicted'], ['nobody can sell', 'supported']], true, state);
    const page = mount(aped());
    expect(page.writing()).toBeUndefined();
    expect(page.box.textContent).not.toMatch(/contradicted|supported/);
    page.show(aped(coinState));
    expect(page.writing()).toBe('on');
    expect(written(page.box)).toEqual(['LP is burned', 'contradicted', '$500', expect.stringMatching(/^\$\d+ back$/), 'nobody can sell', 'supported']);
    expect(ends(page.box.querySelector('[data-writing]')!.querySelectorAll('[data-ink]'))).toBeLessThanOrEqual(2_000);
  });

  test('пост на 4000 знаков с 50 обещаниями — 2 с на всё, и у каждого слова статуса есть время', () => {
    const quotes = Array.from({ length: 50 }, (_, i) => `promise number ${i} is that this coin can never ever go down`);
    const page = mount(post(quotes.join('. '), quotes.map((quote) => [quote, 'contradicted'])));
    const marks = page.box.querySelector('[data-writing]')!.querySelectorAll('[data-ink]');
    expect(marks.length).toBeGreaterThan(600);
    expect(ends(marks)).toBeLessThanOrEqual(2_000);
    // Слов в цитатах в двенадцать раз больше, но цитата — один жест: ответу достаётся больше времени, чем ей.
    const answers = marks.filter((el) => el.attrs['data-ink'] === 'word');
    expect(answers).toHaveLength(50);
    expect(answers.reduce((sum, el) => sum + ms(el, '--ink-for'), 0)).toBeGreaterThan(900);
    wait(2_100);
    expect(page.writing()).toBeUndefined();
  });

  test('ждём ответ — не пишем; пришёл — пишем один раз; тот же пост снова — сразу на месте', () => {
    const answer = (answered: boolean) => post('no one can mint', [['no one can mint', 'supported']], answered);
    const page = mount(answer(false));
    expect(page.writing()).toBeUndefined();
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

  test('reduced motion — сразу готово', () => {
    tab.reduced = true;
    const page = mount(post('it is safe', [['safe', 'contradicted']]));
    expect([page.writing(), vi.getTimerCount()]).toEqual([undefined, 0]);
    expect(page.box.textContent).toContain('contradicted');
  });
});

describe('карта кошельков', () => {
  const wallet = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;
  const wallets = Array.from({ length: 390 }, (_, i) => wallet(i + 1));
  const group: Cluster = { id: 'linked-1', kind: 'linked', wallets, links: [], tokens: '4000000000000000', supplyPct: 6.7, netChange24h: '0', valueUsd: null };
  // У каждого теста своя монета: показанный ответ второй раз не пишется.
  const map = (name: string, sold: string[] | null = [], linked = group) => {
    const state: ScreenState = {
      token: { data: token() }, curve: { data: curve }, wider: { data: curve }, amountUsd: 1_000,
      clusters: { data: { check: { id: 'clusters', status: 'warn', title: '', detail: '', source: '' }, clusters: [linked], largestHolder: null, analysedWallets: 400, stamp: curve.stamp } },
    };
    return <MapView coinType={name} state={state} sold={sold && new Set(sold)} onSold={() => {}} onRetry={() => {}} />;
  };
  const inked = (box: El) => box.querySelector('.map')!.querySelectorAll('[data-ink]');
  const phrase = (box: El) => box.querySelector('.ti-verdict')!.textContent;
  /** Карта, на которой группа уже обведена. */
  const ready = (name: string) => {
    const page = mount(map(name));
    wait(1_300);
    return page;
  };

  test('открылась: перо обводит группу и подписывает её за 1,2 с, кружки стоят сразу; второй раз не пишет', () => {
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

  test('открылась с вычеркнутой группой: кружки, кольца с подписями, затем кресты — всё за 1,2 с, сумма верна с начала', () => {
    // Четверти кошельков монету переслали: у группы два кольца и две подписи.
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
    // Крестам хватает времени, чтобы их было видно: не меньше пятой части записи.
    expect(ends(crosses) - begins(crosses)).toBeGreaterThanOrEqual(240);
    const said = phrase(page.box);
    expect(said).toMatch(/^390 linked wallets sell first,.*\$\d+ back/);
    wait(1_300);
    expect([page.writing(), inked(page.box), phrase(page.box)]).toEqual([undefined, [], said]);
  });

  test('390 кошельков вычёркиваются по одному за 0,5 с, фраза с суммой меняется один раз — после последнего', () => {
    const page = ready('all');
    const before = phrase(page.box);
    page.show(map('all', wallets));
    const crosses = inked(page.box);
    expect(crosses.map((el) => el.attrs['data-ink'])).toEqual(Array(60).fill('strike'));   // больше карта не рисует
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

  test('ещё один кошелёк — новый крест один, прежний на месте; сняли — писать нечего, сумма сразу', () => {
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

  test('нажатие дописывает кресты и сумму мгновенно', () => {
    const page = ready('press');
    page.show(map('press', wallets));
    wait(50);
    expect(phrase(page.box)).toContain('You sell first');
    flushSync(() => tab.doc.dispatchEvent(new Event('pointerdown')));
    expect(page.writing()).toBeUndefined();
    expect(phrase(page.box)).toContain('390 linked wallets sell first');
  });

  test('reduced motion — обведено, вычеркнуто и посчитано сразу', () => {
    tab.reduced = true;
    const page = mount(map('reduced'));
    expect([page.writing(), vi.getTimerCount()]).toEqual([undefined, 0]);
    page.show(map('reduced', wallets));
    expect([page.writing(), vi.getTimerCount()]).toEqual([undefined, 0]);
    expect(phrase(page.box)).toContain('390 linked wallets sell first');
    const opened = mount(map('reduced, sold at once', null));
    expect([opened.writing(), vi.getTimerCount()]).toEqual([undefined, 0]);
    expect(phrase(opened.box)).toContain('390 linked wallets sell first');
    expect(opened.box.querySelector('.map')!.querySelectorAll('[pathLength]')).toHaveLength(60 + 1);   // кресты и кольцо
  });
});

describe('заказ', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      ok: true, tx: 'serialized', expectedOut: '495000000000000', minOut: '490000000000000',
      route: [{ dex: 'cetus', pool: '0xp', feePct: 0.25 }], quotedAt: new Date().toISOString(),
    })));
    for (const call of [chain.signTransaction, chain.executeTransaction]) call.mockReset();
  });
  /** Ответ кошелька или сети: приходит, когда скажет тест. */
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
      /** Что рисует перо, по времени. */
      drawn: () => outcome()!.querySelectorAll('[data-ink]').sort((a, b) => ms(a, '--ink-at') - ms(b, '--ink-at')),
    };
  };
  /** Слово, галочка или крест: знак узнаём по самому штриху. */
  const signs = (marks: El[]) => marks.map((el) => (el.attrs['data-ink'] === 'word' ? 'word'
    : Object.entries(STROKE).find(([, d]) => el.querySelector('.ti-stroke')?.attrs.d === d)?.[0]));

  test('кошелёк спрашивает — слова нет; подписано — sending; сеть приняла — sent с галочкой за 0,6 с', async () => {
    const order = await buy();
    expect(chain.signTransaction).toHaveBeenCalledOnce();
    expect(order.stamp()).toBeUndefined();
    expect(chain.executeTransaction).not.toHaveBeenCalled();

    await order.wallet.gives(SIGNED);
    expect(chain.executeTransaction).toHaveBeenCalledOnce();
    expect([order.stamp(), order.page.writing()]).toEqual(['sending', 'on']);
    expect(ends(order.drawn())).toBeLessThanOrEqual(600);
    // Сеть молчит — слово прежнее, сколько ни ждать.
    wait(60_000);
    expect([order.stamp(), order.page.writing()]).toEqual(['sending', undefined]);

    await order.network.gives(DONE);
    expect([order.stamp(), order.page.writing()]).toEqual(['sent', 'on']);
    expect(signs(order.drawn())).toEqual(['word', 'tick']);
    expect(ends(order.drawn())).toBeLessThanOrEqual(600);
    wait(700);
    expect(order.page.writing()).toBeUndefined();
  });

  test('сработал предел — крест, потом «not sent»; ответ не ждёт, пока допишется sending', async () => {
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

  test('отказ в кошельке — «not sent» без sending: в сеть ничего не ушло', async () => {
    const order = await buy();
    await order.wallet.fails('Rejected in wallet');
    expect(order.stamp()).toBe('not sent');
    expect(chain.executeTransaction).not.toHaveBeenCalled();
  });

  test('вторая покупка пишется заново', async () => {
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

  test('reduced motion — слово на месте сразу, без таймеров', async () => {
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

  test('вне экрана поправка ждёт показа, у каждой строки своего; показали — пишется один раз', () => {
    const screen = observe();
    const all = rows('12 linked wallets', '$13K moves it 20%', undefined);
    const page = mount(list('seen', all));
    expect(states(page.box)).toEqual(['wait', 'wait', undefined]);   // третью ещё проверяем: писать нечего
    wait(60_000);
    expect(states(page.box)).toEqual(['wait', 'wait', undefined]);
    const row = page.box.querySelectorAll('.ti-fact')[1]!.childNodes[0]!;
    screen.seen(row);
    expect(states(page.box)).toEqual(['wait', 'on', undefined]);
    expect(ends(row.querySelectorAll('[data-ink]'))).toBeLessThanOrEqual(600);
    wait(700);
    expect(states(page.box)).toEqual(['wait', undefined, undefined]);
    // Человек тянет сумму: сменился жест, а не слова.
    page.show(list('seen', all.map((fact) => ({ ...fact, state: fact.truth ? 'through' : undefined }))));
    expect(states(page.box)[1]).toBeUndefined();
    expect(states(mount(list('seen', all)).box)[1]).toBeUndefined();
    expect(states(mount(list('other coin', all)).box)[1]).toBe('wait');
  });

  test('ждущую строку можно раскрыть: её поправку это не пишет', () => {
    observe();
    const page = mount(list('unfold', rows('12 linked wallets')));
    page.show(list('unfold', rows('12 linked wallets'), 'row-0'));
    expect(page.box.querySelector('.ti-fact-more')!.textContent).toBe('detail');
    expect(states(page.box)).toEqual(['wait']);
  });

  test('без IntersectionObserver и с reduced motion всё видно сразу', () => {
    expect(states(mount(list('no observer', rows('12 linked wallets'))).box)).toEqual([undefined]);
    observe();
    tab.reduced = true;
    expect(states(mount(list('reduced', rows('12 linked wallets'))).box)).toEqual([undefined]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('вкладки', () => {
  const names = ['In hand now', 'How it trades', 'Watching'];
  const open = () => {
    const onChange = vi.fn((id: string) => page.show(tabs(id)));
    const tabs = (value: string) => <Tabs label="Wallet" value={value} onChange={onChange} items={names.map((label) => ({ id: label, label }))} />;
    const page = mount(tabs(names[0]!));
    const buttons = page.box.querySelector('.ti-tabs')!.childNodes;
    // Раскладки здесь нет: места и ширины вкладок задаём сами.
    const moves = buttons.map((el, i) => {
      const animate = vi.fn();
      Object.assign(el, { offsetLeft: [0, 130, 270][i], offsetWidth: [100, 110, 80][i], animate });
      return animate;
    });
    return { page, buttons, moves, onChange };
  };

  test('черта едет с прежней вкладки на новую за 0,16 с', () => {
    const { page, moves } = open();
    press(page.box, 'Watching');
    expect(moves.map((move) => move.mock.calls.length)).toEqual([0, 0, 1]);
    // Та же черта в координатах новой вкладки: от 0 до 100, а вкладка стоит с 270 по 350.
    expect(moves[2]!.mock.calls[0]).toEqual([
      { left: ['-270px', '0px'], right: ['250px', '0px'] },
      { duration: 160, easing: 'ease-out', pseudoElement: '::after' },
    ]);
  });

  test('пока черта едет, вкладки доступны с клавиатуры: те же кнопки, следующая нажимается сразу', () => {
    const { page, buttons, moves, onChange } = open();
    const before = [...buttons];
    press(page.box, 'How it trades');
    // Черта ещё едет: время не шло. Кнопки прежние (фокус на месте), настоящие и не выключены.
    const now = page.box.querySelector('.ti-tabs')!.childNodes;
    expect(now.every((el, i) => el === before[i] && el.nodeName === 'BUTTON')).toBe(true);
    for (const off of ['disabled', 'tabindex', 'aria-hidden', 'inert']) expect(now.filter((el) => off in el.attrs)).toEqual([]);
    expect(now.map((el) => el.attrs['aria-current'] ?? el.attrs['aria-pressed'])).toEqual(['false', 'true', 'false']);
    press(page.box, 'Watching');
    expect(onChange.mock.calls).toEqual([['How it trades'], ['Watching']]);
    expect(moves.map((move) => move.mock.calls.length)).toEqual([0, 1, 1]);
    expect(vi.getTimerCount()).toBe(0);
  });

  test('первый показ, та же вкладка и reduced motion — черта сразу на месте', () => {
    const { page, moves } = open();
    press(page.box, 'In hand now');
    tab.reduced = true;
    press(page.box, 'Watching');
    expect(moves.flatMap((move) => move.mock.calls)).toEqual([]);
  });
});

describe('кошелёк', () => {
  const report = (address: string, part: Partial<WalletReport> = {}): WalletReport => ({
    address, paperUsd: 0, handUsd: 0, positions: [], unpriced: [], diagnoses: [], mistakesUsd: 0, thinIceNotMeasured: 0, pricesMissing: 0,
    stamp: { source: 'Sui GraphQL', at: '2026-12-22T14:32:05Z' }, ...part,
  });
  const wallet = (address: string, coins: number, handUsd = 40) => report(address, {
    paperUsd: 100 * coins, handUsd: handUsd * coins,
    positions: Array.from({ length: coins }, (_, i) => ({ coinType: `${address}${i}::a::A`, symbol: 'A', amount: '1', paperUsd: 100, handUsd, note: null })),
  });
  const hand = (of?: WalletReport) => <Hand report={of} own={false} />;

  test('30 монет — за те же 0,8 с: сверху вниз, у каждой сначала зачёркнуто, потом написано', () => {
    const page = mount(hand());
    expect([page.writing(), vi.getTimerCount()]).toEqual([undefined, 0]);
    page.show(hand(wallet('0xa', 30)));
    expect(page.writing()).toBe('on');
    const marks = page.box.querySelector('[data-writing]')!.querySelectorAll('[data-ink]');
    expect(marks.map((el) => el.dataset.ink)).toEqual(Array(30).fill(['strike', 'word']).flat());
    marks.forEach((el, i) => expect(ms(el, '--ink-at')).toBeGreaterThan(i ? ms(marks[i - 1]!, '--ink-at') : -1));
    expect(ends(marks)).toBeGreaterThan(700);
    expect(ends(marks)).toBeLessThanOrEqual(801);                 // задержка и длительность округлены порознь
    wait(1_000);
    expect(page.writing()).toBeUndefined();
  });

  test('вернулись на вкладку — таблица сразу на месте; сумма стала другой — пишется', () => {
    mount(hand(wallet('0xb', 3)));
    expect(mount(hand(wallet('0xb', 3))).writing()).toBeUndefined();
    expect(mount(hand(wallet('0xb', 3, 40.2))).writing()).toBeUndefined();   // на экране те же $40
    expect(mount(hand(wallet('0xb', 3, 20))).writing()).toBe('on');
  });

  const lost = (kind: Diagnosis['kind'], day: number, costUsd: number): Diagnosis =>
    ({ kind, digest: `trade-${day}`, at: `2026-12-${day}T10:00:00Z`, symbol: 'LOFI', costUsd, estimate: false });
  const month = (address: string) => report(address, { diagnoses: [lost('fomo', 10, 420), lost('fomo', 20, 30), lost('tilt', 21, 12)] });
  const habits = (of?: WalletReport, days = 30) => <Habits report={of} days={days} own={false} />;
  /** Ряды экрана, которые пишет перо: рисунок с суммой ошибки и её сделки. */
  const written = (box: El) => box.querySelectorAll('[data-writing]').map((el) => [el.attrs['data-writing'], el.nodeName]);

  test('сделки: рисунок ошибки и сумма каждой сделки пишутся, когда их ряд попал на экран, до 0,8 с', () => {
    const screen = observe();
    const page = mount(habits());
    const plain = () => page.box.querySelector('.unseen')!.childNodes.flatMap((el) => el.childNodes.slice(1).map((name) => name.childNodes[0]!.textContent));
    // Отчёт в пути: стоят одни названия. Рисунок — только у найденной ошибки.
    expect(page.box.querySelectorAll('.ti-mistake')).toEqual([]);
    expect(plain()).toEqual(['Too big.', 'FOMO.', 'Tilt.', 'Overpaid pool.']);
    expect(written(page.box)).toEqual([]);
    page.show(habits(month('0xc')));
    expect(page.box.querySelectorAll('.ti-mistake').map((el) => el.childNodes[0]!.childNodes.length)).toEqual([1, 1]);
    expect(plain()).toEqual(['Too big.', 'Overpaid pool.']);
    const [drawing, row] = ['DIV', 'TR'].map((name) => ['wait', name]);
    expect(written(page.box)).toEqual([drawing, row, row, drawing, row]);
    wait(60_000);
    const rows = page.box.querySelectorAll('[data-writing]');
    screen.seen(rows[0]!);
    screen.seen(rows[2]!);
    expect(written(page.box).map(([state]) => state)).toEqual(['on', 'wait', 'on', 'wait', 'wait']);
    expect(rows[0]!.querySelectorAll('[data-ink]').map((el) => el.dataset.ink)).toEqual(['ring', 'word']);
    expect(ends(rows[0]!.querySelectorAll('[data-ink]'))).toBeLessThanOrEqual(800);
    expect(rows[2]!.querySelectorAll('[data-ink]').map((el) => el.textContent)).toEqual(['$420']);
    wait(900);
    expect(written(page.box)).toHaveLength(3);
    // Вернулись на вкладку: дописанное стоит на месте, остальное по-прежнему ждёт.
    expect(written(mount(habits(month('0xc'))).box)).toHaveLength(3);
  });

  test('другой период: пишется то, что изменилось, остальное стоит', () => {
    const screen = observe();
    const page = mount(habits(month('0xd'), 7));
    for (const el of page.box.querySelectorAll('[data-writing]')) screen.seen(el);
    wait(900);
    expect(written(page.box)).toEqual([]);
    page.show(habits(month('0xd'), 30));
    // FOMO: сумма стала больше и добавилась сделка 10 декабря. Прежняя сделка и остальные ошибки на месте.
    const now = page.box.querySelectorAll('[data-writing]');
    expect(now.map((el) => el.querySelectorAll('[data-ink]').at(-1)!.textContent)).toEqual(['$450 lost', '$420']);
  });

  test('журнал: видно десять сделок, остальные — по «Show all»', () => {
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

  test('reduced motion — таблица и сделки сразу готовы', () => {
    observe();
    tab.reduced = true;
    expect(mount(hand(wallet('0xe', 30))).writing()).toBeUndefined();
    expect(mount(habits(month('0xe'))).writing()).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });
});
