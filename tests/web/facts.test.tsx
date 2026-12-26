import { readFileSync } from 'node:fs';
import { type ComponentProps, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { Facts, type FactId } from '../../components/facts';
import { Holders, holdersAnswer } from '../../components/facts/holders.tsx';
import { LINK_NOTE } from '../../components/facts/links.ts';
import { short } from '../../components/facts/parts.tsx';
import { sinksUsd } from '../../components/facts/pool.tsx';
import { Simulation } from '../../components/facts/simulation.tsx';
import { Button } from '../../components/ink/forms.tsx';
import { STROKE } from '../../components/ink/pen.ts';
import { model, type ScreenState } from '../../components/token-screen/model';
import { events } from '../../components/token-screen/scenario.ts';
import { depthUsd, priceDropPct, queueUsd } from '../../lib/curve.ts';
import { CHECKPOINT, curve, LOFI, simulation, token } from '../../e2e/mocks';
import type { Check, Cluster, ClusterReport, ErrorCode, ExplainResponse, Status, TokenResponse } from '../../src/contracts';
import { fontWidth } from './font.ts';
import { SOURCE_LABEL, text } from './text.ts';

// React пишет о ключах и неверной разметке в console.error: в этих частях такого быть не должно.
beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => {
  expect(console.error).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

const at = '2026-12-22T12:00:00Z';
const wallet = (n: number) => `0x${String(n).padStart(2, '0').repeat(32)}`;
const coins = (n: number) => `${n}000000000`;                      // decimals = 9
const check = (id: Check['id'], status: Status, title: string, detail: string): Check => ({ id, status, title, detail, source: 'Sui GraphQL' });
const LINKED: Cluster = {
  id: 'g1', kind: 'linked', wallets: [wallet(1), wallet(2), wallet(3)],
  links: [{ from: wallet(1), to: wallet(2), type: 'funding' }, { from: wallet(1), to: wallet(3), type: 'transfer' }],
  tokens: coins(4_000_000), supplyPct: 6.7, netChange24h: `-${coins(1_500)}`, valueUsd: null,
};
const report = (part: Partial<ClusterReport> = {}): ClusterReport => ({
  check: check('clusters', 'warn', 'Linked wallets', 'One group holds 6.7% of supply'),
  clusters: [LINKED], largestHolder: null, analysedWallets: 100, stamp: { source: 'Sui GraphQL', at }, ...part,
});
const NONE = report({ check: check('clusters', 'ok', 'Linked wallets', 'No groups'), clusters: [] });
const HOLDER = { address: wallet(9), tokens: coins(2_000_000), supplyPct: 2 };
const explained: ExplainResponse = { text: 'Selling moves this pool a lot.\nStart small.', by: 'template', level: 'solid', pricesAt: at, claims: [] };
const down = { error: { code: 'UPSTREAM_UNAVAILABLE', message: 'Data source is unavailable' } } as const;

const state = (part: Partial<ScreenState> = {}): ScreenState => ({
  token: { data: token() }, curve: { data: curve }, clusters: { data: report() }, amountUsd: 1_000, ...part,
});
/** Права из фикстуры с другими исходами проверок. */
const rights = (statuses: Partial<Record<Check['id'], Status>>): TokenResponse => {
  const t = token();
  const set = <T extends Check>(c: T): T => ({ ...c, status: statuses[c.id] ?? c.status });
  const [mint, freeze, upgrade] = t.rights.checks;
  return { ...t, rights: { ...t.rights, checks: [set(mint), set(freeze), set(upgrade)] }, sellable: set(t.sellable) };
};
const nothing = () => {};
const markup = (part: Partial<ScreenState> = {}, open?: FactId, props: Partial<ComponentProps<typeof Facts>> = {}) => {
  const s = state(part);
  return html(<Facts coinType={LOFI} state={s} m={model(s)} open={open} onOpen={nothing} shown={[]} onToggle={nothing}
    onCheck={nothing} onExplain={nothing} onRetry={nothing} {...props} />);
};
const shown = (...args: Parameters<typeof markup>) => text(markup(...args).replaceAll('\u00a0', ' '));
const cells = (name: string, part: Partial<ScreenState> = {}) => {
  const row = markup(part).split('<div class="ti-fact">').find((piece) => piece.includes(`<span class="print-row">${name}</span>`));
  return row!.slice(0, row!.indexOf('</button>'));
};
/** Закрытая строка: слова и есть ли галочка. */
function fact(name: string, part: Partial<ScreenState> = {}) {
  const row = cells(name, part);
  return { says: text(row.replaceAll('\u00a0', ' ')), tick: row.includes('ti-tick') };
}
/** Чем судит строка Holders. Счёт слева наш, поэтому на экране от жеста только галочка. */
const judged = (part: Partial<ScreenState>) => holdersAnswer(model(state(part))).state;
/** Каким жестом зачеркнуты чужие слова. */
const gesture = (name: string, part: Partial<ScreenState>) =>
  (['holds', 'cracks', 'through'] as const).filter((how) => [STROKE[how], how === 'through' && STROKE.throughSmall].some((d) => d && cells(name, part).includes(`d="${d}"`)));
const region = (whole: string, name: string) => {
  const from = whole.indexOf(`aria-label="${name}"`);
  expect(from).toBeGreaterThan(-1);
  return text(whole.slice(from, whole.indexOf('</section>', from)).replace(/^[^>]*>/, ''));
};
/** Кнопки части. Без DOM: части без хуков, их разметка — просто дерево. */
function buttons(node: ReactNode): ComponentProps<'button'>[] {
  if (Array.isArray(node)) return node.flatMap(buttons);
  if (!isValidElement<{ children?: ReactNode; href?: string }>(node)) return [];
  return [...(node.type === Button && !node.props.href ? [node.props as ComponentProps<'button'>] : []), ...buttons(node.props.children)];
}
const links = (whole: string) => [...whole.matchAll(/href="([^"]+)"/g)].map(([, href]) => href!);
const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;

const BASE = { source: 'cluster', clusterId: 'g1' } as const;
const proof = (data = simulation) => ({ proof: { amountUsd: 1_000, x: BASE, data: { ...data, at } } });

describe('закрытые строки: хорошо, плохо, не проверено', () => {
  test('Holders', () => {
    expect(fact('Holders', { clusters: { data: NONE } })).toEqual({ says: 'Holders 100 wallets checked no links found', tick: true });
    expect(fact('Holders')).toEqual({ says: 'Holders 100 wallets checked 3 linked wallets, 6.7%', tick: false });
    expect(fact('Holders', { clusters: down })).toEqual({ says: 'Holders Not checked. Data source is unavailable', tick: false });
    // Лаунчпад: проверка не прошла, «links not found» и «0 wallets checked» были бы неправдой.
    const launchpad = report({ check: check('clusters', 'unknown', 'Linked wallets', 'Started on a launchpad'), clusters: [], analysedWallets: 0 });
    expect(fact('Holders', { clusters: { data: launchpad } })).toEqual({ says: 'Holders Not checked. Started on a launchpad', tick: false });
    expect(fact('Holders', { clusters: {} })).toEqual({ says: 'Holders', tick: false });
  });

  test('наш счёт кошельков не зачёркнут, каким бы ни был ответ', () => {
    for (const clusters of [{ data: NONE }, { data: report() }, { data: report({ clusters: [{ ...LINKED, tokens: '0' }] }) }]) {
      expect(cells('Holders', { clusters })).toContain('100 wallets checked');
      expect(cells('Holders', { clusters })).not.toContain('ti-struck');
    }
    expect(cells('Pool')).toContain('ti-struck');
  });

  test('проверка кошельков не прошла: причина есть, доли нет ни в строке, ни внутри', () => {
    const why = '3 wallets could not be checked, and we could not read 2 transactions, so some links may be missing';
    for (const [start, left] of [['At least under 0.01% is held by linked wallets. ', ''], ['At least 6.7% is held by linked wallets. ', ''], ['The check is not complete: ', 'The check is not complete: ']]) {
      const detail = `${start}${why}. Checked 40 early buyers; transfers are searched in each wallet's first 50 transactions.`;
      const clusters = { data: report({ check: check('clusters', 'unknown', 'Linked wallets', detail), clusters: [] }) };
      expect(fact('Holders', { clusters })).toEqual({ says: `Holders Not checked. ${left}${why}`, tick: false });
      const inside = shown({ clusters }, 'holders').split('Open the map')[0]!;
      expect(inside).toContain(`Not checked. ${left}${why}. Checked 40 early buyers;`);
      expect(inside).not.toContain('%');
    }
  });

  test('проверка неполная, но связанные найдены и держат монеты: перо пишет, сколько их, рядом — чего не хватает; доли нет', () => {
    const why = '3 wallets could not be checked, and we could not read 2 transactions, so some links may be missing';
    const rest = "Checked 40 early buyers; transfers are searched in each wallet's first 50 transactions.";
    const part = (detail: string, ...clusters: Cluster[]) =>
      ({ clusters: { data: report({ check: check('clusters', 'unknown', 'Linked wallets', detail), clusters }) }, wider: { data: curve } });
    const pair: Cluster = { ...LINKED, id: 'g2', wallets: [4, 5].map(wallet), tokens: coins(1_000) };
    // У крошечной группы доля округляется до нуля, и маршрут начинает причину теми же словами: дважды они не стоят.
    for (const start of ['At least 6.7% is held by linked wallets. ', 'The check is not complete: ']) {
      const found = part(`${start}${why}. ${rest}`, LINKED);
      expect(fact('Holders', found)).toEqual({ says: `Holders The check is not complete. ${why}. at least 3 linked wallets`, tick: false });
      expect(judged(found)).toBe('cracks');
      expect(cells('Holders', found)).toContain(`<span class="print-base">The check is not complete. ${why}.</span>`);
      expect(cells('Holders', found)).not.toContain('ti-struck');
      // Внутри то же самое, и повторить можно по-прежнему.
      const inside = shown(found, 'holders').split('at least 3 linked wallets')[1]!;
      expect(inside.trim()).toMatch(new RegExp(`^The check is not complete\\. ${why}\\. Checked 40 early buyers;`));
      expect(inside).toContain('Try again');
      expect(shown(found, 'holders').split('What comes back')[0]).not.toMatch(/Not checked|%/);
    }
    expect(fact('Holders', part(why, LINKED, pair)).says).toBe(`Holders The check is not complete. ${why}. at least 5 linked wallets`);
    // В причине одна доля — остаются слова без неё.
    expect(fact('Holders', part('At least 0.8% is held together', LINKED)).says).toBe('Holders The check is not complete. at least 3 linked wallets');
    // Нашли одного создателя — связанных не нашли.
    const creator: Cluster = { ...LINKED, id: 'c', kind: 'creator' };
    expect(fact('Holders', part(why, creator)).says).toBe(`Holders Not checked. ${why}`);
    expect(shown(part(why, creator), 'holders')).not.toContain('The check is not complete');
  });

  test('проверка неполная, а найденные всё продали, как у DEEP: перо говорит это, «Not checked» со ссылкой на них не спорит', () => {
    const why = '3 wallets could not be checked, and we could not read 2 transactions, so some links may be missing';
    const part = (start: string, ...clusters: Cluster[]) =>
      ({ clusters: { data: report({ check: check('clusters', 'unknown', 'Linked wallets', `${start}${why}. Checked 40 early buyers.`), clusters }) }, wider: { data: curve } });
    const sold: Cluster = { ...LINKED, id: 'sold', tokens: '0', supplyPct: 0 };
    const pair: Cluster = { ...sold, id: 'pair', wallets: [4, 5].map(wallet) };
    const creator: Cluster = { ...LINKED, id: 'c', kind: 'creator', wallets: [wallet(6)] };
    for (const start of ['The check is not complete: ', 'At least 6.7% is held by linked wallets. ']) {
      for (const [n, clusters] of [[3, [sold]], [5, [sold, pair]], [3, [creator, sold]]] as const) {
        const found = part(start, ...clusters);
        expect(fact('Holders', found)).toEqual({ says: `Holders The check is not complete. ${why}. the ${n} found have sold`, tick: false });
        expect(judged(found)).toBe('cracks');
        expect(cells('Holders', found)).toContain(`<span class="print-base">The check is not complete. ${why}.</span>`);
        const inside = shown(found, 'holders').split(`the ${n} found have sold`)[1]!;
        expect(inside.trim()).toMatch(new RegExp(`^The check is not complete\\. ${why}\\. Checked 40 early buyers\\.`));
        expect(inside).toContain('Try again');
        expect(inside.split(/What comes back|Open the map/)[0]).not.toMatch(/Not checked|%/);
      }
    }
    expect(shown(part('', sold), 'holders')).toContain('1 group holds nothing now');
    // Кто-то ещё держит — перо о нём, проданная группа в счёт не идёт.
    expect(fact('Holders', part('', LINKED, pair)).says).toBe(`Holders The check is not complete. ${why}. at least 3 linked wallets`);
  });

  test('сколько кошельков и чья доля: всех связанных групп вместе', () => {
    const weak = (['checkpoint', 'size'] as const).map((type) => ({ from: wallet(1), to: wallet(3), type }));
    const partly = { ...LINKED, links: [LINKED.links[0]!, ...weak] };
    expect(fact('Holders', { clusters: { data: report({ clusters: [partly] }) } }).says).toContain('3 linked wallets, 6.7%');
    const two = report({ clusters: [LINKED, { ...LINKED, id: 'g2', supplyPct: 1.3 }] });
    expect(fact('Holders', { clusters: { data: two }, wider: { data: curve } }).says).toContain('6 linked wallets, 8%');
    // Монет больше, чем в сетке: пока едет широкая кривая, исход ещё считаем.
    expect(fact('Holders', { clusters: { data: two } })).toEqual({ says: 'Holders', tick: false });
  });

  test('владельца не называем ни при каких связях: пишем, что связывает, и один раз — что это не доказательство', () => {
    const joined = (...types: Cluster['links'][number]['type'][]): Cluster => ({
      ...LINKED, links: types.flatMap((type) => [2, 3].map((n) => ({ from: wallet(1), to: wallet(n), type }))),
    });
    const groups = [joined('funding'), joined('transfer'), joined('checkpoint', 'size'), joined('funding', 'transfer', 'checkpoint', 'size')];
    for (const clusters of [...groups.map((group) => [group]), groups.map((group, i) => ({ ...group, id: `g${i}` }))]) {
      const inside = shown({ clusters: { data: report({ clusters }) }, wider: { data: curve } }, 'holders');
      expect(inside.match(/linked wallets(, group \d)?: what links them/g)).toHaveLength(clusters.length);
      expect(inside.split(LINK_NOTE)).toHaveLength(2);
      expect(inside.replace(LINK_NOTE, '')).not.toMatch(/owner/i);
    }
    // Связей на экране нет — и оговаривать нечего.
    expect(shown({ clusters: { data: report({ clusters: [], largestHolder: HOLDER }) } }, 'holders')).not.toContain(LINK_NOTE);
  });

  test('живы и связанные, и создатель — строка называет большую долю, галочка от связанных', () => {
    const part = (linkedPct: number, creatorPct: number) => ({
      clusters: { data: report({ clusters: [{ ...LINKED, id: 'c', kind: 'creator', supplyPct: creatorPct }, { ...LINKED, supplyPct: linkedPct }] }) },
      wider: { data: curve },
    });
    expect(fact('Holders', part(0.5, 30))).toEqual({ says: 'Holders 100 wallets checked creator holds 30%', tick: false });
    expect(judged(part(0.5, 30))).toBe('cracks');
    expect(judged(part(6, 30))).toBe('through');
    expect(fact('Holders', part(6.7, 6.7)).says).toContain('3 linked wallets, 6.7%');
    expect(fact('Holders', part(30, 0.5)).says).toContain('3 linked wallets, 30%');
  });

  test('группа всё продала: в ответ не идёт, создателя не прячет, галочку снимает', () => {
    const sold: Cluster = { ...LINKED, id: 'sold', wallets: [4, 5, 6].map(wallet), tokens: '0', supplyPct: 0 };
    const creator = (supplyPct: number): Cluster => ({ ...LINKED, id: 'c', kind: 'creator', supplyPct });
    const part = (...clusters: Cluster[]) => ({ clusters: { data: report({ clusters }) } });
    expect(fact('Holders', part(creator(30), sold))).toEqual({ says: 'Holders 100 wallets checked creator holds 30%', tick: false });
    expect(judged(part(creator(0.002), sold))).toBe('cracks');
    expect(fact('Holders', part(LINKED, sold))).toEqual({ says: 'Holders 100 wallets checked 3 linked wallets, 6.7%', tick: false });
    // Одни проданные: продавать некому, значит и не «through», даже когда свой выход дорогой.
    for (const amountUsd of [1_000, 20_000]) {
      const only = { ...part(sold), amountUsd };
      expect(fact('Holders', only)).toEqual({ says: 'Holders 100 wallets checked linked wallets hold nothing now', tick: false });
      expect(judged(only)).toBe('cracks');
    }
    // Исхода у такой группы нет, и дорогой свой выход на неё не списывается.
    expect(model(state({ ...part(sold), amountUsd: 20_000 })).rows.holders.tone).toBe('warn');
    const inside = shown(part(sold), 'holders');
    expect(inside).toContain('1 group holds nothing now');
    expect(inside).not.toMatch(/comes back|Out of your/);
  });

  test('только группа создателя: доля названа, галочка — пока она мала', () => {
    const creator = (supplyPct: number) => ({ clusters: { data: report({ clusters: [{ ...LINKED, kind: 'creator' as const, supplyPct }] }) } });
    expect(fact('Holders', creator(0.002))).toEqual({ says: 'Holders 100 wallets checked creator holds under 0.01%', tick: true });
    expect(fact('Holders', creator(30))).toEqual({ says: 'Holders 100 wallets checked creator holds 30%', tick: false });
  });

  test('Pool', () => {
    const good = fact('Pool');
    expect(good.says).toMatch(/^Pool Trackers show \$120K about \$[\d.]+K sold drops it 20%$/);
    expect(good.tick).toBe(true);
    // $20,000 больше того, что держит падение на 10%.
    expect(fact('Pool', { amountUsd: 20_000 }).tick).toBe(false);
    expect(fact('Pool', { curve: { error: { code: 'NO_MARKET', message: 'No market' } } })).toEqual({ says: 'Pool Trackers show $120K no exit market', tick: false });
    expect(fact('Pool', { curve: down })).toEqual({ says: 'Pool Trackers show $120K Not checked', tick: false });
    expect(fact('Pool', { curve: {} })).toEqual({ says: 'Pool Trackers show $120K', tick: false });
    // Кривая ответила раньше монеты: перо не зачёркивает пустое место.
    expect(fact('Pool', { token: {} })).toEqual({ says: 'Pool Trackers show', tick: false });
    expect(cells('Pool', { token: {} })).not.toContain('ti-stroke');
    expect(cells('Pool', { token: down })).not.toContain('ti-struck');
    // Права не ответили, а кривая есть: TVL не ноль, а неизвестен; галочки нет — LP и объём не проверены.
    expect(fact('Pool', { token: down })).toMatchObject({ says: expect.stringMatching(/^Pool Trackers show Not reported about \$/), tick: false });
  });

  test('Contract', () => {
    expect(fact('Contract')).toEqual({ says: 'Contract 0xf22d…7503 nothing dangerous', tick: true });
    expect(fact('Contract', { token: { data: rights({ mint: 'danger' }) } })).toEqual({ says: 'Contract 0xf22d…7503 can mint more', tick: false });
    expect(fact('Contract', { token: { data: rights({ upgrade: 'warn', freeze: 'danger' }) } }).says).toContain('can freeze balances');
    expect(fact('Contract', { token: { data: rights({ mint: 'danger', sellable: 'danger' }) } }).says).toContain('cannot be sold');
    // Одно не проверено — «nothing dangerous» сказать нельзя; найденное плохое это не прячет.
    expect(fact('Contract', { token: { data: rights({ freeze: 'unknown' }) } })).toEqual({ says: 'Contract 0xf22d…7503 Not checked', tick: false });
    expect(fact('Contract', { token: { data: rights({ freeze: 'unknown', mint: 'warn' }) } }).says).toContain('a contract controls minting');
    expect(fact('Contract', { token: down })).toEqual({ says: 'Contract 0xf22d…7503 Not checked', tick: false });
    expect(fact('Contract', { token: {} })).toEqual({ says: 'Contract 0xf22d…7503', tick: false });
    // Зачёркнутый адрес читался бы как неверный: черты нет, каким бы ни был ответ. Напечатан он мельче ответа, как адреса везде.
    for (const data of [undefined, token(), rights({ mint: 'warn' }), rights({ mint: 'danger' }), rights({ sellable: 'danger' })]) {
      const row = cells('Contract', { token: { data } });
      expect(row).toMatch(/<span class="print-base"><code[^>]*>0xf22d…7503<\/code><\/span>/);
      expect(row).not.toContain('ti-struck');
      expect(gesture('Contract', { token: { data } })).toEqual([]);
    }
    // У соседей зачёркнуто утверждение: там жест остался.
    expect(gesture('Pool', { amountUsd: 20_000 })).toEqual(['through']);
  });

  test('Simulation', () => {
    expect(fact('Simulation', proof())).toEqual({ says: 'Simulation If linked wallets sell first, our formula says $967.74 the network says $967.70', tick: true });
    expect(fact('Simulation', proof({ ...simulation, leftUsd: 600 } as typeof simulation))).toEqual({ says: 'Simulation If linked wallets sell first, our formula says $967.74 the network says $600.00', tick: false });
    // Сеть дала больше: формула ошиблась в девять раз, это не «сошлось».
    const paid = (curveUsd: number, leftUsd: number) => proof({ ...simulation, curveUsd, leftUsd } as typeof simulation);
    expect(fact('Simulation', paid(100, 900))).toEqual({ says: 'Simulation If linked wallets sell first, our formula says $100.00 the network says $900.00', tick: false });
    for (const [leftUsd, how] of [[900, 'through'], [110, 'cracks'], [90, 'cracks'], [102, 'holds'], [98, 'holds']] as const) {
      expect([leftUsd, gesture('Simulation', paid(100, leftUsd))]).toEqual([leftUsd, [how]]);
    }
    const asked = (answer: object) => fact('Simulation', { proof: { amountUsd: 1_000, x: BASE, ...answer } });
    // До симуляции — сумма по кривой за тем же продавцом, которого она проверит.
    const sum = (tokens: number, amountUsd = 1_000, who = 'linked wallets sell') => `Simulation If ${who} first, our formula says ${money(queueUsd(curve, amountUsd, tokens)!)}`;
    const none = { says: `${sum(4_000_000)} Not checked`, tick: false };
    // Не запускали — это не «не смогли проверить».
    expect(fact('Simulation')).toEqual({ says: `${sum(4_000_000)} open to run it`, tick: false });
    expect(asked(down)).toEqual(none);
    expect(asked({ data: { ok: false, reason: 'No pool', curveUsd: null, leftUsd: null, at } })).toEqual(none);
    expect(asked({}).says).toBe(sum(4_000_000));
    // Меньше доллара — с центами, как в исходах рядом, а не «$0».
    expect(fact('Simulation', { amountUsd: 1 }).says).toBe(`Simulation If linked wallets sell first, our formula says $${queueUsd(curve, 1, 4_000_000)!.toFixed(2)} open to run it`);
    // Ответ про другую сумму к этой не относится.
    expect(fact('Simulation', { ...proof(), amountUsd: 900 }).says).toBe(`${sum(4_000_000, 900)} open to run it`);
    // Главная сумма экрана — за «You sell first», а эта — за другим продавцом: он назван и когда выбран не он.
    expect(fact('Simulation', { outcome: 'you' }).says).toBe(`${sum(4_000_000)} open to run it`);
    const holder = (part: object) => fact('Simulation', { clusters: { data: { ...NONE, largestHolder: { ...HOLDER, ...part } } } }).says;
    expect(holder({})).toBe(`${sum(2_000_000, 1_000, 'the largest holder among analysed wallets sells')} open to run it`);
    expect(holder({ scannedAt: at })).toBe(`${sum(2_000_000, 1_000, 'the largest holder sells')} open to run it`);
    expect(fact('Simulation', { outcome: 1 }).says).toBe(`${sum(Number(token().rights.token.supply) / 1e11, 1_000, '1% of supply sells')} open to run it`);
    const partial = report({ check: check('clusters', 'unknown', 'Linked wallets', 'Two wallets did not answer') });
    // Проверка не дошла до конца: сумма за найденную часть — и сказано, что за найденную.
    expect(fact('Simulation', { clusters: { data: partial } }).says).toBe(`${sum(4_000_000, 1_000, 'linked wallets we found sell')} open to run it`);
    expect(fact('Simulation', { ...proof(), clusters: { data: partial } }).says).toContain('If linked wallets we found sell first, our formula says $967.74');
    // Связанная группа держит 0% выпуска (пыль): кошельки не называем.
    const dust = report({ clusters: [{ ...LINKED, supplyPct: 0 }] });
    expect(fact('Simulation', { clusters: { data: dust } }).says).toBe(`${sum(4_000_000, 1_000, 'you sell')} open to run it`);
    expect(text(markup({ clusters: { data: dust } }, 'simulation'))).toContain('For $1,000, if you sell first');
    // Крупнейший держатель — внутри группы создателя: назван создатель, а не «largest holder».
    const own = report({ clusters: [{ ...LINKED, id: 'c', kind: 'creator' }] });
    const creator = (address: string) => fact('Simulation', { clusters: { data: { ...own, largestHolder: { ...HOLDER, address } } }, wider: { data: curve } }).says;
    expect(creator(wallet(1))).toBe(`${sum(2_000_000, 1_000, 'the creator’s largest wallet sells')} open to run it`);
    expect(creator('0xother')).toBe(`${sum(2_000_000, 1_000, 'the largest holder among analysed wallets sells')} open to run it`);
    // Суммы нет, продать нельзя — числа в строке нет, и не запускали — одна фраза. Ещё считаем — «Not checked» говорить рано: место под обе строки пустое.
    for (const part of [{ curve: down }, { token: { data: rights({ sellable: 'danger' }) } }]) {
      expect(fact('Simulation', part).says).toBe('Simulation Not run yet, open to run it');
      // Запустили без ответа или раскрыли — условие названо, как раньше.
      expect(fact('Simulation', { ...part, proof: { amountUsd: 1_000, x: BASE, ...down } }).says).toBe('Simulation Not checked if linked wallets sell first Not checked');
      expect(text(markup(part, 'simulation'))).toContain('Simulation Not checked if linked wallets sell first');
    }
    for (const part of [{ clusters: {} }, { curve: {} }, { token: {} }]) {
      expect(fact('Simulation', part).says).toBe('Simulation open to run it');
      expect(cells('Simulation', part)).toContain('<span class="print-base"><span class="ti-fact-who print-base">\u00a0 </span>\u00a0</span>');
    }
    // Строка уже раскрыта — звать открыть её незачем; место справа занято.
    const open = markup({}, 'simulation');
    expect(open).toContain('aria-label="Live simulation"');
    expect(open).not.toContain('open to run it');
    expect(open.split('>Simulation</span>')[1]).toMatch(/^.*?<span class="ti-fact-none print-row">\u00a0<\/span>/);
    // Формула — не ответ: кегль как у адреса в Contract, а не как у сумм трекера.
    for (const part of [{}, { curve: {} }, proof()]) {
      expect(cells('Simulation', part)).toContain('<span class="print-base">');
      expect(cells('Simulation', part)).not.toContain('print-says');
    }
  });
});

test('Simulation: продавец и формула — на двух строках, на экране 375 px — самое большее на трёх, и место под них занято до ответа', () => {
  const size = fontWidth('public/fonts/besley-400.ttf');
  // Строка таблицы на таком экране — 335 px; мелкая печать занимает её всю, место под стрелкой пустое.
  const lines = (phrase: string) => phrase.split(' ').reduce(([n, line], word) => {
    const next = line ? `${line} ${word}` : word;
    return size(next) * 16 > 335 ? [n + 1, word] as const : [n, next] as const;
  }, [1, ''] as readonly [number, string])[0];
  const tall = (part: Partial<ScreenState>) => {
    const [, who, says] = /<span class="ti-fact-who print-base">(.*?) <\/span>(.*?)<\/span>/.exec(cells('Simulation', part))!;
    return lines(who!) + lines(says!);
  };
  const holder = { data: { ...NONE, largestHolder: HOLDER } };
  expect([{}, { curve: down }, { outcome: 1 as const }, { clusters: holder }].map(tall)).toEqual([2, 2, 2, 3]);
  expect(readFileSync('components/ink/tokens.css', 'utf8')).toMatch(/^\.print-base \{[^}]*font-size: 16px;/m);
  const css = readFileSync('components/ink/system.css', 'utf8');
  expect(css).toMatch(/^@container \(max-width: 700px\) \{\n(?: {2}.*\n)*? {2}\.ti-fact-row > \.print-base \{ grid-column: 1 \/ -1; \}$/m);
  expect(css).toMatch(/^\.ti-fact-who \{[^}]*margin-bottom: 4px;/m);
  expect(css).toMatch(/^@container \(max-width: 477px\) \{.* \.ti-fact-row > \.print-base:has\(\.ti-fact-who\) \{ min-height: calc\(3lh \+ 4px\); \} \}$/m);
});

test('ответ Pool пером не растягивает строку: от 1200 px экрана он в одну строку, уже — самое большее в две, на телефоне место под обе занято до ответа', () => {
  const css = readFileSync('components/ink/system.css', 'utf8'), pen = fontWidth('public/fonts/nanum-pen.ttf');
  expect(css).toMatch(/^\.ti-fact-row \{[^}]*min-height: 92px; padding: 10px 0;/m);
  expect(css).toMatch(/^\.ti-fact \.pen-total \.ti-tick \{ width: \.5em; [^}]*margin: 0 \.25em 0 0; \}$/m);
  expect(readFileSync('components/ink/tokens.css', 'utf8')).toMatch(/^\.pen-total \{[^}]*font-size: 52px; line-height: 0\.9;/m);
  // Правила по порядку: последнее подходящее главнее.
  const rules = [...css.matchAll(/^(?:@container \(max-width: (\d+)px\) \{)?(.*(?:\n {2}.*)*)/gm)].map(([, max, body]) => ({ max: Number(max ?? Infinity), body: body! }));
  const last = (width: number, rule: RegExp) => rules.filter(({ max }) => width <= max).flatMap(({ body }) => rule.exec(body)?.[1] ?? []).at(-1);
  const answer = fact('Pool').says.match(/about .*/)![0];
  // Сумма — две значащие цифры; четвёрка и «M» в этом шрифте самые широкие.
  const longest = answer.replace(/\$\S+/, '$4.4M');
  expect([fact('Pool').tick, longest]).toEqual([true, 'about $4.4M sold drops it 20%']);
  const rows = (width: number) => {
    const columns = last(width, /\.ti-fact-row \{[^}]*grid-template-columns: ((?:\d+px )*)minmax\(0, 1fr\) 22px;/)!;
    const size = Number(last(width, /\.ti-fact \.pen-total \{ font-size: (\d+)px/) ?? 52);
    const room = width - [...columns.matchAll(/\d+/g)].reduce((sum, [px]) => sum + Number(px), 22);
    const [n] = longest.split(' ').reduce(([lines, line], word) => {
      const next = line ? `${line} ${word}` : word;
      return (pen(next) + (lines === 1 ? 0.75 : 0)) * size > room ? [lines + 1, word] as const : [lines, next] as const;
    }, [1, ''] as readonly [number, string]);
    return { n, height: n * size * 0.9 + 20 };
  };
  // Ячейки стоят столбиком до 700 px; 1344 px — самая широкая страница, 1120 px — экран 1200 px.
  const widths = Array.from({ length: 1344 - 700 }, (_, i) => 701 + i);
  expect(widths.filter((width) => rows(width).height > 92)).toEqual([]);
  expect(widths.filter((width) => width >= 1120 && rows(width).n > 1)).toEqual([]);
  // Столбиком высоту держит сама ячейка ответа: столько строк по 36 px, сколько он займёт, и ни одной лишней. 280 px — экран 320 px.
  const held = (width: number) => Number(last(width, /\.ti-fact-row > :is\(\.pen-total, \.ti-fact-none\) \{ min-height: (\d+)px; \}/) ?? 36);
  const phones = Array.from({ length: 701 - 280 }, (_, i) => 280 + i);
  expect(phones.filter((width) => rows(width).height - 20 !== held(width))).toEqual([]);
  // Под это правило ячейка ответа попадает и пока ждём, и с ответом, и без него.
  const states: Partial<ScreenState>[] = [{ token: {}, curve: {} }, { curve: {} }, {}, { curve: down }, { curve: { error: { code: 'NO_MARKET', message: 'No market' } } }];
  const cell = (part: Partial<ScreenState>) => [...cells('Pool', part).matchAll(/<span class="[^"]*\b(ti-fact-none|pen-total)\b/g)].map(([, name]) => name);
  expect(states.map(cell)).toEqual([['ti-fact-none'], ['ti-fact-none'], ['pen-total'], ['ti-fact-none'], ['pen-total']]);
});

describe('«Try again» внутри строки', () => {
  const again = (row: FactId, part: Partial<ScreenState> = {}) => markup(part, row).split('Try again').length - 1;
  const unsure = (id: 'lp' | 'volume') => ({ token: { data: { ...token(), [id]: check(id, 'unknown', id, 'No data') } } });

  test('источник не ответил или проверка не прошла — одна кнопка, под доказательствами', () => {
    const launchpad = report({ check: check('clusters', 'unknown', 'Linked wallets', 'Started on a launchpad'), clusters: [], analysedWallets: 0 });
    for (const [row, part] of [
      ['holders', { clusters: down }], ['holders', { clusters: { data: launchpad } }],
      ['pool', { token: down }], ['pool', { curve: down }], ['pool', { token: down, curve: {} }], ['pool', unsure('lp')], ['pool', unsure('volume')],
      ['contract', { token: down }], ['contract', { token: { data: rights({ freeze: 'unknown', mint: 'danger' }) } }], ['contract', { token: { data: rights({ sellable: 'unknown' }) } }],
    ] as [FactId, Partial<ScreenState>][]) expect([row, part, again(row, part)]).toEqual([row, part, 1]);
    // В закрытой строке её нет: строка — сама кнопка.
    expect(markup({ token: down, curve: down, clusters: down })).not.toContain('Try again');
    expect(cells('Contract', { token: down })).not.toContain('Try again');
  });

  test('всё проверено, ещё ждём или ответ — «рынка нет»: повторять нечего', () => {
    for (const row of ['holders', 'pool', 'contract', 'simulation'] as const) {
      expect([row, again(row)]).toEqual([row, 0]);
      expect([row, again(row, { token: {}, curve: {}, clusters: {} })]).toEqual([row, 0]);
    }
    expect(again('pool', { curve: { error: { code: 'NO_MARKET', message: 'No market' } } })).toBe(0);
    // Момент входа держателю не показываем: его «Not checked» строку не касается.
    const { liquidity } = token();
    const data = { ...token(), liquidity: { ...liquidity, entry: { ...liquidity.entry, check: check('entry', 'unknown', 'Entry timing', 'No data') } } };
    expect([again('pool', { token: { data } }), again('pool', { token: { data }, holding: 1_000_000 })]).toEqual([1, 0]);
  });

  test('главный пул не Cetus и без комиссии (LOFI): повтор этого не изменит, а отказ источника рядом — изменит', () => {
    const data = (dex: string, feePct: number | null, part: Partial<TokenResponse> = {}): Partial<ScreenState> => {
      const { liquidity } = token();
      const feeCheck = feePct === null ? check('pool_fee', 'unknown', 'Pool fee', 'Not reported') : liquidity.feeCheck;
      const lp = check('lp', 'unknown', 'Liquidity concentration', 'No data');
      return { token: { data: { ...token(), lp, liquidity: { ...liquidity, feeCheck, pools: [{ ...liquidity.pools[0]!, dex, feePct }] }, ...part } } };
    };
    const lofi = data('turbos-finance', null);
    expect(again('pool', lofi)).toBe(0);
    // Причина остаётся на экране: пропадает только кнопка. Комиссии нет у источника — слово то же, что в таблице пулов.
    expect(shown(lofi, 'pool')).toContain('Pool fee Not reported Not reported.');
    expect(shown(lofi, 'pool')).toContain('Liquidity concentration Not checked No data.');
    expect(shown(lofi, 'pool').match(/Not checked/g)).toHaveLength(1);
    // Каждая причина — только о своей проверке.
    expect([again('pool', data('turbos-finance', 0.25)), again('pool', data('cetus', 0.25)), again('pool', data('cetus', null))]).toEqual([0, 1, 1]);
    // Источник отказал: лента сделок, кривая или сами пулы.
    const volume = check('volume', 'unknown', 'Volume quality', 'No data');
    const none = { ...token().liquidity, pools: [], mainPool: null, feeCheck: check('pool_fee', 'unknown', 'Pool fee', 'GeckoTerminal is unavailable') };
    for (const part of [data('turbos-finance', null, { volume }), { ...lofi, curve: down }, data('turbos-finance', null, { liquidity: none })]) {
      expect(again('pool', part)).toBe(1);
    }
  });
});

describe('Holders внутри', () => {
  test('у каждого продавца своя сумма, доля и изменение за сутки', () => {
    const data = report({ clusters: [LINKED, { ...LINKED, id: 'g2', tokens: '0' }], largestHolder: HOLDER });
    const inside = shown({ clusters: { data }, wider: { data: curve } }, 'holders');
    expect(inside).toContain('What comes back if they sell first');
    expect(inside).toMatch(new RegExp(`3 linked wallets 6\\.7% of supply Hold 1\\.5K fewer tokens than a day ago \\(under 0\\.01% of supply\\) Worth \\$[\\d,]+ if sold at once \\${money(queueUsd(curve, 1_000, 4_000_000)!)} Put on the chart`));
    expect(inside).toContain(`Largest among analysed 2% of supply ${money(queueUsd(curve, 1_000, 2_000_000)!)} Put on the chart`);
    expect(inside).toContain('Out of your $1,000');
    expect(inside).toContain('1 more group holds nothing now.');
    expect(inside).toContain('3 linked wallets: what links them Funded from the same source They sent this coin to each other Addresses (3)');
    expect(inside).toContain('Largest among analysed wallets: 0x0909…0909 holds 2% of supply.');
    expect(inside.match(/100 wallets checked|Wallets analysed/g)).toEqual(['100 wallets checked']);   // только в самой строке
    // Как считали — после таблиц и мелко; чего не хватает в проверке — до них.
    const noted = (status: Check['status']) => markup({ clusters: { data: { ...data, check: check('clusters', status, 'Linked wallets', 'We read the first buyers') } }, wider: { data: curve } }, 'holders');
    expect(noted('ok')).toMatch(/Open the map.*<p class="fine">We read the first buyers\.<\/p>/s);
    expect(noted('unknown')).toMatch(/<p>The check is not complete\. We read the first buyers\.<\/p>.*What comes back.*Open the map/s);
    // Полный обход: держатель действительно крупнейший.
    const scanned = shown({ clusters: { data: { ...data, largestHolder: { ...HOLDER, scannedAt: at } } }, wider: { data: curve } }, 'holders');
    expect(scanned).toContain('Largest holder: 0x0909…0909 holds 2% of supply. Open the map');
    expect(scanned).not.toMatch(SOURCE_LABEL);
  });

  test('«Put on the chart» отдаёт id того же события, что на графике', () => {
    const s = state({ clusters: { data: report({ largestHolder: HOLDER }) }, wider: { data: curve } });
    const onToggle = vi.fn();
    const found = buttons(Holders({ coinType: LOFI, state: s, m: model(s), shown: ['holder'], onToggle }).props.children);
    // Кнопки лежат внутри строк списка: их части — тоже дерево.
    expect(found.map((button) => button.children)).toEqual(['Put on the chart', 'Take off the chart']);
    for (const button of found) button.onClick!({} as never);
    const sellers = events({ token: s.token.data, report: s.clusters.data }).filter((e) => e.kind === 'sell').map((e) => e.id);
    expect(onToggle.mock.calls.flat()).toEqual(sellers);
    expect(sellers).toEqual(['g1', 'holder']);
  });

  test('сумму посчитать нельзя — «Not checked», на график ставить нечего', () => {
    const t = token();
    const data = { ...t, rights: { ...t.rights, token: { ...t.rights.token, decimals: null, supply: null } } };
    const inside = markup({ token: { data } }, 'holders');
    expect(text(inside)).toContain('Hold fewer than a day ago, amount unknown Worth: not checked Not checked Put on the chart');
    expect(inside).toMatch(/<button[^>]* disabled=""[^>]*>Put on the chart/);
  });

  test('продать нельзя — сумм выхода нет, продавцы названы', () => {
    const inside = shown({ token: { data: rights({ sellable: 'danger' }) } }, 'holders');
    expect(inside).toContain('Who can sell before you 3 linked wallets 6.7% of supply');
    expect(inside).not.toMatch(/comes back|Worth|on the chart|Out of your/);
  });

  test('чем связаны: у слабых связей и у группы создателя — свои слова', () => {
    const weak = { ...LINKED, links: [{ from: wallet(1), to: wallet(2), type: 'checkpoint' as const }, { from: wallet(1), to: wallet(2), type: 'size' as const }] };
    const inside = shown({ clusters: { data: report({ clusters: [weak, { ...LINKED, id: 'c', kind: 'creator' }] }) }, wider: { data: curve } }, 'holders');
    expect(inside).toContain('3 linked wallets: what links them Bought at the same moment Bought almost equal amounts');
    expect(inside).toContain('The creator’s 3 wallets Funded from the same source');
  });

  test('карта этой монеты; обозреватель — только для настоящих адресов', () => {
    const fake = 'javascript:alert(1)';
    const data = report({ clusters: [{ ...LINKED, wallets: [wallet(1), wallet(2), fake] }], largestHolder: { ...HOLDER, address: '0xbig' } });
    expect(links(markup({ clusters: { data }, wider: { data: curve } }, 'holders'))).toEqual([
      `https://suiscan.xyz/mainnet/account/${wallet(1)}`, `https://suiscan.xyz/mainnet/account/${wallet(2)}`, `/t/${encodeURIComponent(LOFI)}/map?amount=1000`,
    ]);
  });

  test('групп нет, ждём, источник отказал', () => {
    const none = shown({ clusters: { data: NONE } }, 'holders');
    expect(none).toContain('No linked wallet groups found');
    expect(none.match(/100 wallets checked|Wallets analysed/g)).toEqual(['100 wallets checked']);
    // Продавать некому: заголовка и сумм над пустым списком нет.
    const launchpad = report({ check: check('clusters', 'unknown', 'Linked wallets', 'Started on a launchpad'), clusters: [], analysedWallets: 0 });
    for (const data of [launchpad, NONE]) {
      const inside = markup({ clusters: { data } }, 'holders');
      expect(inside).not.toMatch(/comes back|sell before you|class="who"/);
      expect(markup({}, 'holders')).toContain('class="who"');
      expect(text(inside)).toContain('Open the map');
    }
    expect(shown({ clusters: { data: launchpad } }, 'holders')).toContain('Not checked. Started on a launchpad');
    expect(shown({ clusters: {} }, 'holders')).toContain('Checking linked wallets…');
    expect(shown({ clusters: down }, 'holders')).toContain('Not checked. Data source is unavailable');
  });
});

describe('Pool внутри', () => {
  test('лесенка: 10% — как depthUsd, дальше цена падает ровно на столько', () => {
    expect(sinksUsd(curve, 10)).toBeCloseTo(depthUsd(curve, 10)!, 6);
    const twenty = sinksUsd(curve, 20)!;
    expect(twenty).toBeGreaterThan(sinksUsd(curve, 10)!);
    // Обратный счёт по той же кривой: столько монет стоят twenty долларов.
    const right = curve.sell.findIndex((p) => p.usd >= twenty);
    const [a, b] = [curve.sell[right - 1]!, curve.sell[right]!];
    const sold = a.tokens + ((twenty - a.usd) / (b.usd - a.usd)) * (b.tokens - a.tokens);
    expect(priceDropPct(curve, sold)).toBeCloseTo(20, 0);
    const inside = shown({}, 'pool');
    for (const pct of [10, 20]) expect(inside).toContain(`Price falls ${pct}% about ${short(sinksUsd(curve, pct)!, 2)} `);
    // Та же глубина пером в самой строке: два округления читались бы как два числа.
    expect(fact('Pool').says).toContain(`about ${short(twenty, 2)} sold drops it 20%`);
  });

  test('глубже и мельче сетки — «over» и «under», а не число', () => {
    const calm = { ...curve, sell: curve.sell.slice(0, 5) };
    const top = calm.sell.at(-1)!.usd;
    expect(sinksUsd(calm, 50)).toBeNull();
    expect(shown({ curve: { data: calm } }, 'pool')).toContain(`Price falls 50% over ${short(top, 2)} `);
    // Цена падает вчетверо раньше первой точки сетки.
    const steep = { ...curve, sell: [{ tokens: 1e6, usd: 1_000 }, { tokens: 2e6, usd: 1_100 }, { tokens: 3e6, usd: 1_110 }] };
    expect(sinksUsd(steep, 10)).toBe(depthUsd(steep, 10));
    expect(sinksUsd(steep, 10)).toBe(0);
    expect(shown({ curve: { data: steep } }, 'pool')).toContain('Price falls 10% under $50');
  });

  test('пулы, проверки и момент входа — из ответа', () => {
    const lp = check('lp', 'warn', 'Liquidity concentration', 'Largest known owner holds 71.0% of active liquidity');
    const volume = check('volume', 'unknown', 'Volume quality', 'No trade data for the last 24 hours');
    const part = { token: { data: { ...token(), lp, volume } } };
    const inside = shown(part, 'pool');
    expect(inside).toContain('Shown by trackers $120,000');
    expect(inside).toContain('DEX Pair Fee TVL 24h volume cetus (main) LOFI / SUI 0.25% $120,000 $80,000');
    expect(inside).toContain('Liquidity concentration Warning Largest known owner holds 71.0% of active liquidity. Volume quality');
    expect(inside).toContain('Volume quality Not checked No trade data for the last 24 hours');
    expect(inside).toContain('Entry timing OK Mid-range');
    expect(inside).toContain('Price is at 50% of its 7-day range (0% is the low, 100% is the high).');
    expect(links(markup(part, 'pool'))).toEqual([`https://suiscan.xyz/mainnet/object/${token().liquidity.mainPool}`]);
    // Пулов несколько — объём за сутки назван и вместе: в закрытую строку он не помещается.
    const { liquidity } = token();
    const pools = [liquidity.pools[0]!, { ...liquidity.pools[0]!, address: wallet(7), tvlUsd: 0, volume24hUsd: 12_300 }];
    expect(inside).not.toContain('All pools');
    expect(shown({ token: { data: { ...token(), liquidity: { ...liquidity, pools } } } }, 'pool')).toContain('All pools $120,000 $92,300');
    // Монеты уже на руках: момент входа ни к чему.
    expect(shown({ ...part, holding: 1_000_000 }, 'pool')).not.toContain('Entry timing');
  });

  test('комиссия не сообщена, пулов нет, источники отказали', () => {
    const t = token();
    const pools = [{ ...t.liquidity.pools[0]!, feePct: null }];
    expect(shown({ token: { data: { ...t, liquidity: { ...t.liquidity, pools } } } }, 'pool')).toContain('LOFI / SUI Not reported');
    const empty = { ...t.liquidity, pools: [], mainPool: null, firstPool: null, tvlUsd: 0, feeCheck: check('pool_fee', 'unknown', 'Pool fee', 'No pools found') };
    const without = shown({ token: { data: { ...t, liquidity: empty } } }, 'pool');
    expect(without).toContain('Shown by trackers Not checked');
    expect(without).toContain('Pools No pools found');
    expect(without).not.toContain('$0');
    const failed = shown({ token: down, curve: down }, 'pool');
    for (const pct of [10, 20, 50]) expect(failed).toContain(`Price falls ${pct}% Not checked`);
    expect(failed).toContain('Liquidity concentration Not checked Data source is unavailable');
    expect(shown({ token: {}, curve: {} }, 'pool')).not.toContain('Not checked Price');
  });
});

test('Pool: источника в проверках нет, и места под него тоже — ни до ответа, ни после', () => {
  const lines = (part: Partial<ScreenState>) => [...markup(part, 'pool').matchAll(/<div><p>([^<]*)<\/p><\/div><\/li>/g)].map(([, words]) => words);
  expect(lines({ token: {} })).toEqual(Array(4).fill('\u00a0'));
  const data = { ...token(), lp: check('lp', 'ok', 'Liquidity concentration', 'Many owners'), volume: check('volume', 'ok', 'Volume quality', 'Many traders') };
  expect(lines({ token: { data } })).toEqual([data.liquidity.feeCheck, data.lp, data.volume, data.liquidity.entry.check].map(({ detail }) => `${detail}.`));
  expect(shown({ token: { data } }, 'pool')).not.toMatch(/Source|Sui GraphQL|GeckoTerminal/);
});

describe('ссылки внутри текста', () => {
  const css = readFileSync('components/ink/screens.css', 'utf8');
  const short = (whole: string) => [...whole.matchAll(/<a ([^>]*)>0x\w{4}…\w{4}<\/a>/g)].map(([, attrs]) => attrs!.includes('class="ti-nowrap"'));

  test('короткий адрес не переносится нигде, а имя DEX и полный тип монеты — могут', () => {
    const holders = markup({ clusters: { data: report({ largestHolder: HOLDER }) }, wider: { data: curve } }, 'holders');
    expect(short(holders)).toEqual([true, true, true, true]);
    expect(short(markup({}, 'contract'))).toEqual([true]);
    expect(short(markup(proof(), 'simulation'))).toEqual([true]);
    expect(markup({}, 'pool')).not.toContain('ti-nowrap');
    expect(markup({}, 'contract').match(/ti-nowrap/g)).toHaveLength(1);
    expect(readFileSync('components/ink/system.css', 'utf8')).toContain('.ti-nowrap { white-space: nowrap; }');
  });

  test('нажать можно на 40 px, и соседние не перекрываются', () => {
    const zone = Number(css.match(/^:is\(\.detail, \.holders \.fine\) a:not\(\.ti-btn\)::after \{[^}]*height: max\(100%, (\d+)px\); transform: translateY\(-50%\); \}$/m)![1]);
    expect(zone).toBeGreaterThanOrEqual(40);
    // Список адресов: строка не ниже зоны.
    expect(Number(css.match(/:is\(\.holders, \.detail\) details li \{ line-height: (\d+)px; \}/)![1])).toBeGreaterThanOrEqual(zone);
    // Создатель — следующей строкой под типом монеты (.fine: отступ 12 px). Тип длиннее одной строки: его зона — сами строки, 26.8 px у Besley.
    expect(12 + 16 * 1.35).toBeGreaterThanOrEqual(zone / 2 + 26.8 / 2);
    // Пулы: поля строки по 12 px и черта; уже 480 px под DEX стоит ещё и пара.
    expect(css).toMatch(/^\.pools th, \.pools td \{ padding: 12px 12px 12px 0; border-top: 1px/m);
    expect(12 + 16 * 1.35 + 12 + 1).toBeGreaterThanOrEqual(zone);
  });
});

describe('Token rights', () => {
  test('AC-1: всё «OK», UpgradeCap — пояснение, ссылки на монету и создателя', () => {
    const whole = markup({}, 'contract');
    const inside = region(whole, 'Token rights');
    expect(inside).toContain('Minting OK No one can mint more. Freezing');
    expect(inside).toContain('Freezing OK No deny list');
    expect(inside).toContain('Upgrades OK The package can be upgraded, but an upgrade cannot change the supply');
    expect(inside).toContain('Sellable OK A test sale went through');
    expect(inside).toContain('The creator can still change the code, but not the supply or balances.');
    expect(inside).not.toMatch(/Warning|Danger/);
    expect(links(whole)).toEqual([
      `https://suiscan.xyz/mainnet/coin/${encodeURIComponent(LOFI)}`, `https://suiscan.xyz/mainnet/account/${token().rights.creator}`,
    ]);
  });

  test('AC-2: опасное — словом «Danger» и причиной; источник отказал — «Not checked»', () => {
    const inside = region(markup({ token: { data: token('danger') } }, 'contract'), 'Token rights');
    expect(inside).toContain('Minting Danger One address can mint more');
    const failed = region(markup({ token: down }, 'contract'), 'Token rights');
    for (const title of ['Minting', 'Freezing', 'Upgrades', 'Sellability']) expect(failed).toContain(`${title} Not checked Data source is unavailable`);
    expect(region(markup({ token: {} }, 'contract'), 'Token rights')).not.toContain('Not checked');
  });

  test('чужой текст остаётся текстом', () => {
    const data = rights({});
    data.rights.notes = ['<img src=x onerror=alert(1)>'];
    expect(markup({ token: { data } }, 'contract')).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(links(markup({}, 'contract', { coinType: 'javascript:alert(1)' }))).toHaveLength(1);
  });
});

describe('Live simulation', () => {
  test('AC-5: формула, сеть, разница, чекпоинт и пул из ответа', () => {
    const inside = region(markup(proof(), 'simulation'), 'Live simulation');
    expect(inside).toContain('For $1,000, if linked wallets sell first');
    expect(inside).toContain('Our formula, same pool $967.74 The network $967.70 Difference $0.04');
    expect(inside).toContain(`Checkpoint ${CHECKPOINT.toLocaleString('en-US')}`);
    expect(inside).not.toMatch(SOURCE_LABEL);
    expect(inside).toContain('Check against live network state');
  });

  test('до запуска — условие и кнопка; список встаёт под кнопку, место под ответ занято; кнопка ждёт продавца и уже идущую симуляцию', () => {
    const inside = (part: Partial<ScreenState>) => {
      const whole = markup(part, 'simulation');
      return whole.slice(whole.indexOf('aria-label="Live simulation"'));
    };
    expect(region(markup({}, 'simulation'), 'Live simulation')).toBe('For $1,000, if linked wallets sell first Check against live network state');
    const names = ['Our formula, same pool', 'The network', 'Difference', 'Checkpoint', 'Pool'];
    const running = inside({ proof: { amountUsd: 1_000, x: BASE } });
    expect(region(running, 'Live simulation')).not.toContain('Not checked');
    for (const whole of [running, inside(proof())]) {
      const list = whole.indexOf('<ul class="sums">');
      expect(list).toBeGreaterThan(whole.indexOf('Check against live network state'));   // кнопка не сдвинется
      for (const name of names) expect(whole.indexOf(name, list)).toBeGreaterThan(list);
      // Неразрывный пробел держит строку: у пустой ячейки высоты нет.
      expect(whole).not.toMatch(/<(b|span)><\/\1><\/li>/);
    }
    const press = (part: Partial<ScreenState>) => {
      const s = state(part);
      const onCheck = vi.fn();
      const [button] = buttons(Simulation({ state: s, m: model(s), onCheck }));
      button!.onClick!({} as never);
      expect(onCheck).toHaveBeenCalledOnce();
      return button!.disabled;
    };
    expect(press({})).toBe(false);
    expect(press({ clusters: {} })).toBe(true);
    expect(press({ proof: { amountUsd: 1_000, x: BASE } })).toBe(true);
    expect(press({ proof: { amountUsd: 1_000, x: BASE, ...down } })).toBe(false);
    expect(shown({ proof: { amountUsd: 1_000, x: BASE } }, 'simulation')).toContain('Running the simulation…');
  });

  test('отказ и «посчитать нельзя» — «Not checked» с причиной', () => {
    const refused = { ok: false, reason: 'No such linked group', curveUsd: null, leftUsd: null, at } as const;
    for (const [answer, why] of [[{ data: refused }, 'No such linked group'], [down, 'Data source is unavailable']] as const) {
      const inside = shown({ proof: { amountUsd: 1_000, x: BASE, ...answer } }, 'simulation');
      expect(inside).toContain('The network Not checked Difference Not checked');
      expect(inside).toContain(`Not checked. ${why}`);
    }
  });
});

describe('Explanation', () => {
  const explain = (part: object = {}, amountUsd = 1_000) => ({ explain: { amountUsd, data: { ...explained, ...part } } });

  test('текст по строкам, кто написал; времени цен нет', () => {
    const inside = region(markup(explain()), 'Explanation');
    expect(inside).toContain('Explanation written by rules');
    expect(inside).toContain('Selling moves this pool a lot. Start small.');
    expect(inside).not.toContain('UTC');
    expect(region(markup(explain({ by: 'ai' })), 'Explanation')).toMatch(/^Explanation written by AI /);
  });

  test('вердикт текста разошёлся с экраном — сказано об этом', () => {
    const level = model(state()).verdict!.level;
    const other = level === 'broken' ? 'solid' : 'broken';
    expect(region(markup(explain({ level })), 'Explanation')).not.toContain('calculated separately');
    expect(region(markup(explain({ level: other })), 'Explanation')).toContain('they were calculated separately');
  });

  test('другая сумма, загрузка, отказ', () => {
    const stale = region(markup(explain({}, 500)), 'Explanation');
    expect(stale).toContain('Explain this amount');
    expect(stale).not.toContain('Selling moves');
    expect(region(markup(), 'Explanation')).toContain('Writing…');
    expect(region(markup({ explain: { amountUsd: 1_000, ...down } }), 'Explanation')).toContain('No explanation. Data source is unavailable');
  });

  test('отказ: «Try again» — только если повтор может помочь', () => {
    const refused = (code: ErrorCode) => region(markup({ explain: { amountUsd: 1_000, error: { code, message: 'No luck' } } }), 'Explanation');
    for (const code of ['UPSTREAM_UNAVAILABLE', 'RATE_LIMITED'] as const) expect(refused(code)).toBe('Explanation No explanation. No luck Try again');
    for (const code of ['INVALID_INPUT', 'TOKEN_NOT_FOUND', 'NO_MARKET'] as const) expect(refused(code)).toBe('Explanation No explanation. No luck');
    // Ждём, ответили или сумма уже другая — повторять нечего.
    for (const part of [{}, explain(), { explain: { amountUsd: 500, ...down } }]) expect(region(markup(part), 'Explanation')).not.toContain('Try again');
  });
});

test('«Holding»: симуляции и объяснения нет, остальные строки на месте', () => {
  const s = shown({ holding: 1_000_000 });
  for (const name of ['Holders', 'Pool', 'Contract']) expect(s).toContain(name);
  expect(s).not.toMatch(/Simulation|Explanation/);
});

test('запрещённых слов нет ни в одной раскрытой строке', () => {
  const part = { ...proof(), clusters: { data: report({ largestHolder: HOLDER }) }, wider: { data: curve }, explain: { amountUsd: 1_000, data: explained } };
  for (const open of ['holders', 'pool', 'contract', 'simulation'] as const) {
    expect(shown(part, open)).not.toMatch(/scam|insider|sniper|risky|right away|immediately/i);
  }
});
