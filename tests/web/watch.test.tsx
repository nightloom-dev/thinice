import { readFileSync } from 'node:fs';
import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { SwapState } from '../../components/swap/send';
import { DEFAULT_LIMITS, SwapStep } from '../../components/swap/view';
import { TokenView } from '../../components/token-screen/view';
import { Wallet } from '../../components/wallet';
import { WalletTabs } from '../../components/wallet/tabs';
import { News, Since, Watch, Watching, WatchingList } from '../../components/watch';
import { addPurchase, checkCoins, compare, inWords, newsOf, remember, type Reports, snapshot } from '../../components/watch/checks';
import { addCheck, closeNews, type Coin, forget, put, readCoins, type Snapshot, unwatch, watch } from '../../components/watch/store';
import { returnedUsd, sell } from '../../lib/curve';
import { RATE_CHECKS_PER_MIN, SCREEN_STALE_MS } from '../../lib/thresholds';
import { curve, LOFI, token } from '../../e2e/mocks';
import type { ClusterReport, CurveResponse, Status } from '../../src/contracts';
import { browser, type El } from './dom.ts';
import { fontWidth } from './font';
import { text } from './text';

const place = vi.hoisted(() => ({ path: '/' }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => place.path }));

const START = '2026-12-22T12:00:00.000Z';
const page = browser();
let kept: Map<string, string>;
const opened: (() => void)[] = [];
beforeEach(() => {
  vi.setSystemTime(START);
  place.path = '/';
  kept = new Map();
  vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) });
  vi.stubGlobal('self', globalThis);                             // ссылка Next ждёт простоя браузера через self
});
afterEach(() => { for (const close of opened.splice(0)) close(); });

function mount(ui: ReactNode) {
  const box = page.doc.createElement('div');
  const root = createRoot(box as unknown as Element);
  flushSync(() => root.render(ui));
  opened.push(() => flushSync(() => root.unmount()));
  return box;
}
const all = (el: El): El[] => [el, ...el.childNodes.flatMap(all)];
/** React слушает корень, а EventTarget в Node не всплывает: событие шлём корню, цель — кнопка. */
const press = (box: El, name: string) => {
  const target = all(box).find((el) => el.tagName === 'BUTTON' && el.textContent === name)!;
  flushSync(() => box.dispatchEvent(Object.defineProperty(new Event('click'), 'target', { value: target })));
};

const SNAPSHOT: Snapshot = {
  backUsd: 400, linkedPct: 30, rights: { sellable: 'ok', mint: 'ok', freeze: 'ok', upgrade: 'warn' }, stamp: { source: 'Cetus aggregator', at: START },
};
/** Полный тип монеты в строке не помещается: в тексте — короткий, целиком он в `title`. */
const SHORT = '0xf22d…7503::LOFI::LOFI';
/** Подпись под суммой: видна и слышна только в узком списке, в разметке — всегда. */
const BACK = 'comes back if you sell first';
const COIN = { coinType: LOFI, symbol: 'LOFI', amountUsd: 500, was: SNAPSHOT };
const coin = (now?: Partial<Snapshot>, rest: Partial<Coin> = {}): Coin => ({ ...COIN, on: true, ...(now && { now: { ...SNAPSHOT, ...now } }), ...rest });
const clusters = (supplyPct: number, status: 'ok' | 'unknown' = 'ok'): ClusterReport => ({
  check: { id: 'clusters', status, title: 'Linked wallets', detail: status === 'ok' ? 'Analysed' : 'Holders were not read', source: 'Sui GraphQL' },
  clusters: [
    { id: 'g1', kind: 'linked', wallets: ['0xd1', '0xd2'], links: [], tokens: '1', supplyPct, netChange24h: '0', valueUsd: null },
    { id: 'g2', kind: 'creator', wallets: ['0xd3'], links: [], tokens: '1', supplyPct: 9, netChange24h: '0', valueUsd: null },
  ],
  largestHolder: null, analysedWallets: 100, stamp: { source: 'Sui GraphQL', at: START },
});
const reports = (part: Partial<Reports> = {}): Reports => ({ token: { data: token() }, curve: { data: curve }, clusters: { data: clusters(30) }, ...part });
const down = { error: { code: 'UPSTREAM_UNAVAILABLE', message: 'Data source is unavailable' } } as const;
/** Та же монета, но пул вдвое мельче: за те же монеты дают вдвое меньше. */
const thinner: CurveResponse = { ...curve, sell: curve.sell.map((point) => ({ ...point, usd: point.usd / 2 })) };
/** Пул с постоянным произведением: в нём столько долларов и монет. */
const pool = (usd: number, tokens: number, at: string): CurveResponse =>
  ({ ...curve, sell: curve.sell.map((point) => ({ ...point, usd: (usd * point.tokens) / (tokens + point.tokens) })), stamp: { ...curve.stamp, at } });
const [LATER, LATEST] = ['2026-12-22T12:30:00.000Z', '2026-12-22T13:00:00.000Z'];
const at = (time: string, data = curve) => reports({ curve: { data: { ...data, stamp: { ...data.stamp, at: time } } } });
const COUNTED = 'Only buys made on this site. Sales are not subtracted.';
/** Сервер без сети: отвечает на маршруты готовыми отчётами. */
const server = (answers = reports()) => vi.fn(async (url: RequestInfo | URL) => {
  const { data, error } = answers[/api\/(token|curve|clusters)/.exec(String(url))![1] as keyof Reports];
  return Response.json(data ?? { error }, { status: data ? 200 : 503 });
});

describe('список в браузере', () => {
  test('добавить и убрать; второй раз та же монета не добавляется и «было» не теряет', () => {
    expect(readCoins()).toEqual([]);
    expect(watch(COIN)).toBe(true);
    watch({ ...COIN, coinType: '0x2::b::B' });
    watch({ ...COIN, amountUsd: 9_000, was: { ...SNAPSHOT, backUsd: 1 } });
    expect(readCoins()).toEqual([coin(), { ...coin(), coinType: '0x2::b::B' }]);
    unwatch(LOFI);
    expect(readCoins().map(({ coinType }) => coinType)).toEqual(['0x2::b::B']);
  });

  test('испорченная запись: целые монеты остаются, остальное отброшено, экран не падает', () => {
    const broken = [
      null, 7, 'x', {}, { ...coin(), amountUsd: '500' }, { ...coin(), was: undefined }, { ...coin(), was: { ...SNAPSHOT, rights: {} } },
      { ...coin(), was: { ...SNAPSHOT, stamp: { source: 'x', at: 'yesterday' } } }, { ...coin(), now: { backUsd: 1 } }, { ...coin(), tokens: -1 }, { ...coin(), lookedUsd: '500' },
      { ...coin(), was: { ...SNAPSHOT, rights: { ...SNAPSHOT.rights, mint: 'fine' } } },
    ];
    kept.set('watch', JSON.stringify([...broken, coin()]));
    expect(readCoins()).toEqual([coin()]);
    for (const raw of ['{', '', 'null', '{"a":1}', '"text"', '5']) {
      kept.set('watch', raw);
      expect(readCoins()).toEqual([]);
      expect(mount(<Watching />).textContent).toContain('nothing yet');
    }
    expect(watch(COIN)).toBe(true);
    expect(readCoins()).toEqual([coin()]);
  });

  test('хранилище закрыто: список пуст, а «Watch» говорит, что запомнить нельзя', () => {
    const closed = () => { throw new DOMException('denied', 'SecurityError'); };
    vi.stubGlobal('localStorage', { getItem: closed, setItem: closed });
    expect(mount(<Watching />).textContent).toContain('This browser is not watching any coins.');
    const box = mount(<Watch coinType={LOFI} symbol="LOFI" amountUsd={500} reports={reports()} />);
    press(box, 'Watch');
    expect(box.textContent).toBe('WatchThis browser does not let us keep the list.');
  });

  test('кнопка: ждёт все отчёты, потом «Watch» и «Stop watching»', () => {
    const button = (part: Partial<Reports>) => html(<Watch coinType={LOFI} symbol="LOFI" amountUsd={500} reports={reports(part)} />);
    expect(button({ clusters: {} })).toContain('disabled');
    expect(button({ clusters: down })).not.toContain('disabled');
    const box = mount(<Watch coinType={LOFI} symbol="LOFI" amountUsd={500} reports={reports()} />);
    press(box, 'Watch');
    expect(readCoins()).toMatchObject([{ coinType: LOFI, amountUsd: 500, on: true, was: { backUsd: returnedUsd(curve, 500), linkedPct: 30 } }]);
    press(box, 'Stop watching');
    expect(readCoins()).toEqual([]);
    expect(box.textContent).toBe('Watch');
  });
});

describe('было — стало', () => {
  test('снимок из отчётов: сумма из кривой, доля связанных без создателя, права', () => {
    const { rights, sellable } = token();
    const status = (id: string) => rights.checks.find((check) => check.id === id)!.status;
    expect(snapshot(reports(), { amountUsd: 500 })).toEqual({
      backUsd: returnedUsd(curve, 500), linkedPct: 30, stamp: curve.stamp, why: undefined,
      rights: { sellable: sellable.status, mint: status('mint'), freeze: status('freeze'), upgrade: status('upgrade') },
    });
    const tokens = curve.buy[5]!.tokens;
    expect(snapshot(reports(), { amountUsd: 500, tokens }).backUsd).toBe(sell(curve, tokens));
  });

  test('продать нельзя или рынка нет — это $0; источник не ответил — это не ноль', () => {
    const blocked = token();
    blocked.sellable = { ...blocked.sellable, status: 'danger' };
    expect(snapshot(reports({ token: { data: blocked } }), COIN).backUsd).toBe(0);
    expect(snapshot(reports({ curve: { error: { code: 'NO_MARKET', message: 'No pool' } } }), COIN).backUsd).toBe(0);
    expect(snapshot(reports({ curve: down }), COIN)).toMatchObject({ backUsd: null, why: 'Data source is unavailable' });
    expect(snapshot(reports({ clusters: { data: clusters(30, 'unknown') } }), COIN)).toMatchObject({ linkedPct: null, why: 'Linked wallets were not fully checked.' });
    // Купили, но сеть не сказала сколько: сумма новой покупки за старую не сойдёт.
    expect(snapshot(reports(), { amountUsd: 500, boughtAt: START })).toMatchObject({ backUsd: null, why: 'The network did not say how many coins you got.' });
  });

  test('что изменилось — названо: группа, права, сумма; дрожь в пределах «держит» — не новость', () => {
    const now = { ...SNAPSHOT, backUsd: 103, linkedPct: 12, rights: { ...SNAPSHOT.rights, sellable: 'danger' as const } };
    const found = compare(SNAPSHOT, now);
    expect(inWords(found)).toBe('Linked wallets now hold 12% of supply, not 30%. Selling got worse. Less comes back.');
    expect(found.sum).toEqual({ amount: 400, back: 103 });
    expect(compare(SNAPSHOT, { ...SNAPSHOT, backUsd: 600 }).changes).toEqual(['More comes back.']);
    expect(inWords(compare(SNAPSHOT, { ...SNAPSHOT, backUsd: 392, linkedPct: 30.5 }))).toBe('Nothing changed.');
  });

  test('право изменилось — фразой, без слов статуса; куда — по порядку ok, warn, danger', () => {
    const said = (id: 'mint' | 'sellable', before: Status, after: Status) => {
      const [was, now] = [before, after].map((status) => ({ ...SNAPSHOT, rights: { ...SNAPSHOT.rights, [id]: status } })) as [Snapshot, Snapshot];
      const { rights, worse } = compare(was, now);
      return [...rights, worse];
    };
    for (const [low, high] of [['ok', 'warn'], ['ok', 'danger'], ['warn', 'danger']] as const) {
      expect(said('mint', low, high)).toEqual(['Mint rights got worse.', true]);
      expect(said('mint', high, low)).toEqual(['Mint rights look better.', false]);
      expect(said('sellable', high, low)).toEqual(['Selling looks better.', false]);
    }
  });

  test('мелкая доля: на экране то же число — не новость, другое — новость', () => {
    const linked = (before: number, after: number) => inWords(compare({ ...SNAPSHOT, linkedPct: before }, { ...SNAPSHOT, linkedPct: after }));
    expect([linked(0.0131, 0.0105), linked(0.0105, 0.0131), linked(0.004, 0.002)]).toEqual(Array(3).fill('Nothing changed.'));
    expect(linked(0.002, 0.05)).toBe('Linked wallets now hold 0.05% of supply, not under 0.01%.');
    expect(linked(0.05, 0.002)).toBe('Linked wallets now hold under 0.01% of supply, not 0.05%.');
  });

  test('не проверили — «Could not compare», а не «Nothing changed»', () => {
    const found = compare(SNAPSHOT, { ...SNAPSHOT, backUsd: null, rights: { ...SNAPSHOT.rights, mint: 'unknown' } });
    expect(found.changes).toEqual([]);
    expect(inWords(found, 'Data source is unavailable')).toBe('Could not compare: mint rights, what comes back. Data source is unavailable');
    const why = 'Linked wallets were not fully checked.';
    const both = { ...SNAPSHOT, linkedPct: null, rights: { ...SNAPSHOT.rights, mint: 'unknown' as const } };
    expect(inWords(compare(SNAPSHOT, both), why)).toBe(`Could not compare: mint rights. ${why}`);
    expect(inWords(compare({ ...SNAPSHOT, linkedPct: null }, SNAPSHOT))).toBe('Could not compare: linked wallets.');
  });

  test('чего не знали в первый раз, сравниваем со следующей проверкой', () => {
    watch({ ...COIN, was: { ...SNAPSHOT, linkedPct: null } });
    addCheck(LOFI, SNAPSHOT);
    expect(readCoins()[0]!.was!.linkedPct).toBeNull();
    addCheck(LOFI, { ...SNAPSHOT, linkedPct: 10 });
    expect(newsOf(readCoins()[0]!)?.changes).toEqual(['Linked wallets now hold 10% of supply, not 30%.']);
  });
});

describe('вкладка Watching', () => {
  const list = (...coins: Coin[]) => html(<WatchingList coins={coins} />);
  test('изменилось: старая сумма зачёркнута, новая пером, и сказано что', () => {
    const markup = list(coin({ backUsd: 103 }), coin({}, { coinType: '0x2::b::B', symbol: 'B' }));
    expect(text(markup)).toContain('Watching 2 coins, less comes back from 1 $297 less comes back than at first.');
    expect(text(markup)).toContain(`If you buy for $500. Less comes back. ${SHORT} was $400 $103 ${BACK} Stop watching`);
    // «was» — мелкой печатью, черта его не задевает.
    expect(markup).toMatch(/<span class="ti-nowrap"><span class="print-base">was <\/span><span class="ti-struck">\$400<svg/);
    expect(text(markup)).toContain(`If you buy for $500. Nothing changed. 0x2::b::B $400 ${BACK} Stop watching`);
  });

  test('заголовок говорит, что изменилось: меньше, больше, а сумма прежняя — сколько монет', () => {
    const say = (...backs: number[]) => text(list(...backs.map((backUsd, i) => coin({ backUsd }, { coinType: `0x${i}::a::A` }))));
    expect(say(103, 200, 400)).toContain('Watching 3 coins, less comes back from 2 $497 less comes back than at first.');
    expect(say(600, 400)).toContain('Watching 2 coins, more comes back from 1 $200 more comes back than at first.');
    // И те и другие: потеря названа, итог по всем с ней не спорит.
    expect(say(300, 900)).toContain('Watching 2 coins, less comes back from 1 $400 more comes back in total than at first.');
    expect(text(list(coin({ linkedPct: 12 }), coin({}, { coinType: '0x2::b::B' })))).toContain('Watching 2 coins, 1 changed 1 coin changed. Check now');
  });

  test('меньше доллара — с центами: и прошлая сумма, и новая, и разница', () => {
    const cheap = coin({ backUsd: 0.4 }, { amountUsd: 1, was: { ...SNAPSHOT, backUsd: 0.97 } });
    expect(text(list(cheap))).toContain('$0.57 less comes back than at first.');
    expect(text(list(cheap))).toContain(`${SHORT} was $0.97 $0.40 ${BACK}`);
    put(cheap);
    expect(mount(<News />).textContent).toContain('LOFI: Less comes back. $0.97 $0.40 back for $1, if you sell first.');
    // Следим за монетами на руках: их цена — та же, что на экране монеты.
    const held = coin({}, { amountUsd: 0.3, tokens: 5 });
    expect(text(list(held))).toContain('You hold $0.30.');
    expect(text(html(<Since coin={held} />))).toContain('You looked at $0.30');
  });

  test('право стало хуже — заголовок об этом, деньги во фразе; в строке право отдельно и печатью, не серым', () => {
    const rights = (part: Partial<Snapshot['rights']>) => ({ rights: { ...SNAPSHOT.rights, ...part } });
    const markup = list(coin({ backUsd: 103 }), coin(rights({ mint: 'warn' }), { coinType: '0x2::b::B' }));
    expect(text(markup)).toContain('Watching 2 coins, rights got worse on 1 $297 less comes back than at first.');
    expect(markup).toContain('<span class="print-row">Mint rights got worse.</span>');
    expect(text(markup)).toContain(`Mint rights got worse. If you buy for $500. 0x2::b::B $400 ${BACK} Stop watching`);
    expect(readFileSync('components/ink/screens.css', 'utf8')).toContain('.watching .ti-log th .print-row { color: var(--ink); }');
    expect(text(list(coin(rights({ upgrade: 'danger' }))))).toContain('rights got worse on 1');
    // Стало лучше — не тревога, но в строке названо так же.
    const better = list(coin({ ...rights({ upgrade: 'ok' }), backUsd: 103 }));
    expect(text(better)).toContain('Watching 1 coin, less comes back from 1');
    expect(better).toContain('<span class="print-row">Upgrade rights look better.</span>');
  });

  test('новости — одной фразой: права, потом сумма; закрыли одну — «New» и только оставшееся; закрыли все — слова о списке', () => {
    const mint = { rights: { ...SNAPSHOT.rights, mint: 'warn' as const } };
    put(coin({ backUsd: 103 }));
    put(coin(mint, { coinType: '0x2::b::B' }));
    const said = () => [mount(<WalletTabs value="watching" own base="/w" />).textContent, text(list(...readCoins()))];
    let [tab, phrase] = said();
    expect(tab).toContain('Watching 2 new');
    expect(phrase).toContain('$297 less comes back than at first. Rights got worse on 1, less comes back from 1. Check now');
    closeNews('0x2::b::B');
    [tab, phrase] = said();
    expect(tab).toContain('Watching 1 new');
    expect(phrase).toContain('$297 less comes back than at first. New: less comes back from 1. Check now');
    closeNews(LOFI);
    [tab, phrase] = said();
    expect(tab).not.toContain('new');
    expect(phrase).toContain('$297 less comes back than at first. The list is kept only in this browser.');
  });

  test('фраза не повторяет пера; счёт монет — только когда ни права, ни «меньше» не названы', () => {
    const mint = { rights: { ...SNAPSHOT.rights, mint: 'warn' as const } };
    // Слова пера, потом фраза под ним.
    const said = (...coins: Coin[]) => text(list(...coins)).match(/Watching \d+ coins?, (.*?) Check now/)![1];
    expect(said(coin({ ...mint, backUsd: 103 }))).toBe('rights got worse on 1 $297 less comes back than at first. Rights got worse on 1, less comes back from 1.');
    expect(said(coin(mint))).toBe('rights got worse on 1 The list is kept only in this browser.');
    expect(said(coin({ backUsd: 103 }))).toBe('less comes back from 1 $297 less comes back than at first. The list is kept only in this browser.');
    expect(said(coin({ backUsd: 600 }), coin({ linkedPct: 12 }, { coinType: '0x2::b::B' }))).toBe('more comes back from 1 $200 more comes back than at first. 2 coins changed.');
    // Новость об одной закрыта: у пера — с первой проверки, у фразы — только новое.
    const seen = { ...SNAPSHOT, ...mint };
    expect(said(coin(mint, { seen }), coin(mint, { coinType: '0x2::b::B' }))).toBe('rights got worse on 2 New: rights got worse on 1.');
  });

  test('место под самую длинную фразу занято заранее, и ужатые слова пером заголовка не сокращают: кнопка под ними не прыгает', () => {
    const sheet = readFileSync('components/ink/screens.css', 'utf8');
    const places = [...sheet.matchAll(/^@container \(max-width: (\d+)px\) \{ \.watching \.print-lead \{ min-height: (\d)lh; \} \}$/gm)].map(([, to, lines]) => [Number(to), Number(lines)] as const);
    const reserved = (width: number) => places.findLast(([to]) => width <= to)?.[1] ?? 1;
    // Одиннадцать монет: у девяти меньше, у двух больше, чем в первый раз, но меньше, чем в закрытой новости.
    const mint = { rights: { ...SNAPSHOT.rights, mint: 'warn' as const } };
    const coins = Array.from({ length: 11 }, (_, i) => coin({ ...mint, backUsd: i < 9 ? 10 : 13_000 },
      { coinType: `0x${i}::a::A`, was: { ...SNAPSHOT, backUsd: 12_345 }, seen: { ...SNAPSHOT, backUsd: 90_000 } }));
    const phrase = text(list(...coins)).match(/on 11 (.*?) Check now/)![1]!;
    expect(phrase).toBe('$109,705 less comes back in total than at first. New: rights got worse on 11, less comes back from 11.');
    const print = fontWidth('public/fonts/besley-400.ttf');
    for (let width = 280; width <= 1400; width++) {
      const size = Math.min(22, Math.max(18, width * 0.023));
      let [lines, line] = [1, ''];
      for (const word of phrase.split(' ')) {
        if (line && print(`${line} ${word}`) * size > width) [lines, line] = [lines + 1, word];
        else line = line ? `${line} ${word}` : word;
      }
      expect(reserved(width), `${width}px`).toBeGreaterThanOrEqual(lines);
    }
    expect(sheet.match(/\.watching \.ti-say\.ti-pen-tilt \{ height: calc\([\d.]+ \* max\(40px, 9\.6cqw\) - \.\d+em\); \}/g)).toHaveLength(2);
  });

  test('действия монеты — одним рядом с переносом, слева; на широком списке у них своя строка под монетой', () => {
    const sheet = readFileSync('components/ink/screens.css', 'utf8');
    expect(sheet).toContain('.watching .ti-log-do { display: flex; flex-wrap: wrap; gap: 24px var(--space-3); text-align: left; }');
    expect(sheet).toContain('.watching .ti-log .ti-log-do { grid-column: 2 / -1; width: auto; padding-top: 0; }');
    const cell = list(coin({ backUsd: 103 }, { boughtAt: START })).match(/<td class="ti-log-do">.*?<\/td>/s)![0];
    expect([...cell.matchAll(/<button[^>]*>([^<]*)</g)].map(([, name]) => name)).toEqual(['Stop watching', 'Close news', 'Forget this purchase']);
  });

  test('новость после «Close»: «меньше» во фразе — от закрытой новости, как в строке под шапкой', () => {
    const said = () => [mount(<News />).textContent, text(list(...readCoins()))];
    put(coin({ backUsd: 103 }));
    closeNews(LOFI);
    addCheck(LOFI, { ...SNAPSHOT, backUsd: 200 });
    let [line, phrase] = said();
    expect(line).toContain('LOFI: More comes back.');
    expect(phrase).toContain('$200 less comes back than at first. 1 coin changed. Check now');
    // И наоборот: больше, чем в первый раз, но меньше, чем в закрытой новости.
    addCheck(LOFI, { ...SNAPSHOT, backUsd: 900 });
    closeNews(LOFI);
    addCheck(LOFI, { ...SNAPSHOT, backUsd: 600 });
    [line, phrase] = said();
    expect(line).toContain('LOFI: Less comes back.');
    expect(phrase).toContain('$200 more comes back than at first. New: less comes back from 1. Check now');
  });

  test('«Close news» в строке: только у монеты с новостью; закрыли — счётчик, фраза и строка под шапкой о ней молчат', () => {
    const fresh = { ...SNAPSHOT, stamp: { ...SNAPSHOT.stamp, at: new Date().toISOString() } };
    put(coin(fresh, { coinType: '0x3::c::C', symbol: 'C' }));
    put(coin({ ...fresh, backUsd: 200 }, { coinType: '0x2::b::B', symbol: 'B' }));
    put(coin({ ...fresh, backUsd: 103 }));
    const box = mount(<><WalletTabs value="watching" own base="/w" /><Watching /></>);
    const buttons = () => all(box).filter((el) => el.tagName === 'BUTTON' && el.textContent === 'Close news').map((el) => el.attrs['aria-label']);
    expect(buttons()).toEqual(['Close news about LOFI', 'Close news about B']);
    expect(box.textContent).toContain('Watching 2 new');
    press(box, 'Close news');
    expect(buttons()).toEqual(['Close news about B']);
    expect(page.doc.activeElement?.attrs['aria-label']).toBe('Watching');
    expect(box.textContent).toContain('Watching 1 new');
    expect(box.textContent).toContain('New: less comes back from 1.');
    // Что стало с первой проверки, в списке остаётся: закрыта новость, а не сравнение.
    expect(box.textContent).toContain('$400$103');
    press(box, 'Close news');
    expect(buttons()).toEqual([]);
    expect(box.textContent).not.toMatch(/\d new/);
    expect(box.textContent).toContain('The list is kept only in this browser.');
    for (const close of opened.splice(0)) close();
    expect(mount(<News />).textContent).toBe('');
  });

  test('в строке — короткий тип и короткая причина: ни полного адреса, ни служебного текста проверки', () => {
    const now = snapshot(reports({ clusters: { data: clusters(30, 'unknown') } }), COIN);
    const markup = list(coin(now));
    // Причина сама называет связанные кошельки: второй раз подряд их нет.
    expect(text(markup)).toContain(`If you buy for $500. More comes back. Linked wallets were not fully checked. ${SHORT} `);
    expect(text(markup)).not.toContain('Holders were not read');
    expect(text(markup)).not.toContain(LOFI);
    expect(markup).toContain(`<code title="${LOFI}">`);
  });

  test('на узком экране заголовков колонок нет: у суммы своя подпись, у вкладки — число', () => {
    const [screens, system] = ['screens', 'system'].map((name) => readFileSync(`components/ink/${name}.css`, 'utf8')) as [string, string];
    expect(system).toMatch(/@container \(max-width: 820px\) \{\s*\.ti-log thead \{ display: none; \}/);
    // Подпись одна и стоит в разметке (`unit` у Log), не в CSS: иначе она звучала бы дважды.
    expect(screens).not.toContain('comes back if you sell first');
    expect(system).not.toMatch(/\.ti-tabs-line \.pen-small[^{]*\{ display: none/);
    put(coin({ backUsd: 103 }));
    expect(mount(<WalletTabs value="hand" own base="/w" />).textContent).toContain('Watching 1 new');
  });

  test('на 375 px «was», прошлая сумма и новая стоят в одну строку', () => {
    const system = readFileSync('components/ink/system.css', 'utf8');
    expect(system).toContain('.ti-log tbody .ti-log-print { grid-column: 1; width: auto; margin-top: 4px; font-size: 22px; } .ti-pair { gap: 14px; } .ti-pair > .ti-pen { font-size: 38px; }');
    const [print, pen] = [fontWidth('public/fonts/besley-400.ttf'), fontWidth('public/fonts/nanum-pen.ttf')];
    // Поля страницы — по 20 px. Кривая кончается на $20,000, запас — ещё разряд.
    expect(print('was ') * 16 + print('$200,000') * 22 + 14 + pen('$200,000') * 38).toBeLessThanOrEqual(375 - 2 * 20);
  });

  test('«all quiet» — только когда всё сравнили и ничего не изменилось', () => {
    expect(text(list(coin({}), coin({ backUsd: 401 })))).toContain('Watching 2 coins, all quiet');
    expect(text(list(coin()))).toContain('Watching 1 coin, no new check yet');
    for (const part of [list(coin({}), coin()), list(coin({ backUsd: null, why: 'Data source is unavailable' }))]) {
      expect(text(part)).toContain('not fully checked');
      expect(text(part)).not.toContain('all quiet');
    }
    expect(text(list(coin({ backUsd: null })))).toContain(`Not checked ${BACK} Stop watching`);
  });

  test('пусто, ещё не прочитали, идёт проверка', () => {
    expect(text(list())).toBe('Watching nothing yet This browser is not watching any coins. Open a coin and press Watch. Check a coin');
    expect(list()).toMatch(/<a [^>]*href="\/check"[^>]*>Check a coin<\/a>/);
    expect(text(html(<WatchingList />))).toBe('Watching reading the list');
    const busy = html(<WatchingList coins={[coin()]} progress={{ done: 0, all: 1 }} />);
    expect(text(busy)).toContain('checking them now');
    expect(text(busy)).toContain('Checking 1 of 1.');
    expect(busy).toMatch(/<button[^>]*disabled=""[^>]*>Check now/);
    expect(text(list(coin()))).toContain('We check when you open this page.');
  });

  test('открыли вкладку: проверено то, что устарело; «Check now» — всё, «Stop watching» убирает', async () => {
    watch(COIN);
    vi.setSystemTime(Date.parse(START) + SCREEN_STALE_MS);
    watch({ ...COIN, coinType: '0x2::b::B', symbol: 'B', was: { ...SNAPSHOT, stamp: { source: 'x', at: new Date().toISOString() } } });
    vi.setSystemTime(Date.now() + 1);
    const request = server(reports({ curve: { data: { ...thinner, stamp: { ...curve.stamp, at: new Date().toISOString() } } } }));
    vi.stubGlobal('fetch', request);
    const asked = () => request.mock.calls.filter(([url]) => String(url).includes('/api/curve')).map(([url]) => decodeURIComponent(String(url).split('type=')[1]!));
    const box = mount(<Watching />);
    await flushSync(() => vi.advanceTimersByTimeAsync(1));
    expect(asked()).toEqual([LOFI]);
    press(box, 'Check now');
    await flushSync(() => vi.advanceTimersByTimeAsync(1));
    expect(asked()).toEqual([LOFI, '0x2::b::B', LOFI]);
    press(box, 'Stop watching');
    expect(readCoins().map(({ symbol }) => symbol)).toEqual(['LOFI']);
    expect(page.doc.activeElement?.attrs['aria-label']).toBe('Watching');
  });

  test('проверки по одной и не больше предела сервера в минуту', async () => {
    const coins = Array.from({ length: 25 }, (_, i) => ({ ...COIN, coinType: `0x${i}::a::A` }));
    vi.setSystemTime(Date.parse(START) + 3_600_000);              // запросы прошлых тестов уже не в счёт
    const sent: { at: number; coin: string }[] = [];
    let [open, most] = [0, 0];
    const answer = server();
    const request: typeof fetch = async (url) => {
      const { searchParams } = new URL(String(url), 'http://x');
      sent.push({ at: Date.now(), coin: searchParams.get('type')! });
      most = Math.max(most, ++open);
      await new Promise((done) => setTimeout(done, 100));
      open--;
      return answer(url);
    };
    const steps: number[] = [];
    const done = checkCoins(coins, { signal: new AbortController().signal, onStep: (index) => steps.push(index), request });
    await vi.advanceTimersByTimeAsync(600_000);
    await done;
    expect(steps).toEqual(coins.map((_, i) => i));
    expect(most).toBe(3);                                         // три отчёта одной монеты
    expect(sent.map(({ coin: type }) => type)).toEqual(coins.flatMap(({ coinType }) => [coinType, coinType, coinType]));
    for (const { at } of sent) expect(sent.filter((other) => other.at >= at && other.at < at + 60_000).length).toBeLessThanOrEqual(RATE_CHECKS_PER_MIN);
  });

  test('ушли со страницы — следующую монету не спрашиваем', async () => {
    const stop = new AbortController();
    const request = server();
    vi.setSystemTime(Date.parse(START) + 7_200_000);
    await checkCoins([COIN, { ...COIN, coinType: '0x2::b::B' }], { signal: stop.signal, onStep: () => stop.abort(), request });
    expect(request).not.toHaveBeenCalled();
  });
});

describe('новость под шапкой', () => {
  test('что случилось, обе суммы, ссылка; закрыли — нет, изменилось снова — опять есть', () => {
    watch({ ...COIN, was: snapshot(reports(), COIN) });
    const box = mount(<News />);
    remember(LOFI, reports());
    flushSync(() => {});
    expect(box.textContent).toBe('');
    flushSync(() => remember(LOFI, reports({ curve: { data: thinner }, clusters: { data: clusters(12) } })));
    expect(box.textContent).toContain('LOFI: Linked wallets now hold 12% of supply, not 30%. Less comes back.');
    const sums = box.querySelector('.ti-nowrap')!;
    expect(sums.querySelector('.ti-struck')).not.toBeNull();
    expect(all(box).find((el) => el.tagName === 'A')!.attrs.href).toContain('/t/');
    press(box, 'Close');
    expect(box.textContent).toBe('');
    flushSync(() => remember(LOFI, reports({ curve: { data: thinner }, clusters: { data: clusters(12) } })));
    expect(box.textContent).toBe('');
    flushSync(() => remember(LOFI, reports({ curve: { data: thinner }, clusters: { data: clusters(5) } })));
    expect(box.textContent).toContain('LOFI: Linked wallets now hold 5% of supply, not 12%.');
  });

  test('у сумм — за что они и условие «if you sell first»; без сумм условия нет', () => {
    put(coin({ backUsd: 103 }));
    expect(mount(<News />).textContent).toContain('LOFI: Less comes back. $400 $103 back for $500, if you sell first.');
    // Куплено здесь или смотрели «Holding»: сумма — за монеты на руках, а не за новую покупку, как у «You sell first» на экране монеты.
    for (const held of [{ boughtAt: START }, { tokens: 1_000 }]) {
      put(coin({ backUsd: 103 }, held));
      expect(mount(<News />).textContent).toContain('LOFI: Less comes back. $400 $103 back for the tokens you hold, if you sell first.');
    }
    put(coin({ linkedPct: 12 }));
    expect(mount(<News />).textContent).not.toContain('sell first');
  });

  test('на телефоне кнопки новости — по словам: «Close» во всю ширину выглядел бы главной', () => {
    const phone = readFileSync('components/ink/system.css', 'utf8').match(/@media \(max-width: 720px\) \{ \.ti-notice .*/)![0];
    expect(phone).toBe('@media (max-width: 720px) { .ti-notice .ti-row { width: 100%; } }');
  });

  test.each([
    [`/t/${encodeURIComponent(LOFI)}`, false], [`/t/${LOFI}`, false], [`/t/${encodeURIComponent('0x2::b::B')}`, true],
    [`/t/${encodeURIComponent(LOFI)}/map`, true], ['/w', true],
  ])('%s: «See it» есть — %s; «Close» есть всегда', (path, shown) => {
    place.path = path;
    put(coin({ backUsd: 103 }));
    const names = all(mount(<News />)).filter((el) => ['A', 'BUTTON'].includes(el.tagName)).map((el) => el.textContent);
    expect(names).toEqual(shown ? ['See it', 'Close'] : ['Close']);
  });

  test('на вкладке Watching строки нет: она повторяла бы список; на остальных вкладках — есть', () => {
    put(coin({ backUsd: 103 }));
    const line = 'LOFI: Less comes back.';
    const box = page.doc.createElement('div');
    const root = createRoot(box as unknown as Element);
    opened.push(() => flushSync(() => root.unmount()));
    const open = (tab: string, own = true) => {
      flushSync(() => root.render(<><News /><Wallet address={`0x${'a1'.repeat(32)}`} own={own} tab={tab} /></>));
      return box.textContent;
    };
    expect(open('hand')).toContain(line);
    expect(open('watching')).not.toContain(line);
    expect(box.textContent).toContain('less comes back from 1');
    expect(open('trades')).toContain(line);
    // Чужой кошелёк с тем же адресом страницы открывает «In hand now»: списка на экране нет, строка нужна.
    expect(open('watching', false)).toContain(line);
  });

  /** Событие страницы: указатель или фокус. `to` — куда ушёл фокус. */
  const act = (type: string, to: El | null = null) => flushSync(() => {
    if (type.startsWith('focus')) page.doc.activeElement = to;
    page.doc.dispatchEvent(Object.assign(new Event(type), { relatedTarget: to }));
  });
  const field = (tag: string, type?: string) => Object.assign(page.doc.createElement(tag), { type });
  const writing = (box: El) => box.querySelector('[data-writing]');
  const fresh = (rest: Partial<Coin>) => flushSync(() => put(coin({ backUsd: 103 }, rest)));

  test.each(['pointerup', 'pointercancel'])('пока зажат указатель, строка ждёт; %s — выезжает', (end) => {
    const box = mount(<News />);
    act('pointerdown');
    fresh({ symbol: end });
    expect(box.textContent).toBe('');
    vi.advanceTimersByTime(60_000);
    expect(box.textContent).toBe('');
    act(end);
    expect(box.textContent).toContain(`${end}: Less comes back.`);
    expect(writing(box)).not.toBeNull();
  });

  test('пока фокус в поле ввода, строка ждёт, и на пути в соседнее поле тоже; ушёл — выезжает', () => {
    const [input, area] = [field('input', 'text'), field('textarea')];
    page.doc.activeElement = input;                               // поле в фокусе ещё до новости и до строки
    const box = mount(<News />);
    fresh({ symbol: 'TYPED' });
    expect(box.textContent).toBe('');
    page.doc.activeElement = null;
    flushSync(() => page.doc.dispatchEvent(Object.assign(new Event('focusout'), { relatedTarget: area })));
    expect(box.textContent).toBe('');
    act('focusin', area);
    expect(box.textContent).toBe('');
    act('focusout');
    expect(box.textContent).toContain('TYPED: Less comes back.');
  });

  test('ползунок после перетаскивания остаётся в фокусе — это не ввод', () => {
    const box = mount(<News />);
    page.doc.activeElement = field('input', 'range');
    act('pointerdown');
    fresh({ symbol: 'RANGE' });
    expect(box.textContent).toBe('');
    act('pointerup');
    expect(box.textContent).toContain('RANGE: Less comes back.');
  });

  test('строка уже на экране: начали тянуть — стоит, и до конца не меняется', () => {
    const box = mount(<News />);
    fresh({ symbol: 'FIRST' });
    act('pointerdown');
    fresh({ symbol: 'SECOND' });
    expect(box.textContent).toContain('FIRST: Less comes back.');
    act('pointerup');
    expect(box.textContent).toContain('SECOND: Less comes back.');
  });

  test('0,9 с: выезжает, потом зачёркивается старая сумма и пишется новая; на другой странице — сразу на месте', () => {
    fresh({ symbol: 'ORDER' });
    const box = mount(<News />);
    const marks = writing(box)!.querySelectorAll('[data-ink]');
    expect(marks.map((el) => el.dataset.ink)).toEqual(['slide', 'strike', 'word']);
    const at = (el: El, name: string) => parseInt(el.vars[name]!, 10);
    marks.forEach((el, i) => i && expect(at(el, '--ink-at')).toBeGreaterThanOrEqual(at(marks[i - 1]!, '--ink-at') + at(marks[i - 1]!, '--ink-for')));
    expect(at(marks[2]!, '--ink-at') + at(marks[2]!, '--ink-for')).toBeLessThanOrEqual(900);
    vi.advanceTimersByTime(1_000);
    expect(writing(box)).toBeNull();
    expect(writing(mount(<News />))).toBeNull();
  });

  test('reduced motion — строка сразу на месте', () => {
    page.reduced = true;
    fresh({ symbol: 'REDUCED' });
    const box = mount(<News />);
    expect(box.textContent).toContain('REDUCED: Less comes back.');
    expect(writing(box)).toBeNull();
  });

  test('закрыли новость неполной проверки — следующая перемена не потеряна', () => {
    const news = () => newsOf(readCoins()[0]!)?.changes;
    const blocked = token();
    blocked.sellable = { ...blocked.sellable, status: 'danger' };
    const was = snapshot(reports(), COIN);
    watch({ ...COIN, was });
    remember(LOFI, reports({ token: down, curve: down, clusters: { data: clusters(12) } }));
    expect(news()).toEqual(['Linked wallets now hold 12% of supply, not 30%.']);
    closeNews(LOFI);
    expect(news()).toBeUndefined();
    remember(LOFI, reports({ token: { data: blocked }, clusters: { data: clusters(12) } }));
    expect(news()).toEqual(['Selling got worse.', 'Less comes back.']);
    // Закрыли и эту, потом ещё одну неполную: сравниваем с последним, что видели, а не с первым снимком.
    closeNews(LOFI);
    remember(LOFI, reports({ token: down, curve: down, clusters: { data: clusters(5) } }));
    expect(news()).toEqual(['Linked wallets now hold 5% of supply, not 12%.']);
    closeNews(LOFI);
    remember(LOFI, reports({ token: { data: blocked }, clusters: { data: clusters(5) } }));
    expect(news()).toBeUndefined();
  });

  test('чего не знали ни в первый раз, ни при закрытии, сравниваем со следующей проверкой', () => {
    watch({ ...COIN, was: { ...SNAPSHOT, linkedPct: null } });
    addCheck(LOFI, { ...SNAPSHOT, linkedPct: null, backUsd: 103 });
    closeNews(LOFI);
    addCheck(LOFI, { ...SNAPSHOT, backUsd: 103 });
    expect(newsOf(readCoins()[0]!)).toBeUndefined();
    addCheck(LOFI, { ...SNAPSHOT, backUsd: 103, linkedPct: 10 });
    expect(newsOf(readCoins()[0]!)?.changes).toEqual(['Linked wallets now hold 10% of supply, not 30%.']);
  });

  test('монеты нет в списке или проверка сорвалась — новости нет', () => {
    remember(LOFI, reports());
    expect(readCoins()).toEqual([]);
    expect(newsOf(coin({ backUsd: 103 }, { on: false }))).toBeUndefined();
    expect(newsOf(coin({ backUsd: null }))).toBeUndefined();
    closeNews(LOFI);
    expect(readCoins()).toEqual([]);
  });
});

describe('после покупки', () => {
  test('докупили — суммы складываются; в список сама не встаёт, а «Stop watching» покупку не забывает', () => {
    const paid = { coinType: LOFI, symbol: 'LOFI', amountUsd: 500, tokens: 1_000 };
    addPurchase(paid);
    remember(LOFI, at('2026-12-22T12:00:30.000Z'));
    vi.setSystemTime(Date.parse(START) + 60_000);
    addPurchase({ ...paid, amountUsd: 200, tokens: 300 });
    expect(readCoins()).toMatchObject([{ amountUsd: 700, tokens: 1_300, on: false, boughtAt: '2026-12-22T12:01:00.000Z', was: null }]);
    watch(COIN);
    expect(readCoins()).toMatchObject([{ amountUsd: 700, on: true }]);
    unwatch(LOFI);
    expect(readCoins()).toMatchObject([{ amountUsd: 700, on: false }]);
    // Сеть не сказала, сколько пришло: всего монет не знаем.
    addPurchase({ ...paid, tokens: undefined });
    expect(readCoins()[0]!.tokens).toBeUndefined();
  });

  test('рынок стоит, а покупка сама сдвинула цену на 5 % — новостей нет; рынок просел — новость', () => {
    const move = Math.sqrt(1.05);
    const paid = { coinType: LOFI, symbol: 'LOFI', amountUsd: 60_000 * (move - 1), tokens: 60e6 * (1 - 1 / move) };
    const check = (data: CurveResponse) => remember(LOFI, reports({ curve: { data } }));
    const was = snapshot(reports({ curve: { data: pool(60_000, 60e6, START) } }), paid);
    // Та самая ложная новость: по кривой до покупки монеты стоят меньше, чем по пулу после неё.
    expect(compare(was, snapshot(reports({ curve: { data: pool(60_000 * move, 60e6 / move, LATER) } }), paid)).changes).toEqual(['More comes back.']);
    watch({ ...paid, was });
    addPurchase(paid);
    check(pool(60_000, 60e6, START));                             // из кэша сервера: пул ещё до покупки
    expect(readCoins()).toMatchObject([{ on: true, was: null }]);
    check(pool(60_000 * move, 60e6 / move, LATER));
    expect(readCoins()[0]!.was!.backUsd).toBeCloseTo(paid.amountUsd, -1);
    expect(newsOf(readCoins()[0]!)).toBeUndefined();
    check(pool(60_000 * move, 60e6 / move, LATEST));
    expect(newsOf(readCoins()[0]!)).toBeUndefined();
    expect(text(html(<Since coin={readCoins()[0]!} />))).toContain('2026-12-22 13:00 UTC Nothing changed.');
    check(pool(30_000, 120e6, LATEST));
    expect(newsOf(readCoins()[0]!)?.changes).toEqual(['Less comes back.']);
  });

  test('купили, а проверки ещё не было — «Not checked since you bought», и открытая вкладка её делает', async () => {
    watch(COIN);
    addPurchase({ ...COIN, tokens: 100_000 });
    const markup = text(html(<Since coin={readCoins()[0]!} />));
    expect(markup).toContain(`2026-12-22 12:00 UTC You paid $500 ${COUNTED} Not checked since you bought`);
    expect(markup).not.toContain('No new check yet');
    const list = text(html(<WatchingList coins={readCoins()} />));
    expect(list).toContain('Watching 1 coin, no new check yet');
    expect(list).toContain(`LOFI You paid $500. Not checked since you bought. ${COUNTED} ${SHORT} Not checked ${BACK} Stop watching`);
    vi.setSystemTime(LATER);
    vi.stubGlobal('fetch', server(at(LATER)));
    const box = mount(<Watching />);
    await flushSync(() => vi.advanceTimersByTimeAsync(1));
    expect(readCoins()).toMatchObject([{ was: { backUsd: sell(curve, 100_000), stamp: { at: LATER } } }]);
    expect(box.textContent).toContain('You paid $500. No new check yet.');
  });

  test('«Forget this purchase»: монета из списка остаётся с новой точкой отсчёта, не из списка — уходит, следующая покупка — с нуля', () => {
    const paid = { coinType: LOFI, symbol: 'LOFI', amountUsd: 500, tokens: 1_000 };
    vi.stubGlobal('fetch', server(at(START)));
    watch(COIN);
    watch({ ...COIN, coinType: '0x2::b::B', symbol: 'B' });
    addPurchase(paid);
    remember(LOFI, at(LATER));
    remember(LOFI, at(LATEST, thinner));
    const box = mount(<Watching />);
    expect(all(box).filter((el) => el.tagName === 'BUTTON' && el.textContent === 'Forget this purchase')).toHaveLength(1);
    press(box, 'Forget this purchase');
    expect(readCoins()[0]).toEqual({ coinType: LOFI, symbol: 'LOFI', amountUsd: 500, on: true, was: null });
    expect(page.doc.activeElement?.attrs['aria-label']).toBe('Watching');
    expect(box.textContent).toContain('If you buy for $500. Not checked yet.');
    expect(box.textContent).not.toMatch(/You paid|Forget/);
    expect(text(html(<Since coin={readCoins()[0]!} />))).toMatch(/Since you started watching .*You looked at \$500 Not checked yet/);
    remember(LOFI, at(LATEST));
    expect(readCoins()[0]).toMatchObject({ was: { backUsd: returnedUsd(curve, 500) } });
    addPurchase({ ...paid, amountUsd: 200, tokens: 300 });
    expect(readCoins()[0]).toMatchObject({ amountUsd: 200, tokens: 300, on: true });
    unwatch(LOFI);
    forget(LOFI);
    expect(readCoins().map(({ symbol }) => symbol)).toEqual(['B']);
  });

  test('забыли две покупки — осталась сумма, с которой монету поставили в список, а не всё, что заплатили', () => {
    const paid = { coinType: LOFI, symbol: 'LOFI', tokens: 1_000 };
    const buyTwice = () => [500, 200].forEach((amountUsd) => addPurchase({ ...paid, amountUsd }));
    const forgotten = () => {
      expect(readCoins()).toMatchObject([{ amountUsd: 700, on: true }]);
      forget(LOFI);
      const [left] = readCoins();
      return [html(<Since coin={left!} />), html(<WatchingList coins={[left!]} />)].map(text).join(' ');
    };
    // Поставили в список, потом купили.
    watch({ ...COIN, amountUsd: 300 });
    buyTwice();
    expect(forgotten()).toMatch(/You looked at \$300 .*If you buy for \$300\./);
    unwatch(LOFI);
    // Купили, потом поставили в список; убрали и поставили снова — считается последний раз.
    buyTwice();
    watch({ ...COIN, amountUsd: 250 });
    unwatch(LOFI);
    watch({ ...COIN, amountUsd: 350 });
    expect(forgotten()).toMatch(/You looked at \$350 .*If you buy for \$350\./);
  });

  test('покупка прошла — «Watch» рядом с итогом; в сеть не ушла или не подтверждена — нет', () => {
    const step = (state: SwapState) => text(html(<SwapStep state={state} token={{ symbol: 'LOFI', decimals: 9 }} amountUsd={500}
      limits={DEFAULT_LIMITS} after={<Watch coinType={LOFI} symbol="LOFI" amountUsd={500} reports={reports()} />} onSign={() => {}} onRetry={() => {}} />));
    expect(step({ status: 'sent', digest: '9xYz', got: '1000000000' })).toMatch(/You got.*Watch Back to the order/);
    expect(step({ status: 'failed', reason: 'expired' })).not.toContain('Watch');
    expect(step({ status: 'unknown', digest: '9xYz', reason: 'timeout' })).not.toContain('Watch');
  });

  test('пришла новая проверка: прошлая сумма зачёркивается, новая пишется в кольце — за 0,6 с и один раз', () => {
    const since = (now?: Partial<Snapshot>) => mount(<Since coin={coin(now, { boughtAt: START })} />);
    expect(since().querySelector('[data-writing]')).toBeNull();
    const box = since({ backUsd: 103 });
    const marks = box.querySelector('[data-writing]')!.querySelectorAll('[data-ink]');
    // Прошлая сумма уже стояла на экране: её не пишем заново.
    expect(marks.map((el) => [el.dataset.ink, el.textContent])).toEqual([['ring', ''], ['word', '$103'], ['ring', '']]);
    expect(Math.max(...marks.map((el) => parseInt(el.vars['--ink-at']!) + parseInt(el.vars['--ink-for']!)))).toBeLessThanOrEqual(601);
    vi.advanceTimersByTime(700);
    expect(box.querySelector('[data-writing]')).toBeNull();
    expect(since({ backUsd: 103 }).querySelector('[data-writing]')).toBeNull();
    page.reduced = true;
    expect(since({ backUsd: 90 }).querySelector('[data-writing]')).toBeNull();
  });

  test('на экране токена в Holding — «You paid» и что изменилось', () => {
    const open = (holding?: number) => {
      const noop = () => {};
      return mount(<TokenView coinType={LOFI} state={{ ...reports(), amountUsd: 500, holding }} onOwn={noop} onAmount={noop} onSettled={noop} onOutcome={noop}
        onHolding={noop} onCheck={noop} onFix={noop} onClose={noop} onExplain={noop} onRetry={noop} />);
    };
    const view = (holding?: number) => open(holding).textContent;
    const tokens = curve.buy[5]!.tokens;
    expect(view(tokens)).not.toContain('You paid');
    expect(view(tokens)).not.toContain('Forget this purchase');
    addPurchase({ coinType: LOFI, symbol: 'LOFI', amountUsd: 500, tokens });
    expect(view(tokens)).toMatch(/You paid \$500.*Not checked since you bought/);
    remember(LOFI, at(LATER));
    remember(LOFI, at(LATEST, thinner));
    expect(view(tokens)).toMatch(/Since you bought.*2026-12-22 12:00 UTCYou paid \$500.*Less comes back\./);
    expect(view()).not.toContain('You paid');
    const box = open(tokens);
    press(box, 'Forget this purchase');
    expect(readCoins()).toEqual([]);
    expect(box.textContent).not.toMatch(/You paid|Forget this purchase/);
    expect(page.doc.activeElement?.attrs.class).toBe('wide after');
  });

  test('сумму узнали позже первого снимка — рядом с ней её время, а не время снимка', () => {
    const later = { ...SNAPSHOT, stamp: { ...SNAPSHOT.stamp, at: '2026-12-22T15:30:00.000Z' } };
    const shown = (rest: Partial<Coin>) => {
      kept.clear();
      watch({ ...COIN, ...rest, was: { ...SNAPSHOT, backUsd: null } });
      addCheck(LOFI, later);
      addCheck(LOFI, later);
      return html(<Since coin={readCoins()[0]!} />);
    };
    expect(text(shown({}))).toMatch(/2026-12-22 15:30 UTC You looked at \$500 \$400/);
    const bought = shown({ boughtAt: START });
    expect(text(bought)).toMatch(/2026-12-22 12:00 UTC You paid \$500 Only buys made on this site\. Sales are not subtracted\. What comes back was first checked 2026-12-22 15:30 UTC ?\. \$400/);
    // Без <time> дата и время рвутся при переносе: запрет стоит на нём (screens.css).
    expect(bought).toContain('first checked <time dateTime="2026-12-22T15:30:00.000Z">2026-12-22 15:30 UTC</time>.');
    expect(text(html(<Since coin={coin({}, { boughtAt: START })} />))).not.toContain('first checked');
  });

  test('новой проверки ещё не было, проверка сорвалась, следим без покупки', () => {
    const since = (one: Coin) => text(html(<Since coin={one} />));
    expect(since(coin(undefined, { boughtAt: START }))).toContain(`You paid $500 ${COUNTED} $400 ${BACK} No new check yet`);
    expect(since(coin({ backUsd: null, why: 'Data source is unavailable' }, { boughtAt: START })))
      .toContain(`Could not compare: what comes back. Data source is unavailable Not checked ${BACK}`);
    expect(since(coin({}))).toMatch(/Since you started watching .*You looked at \$500 \$400 comes back if you sell first .*Nothing changed\. \$400 comes back if you sell first/);
    expect(since(coin({}))).toContain('We check when you open this page.');
  });
});
