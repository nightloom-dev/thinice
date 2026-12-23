// Перо на экранах (docs/design/MOTION.md): пост из X и карта кошельков. Сама обёртка — в ink-writing.test.tsx.
import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { MapView } from '../../components/map';
import { type Checked, PostView } from '../../components/post/view';
import type { ScreenState } from '../../components/token-screen/model';
import { curve, LOFI, token } from '../../e2e/mocks';
import type { Cluster } from '../../src/contracts';
import { browser, type El } from './dom.ts';

// Предзагрузка ссылок Next ставит свои таймеры; здесь считаем только таймеры пера.
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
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
const wait = (ms: number) => flushSync(() => vi.advanceTimersByTime(ms));
const ms = (el: El, name: '--ink-at' | '--ink-for') => parseInt(el.vars[name]!, 10);
const ends = (marks: El[]) => Math.max(...marks.map((el) => ms(el, '--ink-at') + ms(el, '--ink-for')));

describe('пост из X', () => {
  type Status = NonNullable<NonNullable<Checked['explain']>['data']>['claims'][number]['status'];
  const post = (text: string, claims: [string, Status][], answered = true): ReactNode => {
    const checked: Checked = {
      text, coin: { coinType: LOFI, amountUsd: 500 }, claims: claims.map(([quote]) => ({ quote, type: 'safety' })),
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
