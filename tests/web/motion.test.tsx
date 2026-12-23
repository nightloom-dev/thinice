// Движение на экранах (docs/design/MOTION.md): пост из X, карта кошельков, заказ, «A tracker says», вкладки.
// Сама обёртка — в ink-writing.test.tsx.
import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { Tabs } from '../../components/ink/forms.tsx';
import { FactList, type FactRow } from '../../components/ink/lists.tsx';
import { STROKE } from '../../components/ink/pen.ts';
import { MapView } from '../../components/map';
import { type Checked, PostView } from '../../components/post/view';
import { FixTrade } from '../../components/swap';
import { DEFAULT_LIMITS } from '../../components/swap/view';
import type { ScreenState } from '../../components/token-screen/model';
import { curve, LOFI, token } from '../../e2e/mocks';
import type { Cluster } from '../../src/contracts';
import { browser, type El } from './dom.ts';

// Экраны монтируются целиком: на занятой машине 5 с не хватает.
vi.setConfig({ testTimeout: 30_000 });

// Предзагрузка ссылок Next ставит свои таймеры; здесь считаем только таймеры пера.
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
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
    expect(written(box)).toEqual(['LP is burned forever', 'contradicted', 'nobody can sell', 'supported', 'The whole team is doxxed', 'contradicted']);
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
  const map = (name: string, sold: string[] = []) => {
    const state: ScreenState = {
      token: { data: token() }, curve: { data: curve }, wider: { data: curve }, amountUsd: 1_000,
      clusters: { data: { check: { id: 'clusters', status: 'warn', title: '', detail: '', source: '' }, clusters: [group], largestHolder: null, analysedWallets: 400, stamp: curve.stamp } },
    };
    return <MapView coinType={name} state={state} sold={new Set(sold)} onSold={() => {}} onRetry={() => {}} />;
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
  /** Строка попала на экран. */
  const observe = () => {
    const page = { seen: undefined as unknown as (target: El) => void };
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: (entries: unknown[]) => void) { page.seen = (target) => callback([{ target, isIntersecting: true }]); }
      observe() {}
      unobserve() {}
    });
    return page;
  };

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
