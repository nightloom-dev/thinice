import { readFileSync } from 'node:fs';
import type { ReactElement } from 'react';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { whyOf } from '../../components/claims';
import { PostScreen } from '../../components/post';
import { type Checked, PostTitle, PostView, splitPost } from '../../components/post/view';
import { STROKE } from '../../components/ink/pen.ts';
import { POST_EXAMPLE, ResolveAnswer } from '../../components/smart-input';
import { CLAIMS, curve, LOFI, token } from '../../e2e/mocks';
import { AI_MAX_CHARS } from '../../lib/thresholds.ts';
import type { ApiError, Check, ClusterReport, ExplainResponse, ResolveResult } from '../../src/contracts';
import { fontWidth } from './font.ts';
import { SOURCE_LABEL, gluedText, rightsAnswers, text } from './text';

// DOM в тестах нет: хуки React держим в массиве, экран «перерисовываем» вызовом компонента.
const hooks = vi.hoisted(() => ({ on: false, cells: [] as { current: unknown }[], next: 0, push: vi.fn(), leave: undefined as (() => void) | undefined }));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  const cell = (initial: unknown) => (hooks.cells[hooks.next++] ??= { current: initial });
  return {
    ...react,
    useRef: (initial: unknown) => (hooks.on ? cell(initial) : react.useRef(initial)),
    useEffect: (effect: () => () => void, deps: unknown[]) => { if (hooks.on) hooks.leave ??= effect(); else react.useEffect(effect, deps); },
    useState: (initial: unknown) => {
      if (!hooks.on) return react.useState(initial);
      const state = cell(initial);
      return [state.current, (value: unknown) => { state.current = typeof value === 'function' ? (value as (now: unknown) => unknown)(state.current) : value; }];
    },
  };
});
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: hooks.push }), usePathname: () => '/post' }));

const post = `$LOFI ${CLAIMS[0].quote}, ${CLAIMS[1].quote}. Also ${CLAIMS[2].quote}! LFG`;
const claims = [...CLAIMS];
const coin = { coinType: LOFI, amountUsd: 500 };
const clusters: ClusterReport = {
  check: { id: 'clusters', status: 'ok', title: 'Linked wallets', detail: 'None', source: 'Sui GraphQL' },
  clusters: [], largestHolder: null, analysedWallets: 100, stamp: curve.stamp,
};
const state: Checked['state'] = { token: { data: token() }, curve: { data: curve }, clusters: { data: clusters }, amountUsd: 500 };
const statuses = ['not checkable', 'supported', 'contradicted'] as const;
const explained: ExplainResponse = {
  text: '', by: 'ai', level: 'solid', pricesAt: curve.stamp.at, claims: claims.map(({ quote }, i) => ({ quote, status: statuses[i]! })),
};
const error: ApiError['error'] = { code: 'UPSTREAM_UNAVAILABLE', message: 'The server did not answer. Try again.' };

const drawn = (part: Partial<Checked> = {}) =>
  html(<PostView checked={{ text: post, coin, claims, explain: { data: explained }, state, ...part }} onRetry={() => {}} />);
/** Невидимая копия самого длинного ответа под разбором: она только держит место. */
const spare = /<div class="held" aria-hidden="true">(.*?)<\/div>(?=<\/div><div><div class="btns">)/;
/** Что видит человек: без этой копии. */
const render = (part: Partial<Checked> = {}) => drawn(part).replace(spare, '');
/** Заголовок экрана: на странице он один. */
const title = (part: Partial<Checked> = {}) => {
  const found = [...html(<PostTitle checked={{ text: post, coin, claims, explain: { data: explained }, state, ...part }} />).matchAll(/<h1[^>]*>(.*?)<\/h1>/g)];
  expect(found).toHaveLength(1);
  return text(found[0]![1]!);
};
const question = 'Is what the post says true?';
/** Слова, по которым прошёл штрих, подряд: сумма под разбором сюда не входит. */
const struck = (markup: string) => [...markup.split('What comes back')[0]!.matchAll(/ti-struck">([^<]*)</g)].map(([, word]) => word).join('');
const rows = (markup: string) => [...markup.matchAll(/<li class="tw">.*?<\/li>/g)].map(([row]) => row);
const print = fontWidth('public/fonts/besley-400.ttf');
/** Сколько строк займёт печатный текст размера `size` в колонке `box`. */
const lines = (words: string, box: number, size = 16, width = print) => words.split(' ').reduce(({ count, at }, word) => {
  const wide = width(word) * size, space = print(' ') * size;
  return at && at + space + wide > box ? { count: count + 1, at: wide } : { count, at: at + (at ? space : 0) + wide };
}, { count: 1, at: 0 }).count;
/** Колонка страницы на экране шириной `screen`: поля — из `.ti-page`, их сверяет тест места под пояснение. */
const column = (screen: number) => screen - 2 * Math.max(20, Math.min(screen * 0.0333, 48));
const screens = Array.from({ length: 1440 - 320 + 1 }, (_, i) => 320 + i);
/** Правила, которые на экране до `until` px меняют `rule`: значения по порядку файла, последнее подходящее и работает. */
const until = (css: string, rule: string) =>
  [...css.matchAll(/^@media \(max-width: (\d+)px\) \{ (\S+) \{ min-height: (.*?); \} \}$/gm)].filter(([, , name]) => name === rule).map(([, px, , value]) => ({ px: Number(px), value: value! }));

describe('текст по строкам', () => {
  test('каждая цитата в своей строке и на своём месте, весь текст сохранён', () => {
    const { lines, rest, lost } = splitPost(post, claims.map(({ quote }) => quote));
    expect(lines).toEqual([
      { claim: 0, before: '$LOFI ', after: ',' },
      { claim: 1, before: '', after: '.' },
      { claim: 2, before: 'Also ', after: '!' },
    ]);
    expect(rest).toBe('LFG');
    expect(lost).toEqual([]);
  });

  test('порядок строк — по тексту, а не по списку; повтор цитаты берёт следующее место', () => {
    const { lines, lost } = splitPost('safe and burned, safe', ['burned', 'safe', 'safe']);
    expect(lines.map(({ claim }) => claim)).toEqual([1, 0, 2]);
    expect(lost).toEqual([]);
  });

  test('цитата внутри другой и цитата не из текста места не получают', () => {
    expect(splitPost('no one can mint more', ['mint', 'no one can mint more', 'No one can mint'])).toEqual({
      lines: [{ claim: 1, before: '', after: '' }], rest: '', lost: [0, 2],
    });
  });

  test('цитата с концом посреди слова не рвёт его, соседняя цитата вплотную остаётся целой', () => {
    expect(splitPost('safe/liquid', ['safe', 'liquid']).lines.map(({ after }) => after)).toEqual(['/', '']);
    expect(splitPost('unmintable token', ['unmint'])).toMatchObject({ lines: [{ after: 'able token' }], rest: '' });
  });

  const hype = 'Hidden gem $LOFI while nobody is watching. LP is locked, team can not mint. Aped $3k, 10x soon';
  const hypeQuotes = ['LP is locked', 'team can not mint', '10x soon'];
  /** Строки, как их видит читатель: цитата или сумма между своим началом и концом. */
  const read = (text: string, quotes: string[], amountUsd?: number) => {
    const { lines, rest } = splitPost(text, quotes, amountUsd);
    return [...lines.map(({ claim, sum, before, after }) => before + (claim === undefined ? sum ?? '' : quotes[claim]) + after), ...(rest ? [rest] : [])];
  };

  test('ряд одинаковых знаков на весь предел поста разбирается сразу, а не перебором', () => {
    // С перебором «!!!…a» занимает больше минуты: тест упал бы по времени.
    for (const run of ['!', '. ', '1.', '$1,', ', ']) {
      const long = `${run.repeat(AI_MAX_CHARS / run.length)}a`;
      expect(read(long, [], 3_000).join('').replace(/\s/g, '') === long.replace(/\s/g, ''), run).toBe(true);
    }
  });

  test('фраза без обещания и фраза с суммой — свои строки, склеенный текст равен исходному', () => {
    expect(splitPost(hype, hypeQuotes, 3_000)).toEqual({
      lines: [
        { before: 'Hidden gem $LOFI while nobody is watching.', after: '' },
        { claim: 0, before: '', after: ',' },
        { claim: 1, before: '', after: '.' },
        { sum: '$3k', before: 'Aped ', after: ',' },
        { claim: 2, before: '', after: '' },
      ],
      rest: '', lost: [],
    });
    expect(read(hype, hypeQuotes, 3_000).join(' ')).toBe(hype);
  });

  test('суммы в тексте нет или она внутри цитаты — строки с суммой нет', () => {
    const sums = (text: string, quotes: string[], amountUsd = 3_000) => splitPost(text, quotes, amountUsd).lines.flatMap(({ sum }) => sum ?? []);
    expect(sums(hype, hypeQuotes, 1_000)).toEqual([]);
    expect(sums('Aped $3k, 10x soon', ['Aped $3k, 10x soon'])).toEqual([]);
    expect(read(hype, hypeQuotes, 1_000)).toEqual(read(hype, hypeQuotes, 3_000));
    for (const same of ['$3k', '$3K', '$3,000', '$3000', '3000$', '3k$', '$3,000.00']) expect(sums(`Aped ${same}. LFG`, []), same).toEqual([same]);
    for (const other of ['$3m', '$3.5k', '$30k', '13000$', '$3kk', '$LOFI3000']) expect(sums(`Aped ${other}. LFG`, []), other).toEqual([]);
  });

  test('число без «$» — сумма, только если равно сумме из разбора и считает доллары', () => {
    const sums = (text: string, quotes: string[] = [], amountUsd = 5_000) => splitPost(text, quotes, amountUsd).lines.flatMap(({ sum }) => sum ?? []);
    for (const same of ['5k', '5K', '5,000', '5000']) {
      for (const end of ['', '.', ', you should too', ' into it', ' USDC', '!🚀', '\nHolders are up']) expect(sums(`I just put in ${same}${end}`), same + end).toEqual([same]);
      expect(sums(`I just put in ${same}, you should too`, [], 1_000), same).toEqual([]);
    }
    // Множитель, люди, монеты, доля, предел и номер — не деньги, даже когда число совпало.
    for (const other of ['5kx', '5000x', '5k holders', '5,000 wallets', '5k on-chain wallets', '5k investors', '5k LOFI', '5k $LOFI', '5000%', '5k+', '5k-10k', '1-5k', '#5000', '€5k', '0.5k']) {
      expect(sums(`LFG ${other}`), other).toEqual([]);
    }
    expect(sums('easy 20x from here', [], 20)).toEqual([]);
    expect(sums('I put in 5k, easy 20x', ['I put in 5k'])).toEqual([]);
    // Из двух одинаковых берём ту, что точно деньги.
    expect(sums('Already 5k holders. I put in 5k')).toEqual(['5k']);
    expect(splitPost('Already 5k holders. I put in 5k', [], 5_000).lines.at(-1)).toMatchObject({ before: 'I put in ', sum: '5k' });
    expect(sums('Day 5000. Aped $5k')).toEqual(['$5k']);
  });

  test.each<[string, string[], string[]]>([
    // Часть предложения без границы остаётся с цитатой, с обеих сторон.
    ['I checked: LP is locked and safe. Buy now! Also no mint here', ['LP is locked', 'no mint'], ['I checked: LP is locked and safe.', 'Buy now!', 'Also no mint here']],
    ['LP is locked and no mint', ['LP is locked', 'no mint'], ['LP is locked', 'and no mint']],
    // Перевод строки кончает фразу, точка в числе, адресе и номере пункта — нет.
    ['gm\n1. LP is locked\n2. no mint', ['LP is locked', 'no mint'], ['gm', '1. LP is locked', '2. no mint']],
    ['See x.com at 1.5 LP is locked', ['LP is locked'], ['See x.com at 1.5 LP is locked']],
    // Точка внутри самой цитаты и эмодзи за восклицательным знаком.
    ['LP is locked. LFG!🚀 no mint', ['LP is locked.', 'no mint'], ['LP is locked.', 'LFG!🚀', 'no mint']],
    // Фраза с суммой отдельно от соседних фраз и от цитаты, с которой она в одном предложении.
    ['LP is locked so I aped $3k because no mint', ['LP is locked', 'no mint'], ['LP is locked', 'so I aped $3k because', 'no mint']],
    ['LP is locked. gm. Aped $3k into it. LFG', ['LP is locked'], ['LP is locked.', 'gm.', 'Aped $3k into it.', 'LFG']],
  ])('%j', (post, quotes, expected) => {
    expect(read(post, quotes, 3_000)).toEqual(expected);
    expect(expected.join('').replace(/\s/g, '')).toBe(post.replace(/\s/g, ''));
  });
});

describe('разбор поста', () => {
  test('три статуса словами, зачёркнуто только неверное, у подтверждённого — подчёркивание и галочка', () => {
    const markup = render();
    const [forecast, safety, liquidity] = rows(markup);
    expect(text(forecast!)).toContain('not checkable A price forecast.');
    expect(struck(forecast!)).toBe('');
    expect(forecast).toMatch(/ti-pen[^>]*>not checkable</);
    expect(text(safety!)).toContain('supported No one can mint more.');
    expect(safety).toContain('ti-tick');
    expect(struck(liquidity!)).toBe(CLAIMS[2].quote);
    expect(liquidity!.match(/ti-struck/g)).toHaveLength(CLAIMS[2].quote.split(' ').length); // по штриху на слово
    expect(text(liquidity!)).toContain('contradicted');
    expect(liquidity).not.toContain('ti-tick');
    // Штрих цитату не меняет: пост читается подряд.
    expect(gluedText(liquidity!)).toMatch(/^Also liquidity is \$5M deep!contradicted/);
  });

  test('ненайденная цитата — отдельной строкой и без штриха', () => {
    const markup = render({ text: 'Aping $LOFI', claims: [claims[2]!], explain: { data: { ...explained, claims: [explained.claims[2]!] } } });
    expect(struck(markup)).toBe('');
    expect(rows(markup)).toHaveLength(1);
    expect(text(markup)).toMatch(/Aping \$LOFI liquidity is \$5M deep These exact words are not in the post\. contradicted/);
  });

  test('HTML в посте остаётся текстом', () => {
    const quote = '<b>can’t rug</b>';
    const markup = render({
      text: `<script>alert(1)</script> ${quote}`, claims: [{ quote, type: 'safety' }],
      explain: { data: { ...explained, claims: [{ quote, status: 'contradicted' }] } },
    });
    expect(markup).not.toMatch(/<script|<b>can/);
    expect(markup).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(struck(markup)).toBe('&lt;b&gt;can’t rug&lt;/b&gt;');
  });

  test.each<[string, Partial<Checked>]>([
    ['объяснение не пришло', { explain: { error } }],
    ['обещания не прочитаны', { claims: undefined, explain: undefined }],
  ])('%s — «Not checked» и «Try again», ни статуса, ни штриха', (_, part) => {
    const markup = render(part);
    expect(text(markup)).toContain('Not checked');
    expect(text(markup)).toContain('Try again');
    expect(text(markup)).toContain(CLAIMS[2].quote);
    expect(text(markup)).not.toMatch(/supported|contradicted|not checkable|match the chain/);
    expect(struck(markup)).toBe('');
  });

  test('статус чужой цитаты не подставляем', () => {
    const markup = render({ explain: { data: { ...explained, claims: [{ quote: 'other', status: 'supported' }, ...explained.claims.slice(1)] } } });
    expect(text(rows(markup)[0]!)).toMatch(/Not checked/);
  });

  test('ждём: текст уже на месте, строк столько же, статусов нет', () => {
    const waiting = render({ explain: undefined, state: undefined });
    expect(rows(waiting)).toHaveLength(rows(render()).length);
    expect(text(waiting)).not.toMatch(/Not checked|supported|contradicted|back/);
    expect(text(html(<PostView checked={{ text: post }} onRetry={() => {}} />))).toBe(`reading the post ${post}`);
  });

  test('ответ пером, «Not checked» — печатью и на месте не ниже ожидания: строки под ним не сдвигаются', () => {
    // Ответ — второй в строке и пока ждём, и пером, и печатью: правило `.tw > :nth-child(2)` достаёт до каждого.
    const second = (markup: string) => rows(markup).map((row) => /^<li class="tw"><p[^>]*>.*?<\/p><p class="([^"]*)/.exec(row)![1]);
    expect(second(render({ explain: undefined }))).toEqual(Array(3).fill('ti-pen pen-note tw-pen'));
    expect(second(render())).toEqual(Array(3).fill('ti-pen pen-note tw-pen'));
    expect(second(render({ explain: { error } }))).toEqual(Array(3).fill('print-lead'));
    // Высота слова пером — кегль на межстрочный; кегль один на оба правила, и телефон меняет его, а не `.tw-pen`.
    const css = readFileSync('components/ink/screens.css', 'utf8');
    const [, leading] = /^\.tw-pen \{ font-size: var\(--tw-pen\); line-height: ([\d.]+);/m.exec(css)!;
    expect(css).toContain(`.tw > :nth-child(2) { min-height: calc(${leading} * var(--tw-pen));`);
    expect(css.match(/\.tw-pen \{[^}]*font-size/g)).toHaveLength(1);
  });

  test('пост без обещаний и слишком длинный пост названы', () => {
    expect(title({ claims: [] })).toBe('We found no claims in this post.');
    expect(text(render({ text: 'a '.repeat(3_000), claims: [] }))).toContain('longer than 4,000 characters');
    expect(text(render())).not.toContain('longer than');
  });
});

describe('первая строка', () => {
  const aped = `${post}. Aped $500`;
  /** Что в ней видно: без строки, которая держит место. */
  const first = (part: Partial<Checked> = {}) => text(/<div class="post-from.*?(?=<p class="held"|<ul>)/.exec(render({ text: aped, ...part }))![0]);
  const head = (part: Partial<Checked> = {}) => title({ text: aped, ...part });
  const calm: ExplainResponse = { ...explained, claims: explained.claims.map((claim, i) => ({ ...claim, status: i === 1 ? 'supported' : 'not checkable' })) };
  const alone = 'If price returns to where it was before you bought and you sell first.';
  /** Та же монета со связанной группой: первой продаёт она. */
  const group = (wallets: number): NonNullable<Checked['state']> => ({ ...state!, clusters: { data: { ...clusters, clusters: [{
    id: '1', kind: 'linked', wallets: Array.from({ length: wallets }, (_, i) => `0x${i}`), links: [], tokens: String(4e15), supplyPct: 0.4, netChange24h: '0', valueUsd: null,
  }] } } });
  /** Строка под заголовком, какой её видно: вопрос и место под ответ не в счёт. */
  const lead = (part: Partial<Checked> = {}) => {
    const markup = html(<PostTitle checked={{ text: aped, coin, claims, explain: { data: calm }, state, ...part }} />);
    return /<\/h1><p class="print-lead">([^<]*)<\/p><\/div><div class="held"/.exec(markup)?.[1];
  };
  const all = (status: 'supported' | 'not checkable') => ({ explain: { data: { ...calm, claims: calm.claims.map((claim) => ({ ...claim, status })) } } });

  test('ответ — в заголовке экрана: опровергнутое, а если такого нет — деньги; остальное — в абзаце; сумма та же, что внизу', () => {
    const [, back] = /(\$\d+) back/.exec(text(render().split('What comes back')[1]!))!;
    const money = `Follow it with $500 and ${back} comes back.`;
    // Деньги в абзаце — условие сразу за ними.
    expect([head(), first()]).toEqual(['1 of 3 claims doesn’t match the chain.', `${money} ${alone}`]);
    expect([head({ claims: [] }), first({ claims: [] })]).toEqual(['We found no claims in this post.', `${money} ${alone}`]);
    // «Проверили, сходится» в заголовке читалось бы как одобрение.
    const calmly = { explain: { data: calm } };
    expect([head(calmly), first(calmly)]).toEqual([money, 'Only 1 of 3 claims could be checked, and it matches the chain.']);
    expect([head(all('supported')), first(all('supported'))]).toEqual([money, '3 of 3 claims could be checked, and they match the chain.']);
    expect([head(all('not checkable')), first(all('not checkable'))]).toEqual([money, 'We could check 0 of 3 claims.']);
    // Сумма уже наверху — крупной пером внизу нет.
    const markup = render({ text: aped });
    expect(markup.split('<ul>')[0]).toContain(`and <span class="ti-pen pen-value" data-ink="word">${back}</span> comes back`);
    expect(markup).not.toContain('pen-amount');
    expect(render().match(/pen-amount/g)).toHaveLength(1);
  });

  test('денег назвать не можем — в заголовке, сколько проверено, сходится ли — в абзаце', () => {
    // Суммы нет ни в ответе, ни в посте: первое — ещё и повод сказать, что совпадение не о цене.
    for (const [part, tail] of [[{ state: { ...state!, curve: { error } } }, ' It says nothing about the price.'], [{ text: post }, '']] as const) {
      const said = (more: Partial<Checked>) => [head({ ...part, ...more }), first({ ...part, ...more })];
      expect(said({})).toEqual(['1 of 3 claims doesn’t match the chain.', '']);
      expect(said({ explain: { data: calm } })).toEqual(['Only 1 of 3 claims could be checked.', `It matches the chain.${tail}`]);
      expect(said(all('supported'))).toEqual(['3 of 3 claims could be checked.', `They match the chain.${tail}`]);
      expect(said(all('not checkable'))).toEqual(['We could check 0 of 3 claims.', '']);
    }
  });

  test('выход плохой, а обещания сходятся — «It says nothing about the price.»; в остальных случаях этой фразы нет', () => {
    const tail = 'It says nothing about the price.';
    const calmly = { explain: { data: calm } };
    // 99 % теряется: уровень `broken`.
    const drained = { state: { ...state!, curve: { data: { ...curve, sell: curve.sell.map((p) => ({ ...p, usd: p.usd / 100 })) } } } };
    expect([head({ ...calmly, ...drained }), first({ ...calmly, ...drained })])
      .toEqual(['Follow it with $500 and $5 comes back.', `Only 1 of 3 claims could be checked, and it matches the chain. ${tail}`]);
    expect(first({ ...all('supported'), ...drained })).toBe(`3 of 3 claims could be checked, and they match the chain. ${tail}`);
    // Суммы в посте нет — выход стоит внизу, и он тот же.
    expect(first({ text: post, ...calmly, ...drained })).toBe(`It matches the chain. ${tail}`);
    const blocked = { ...token(), sellable: { ...token().sellable, status: 'danger' as const, detail: 'A test sale failed' } };
    expect(first({ text: post, ...calmly, state: { ...state!, token: { data: blocked } } })).toBe(`It matches the chain. ${tail}`);
    // Выход держит, ответа о монете ещё нет, проверить не вышло ничего, есть опровергнутое.
    for (const part of [calmly, { text: post, ...calmly }, { text: post, ...calmly, state: undefined }, { ...drained, ...all('not checkable') }, drained, { ...drained, text: post }]) {
      expect(first(part)).not.toContain(tail);
    }
    // Место под фразу занято до ответа на любом экране: строка — 29.7 px.
    const css = readFileSync('components/ink/screens.css', 'utf8');
    expect(css).toMatch(/^\.post-from \{ display: grid; [^}]*min-height: 48px; \}/m);
    const kept = until(css, '.post-from');
    for (const screen of screens) {
      const place = parseFloat(kept.findLast(({ px }) => screen <= px)?.value ?? '48');
      expect(lines(`They match the chain. ${tail}`, column(screen), 22) * 29.7, `${screen} px`).toBeLessThanOrEqual(place);
    }
  });

  test('ответа нет — в заголовке вопрос; место под вопрос и ответ занято с открытия страницы', () => {
    const waiting: Partial<Checked>[] = [{ state: undefined }, { explain: undefined }, { coin: undefined, claims: undefined, explain: undefined }, { explain: { error } }, { claims: undefined, explain: undefined }];
    for (const part of waiting) expect(head(part)).toBe(question);
    const cells = (checked: Checked | null) => text(html(<PostTitle checked={checked} />));
    const place = 'We check each claim against the chain. Follow it with $10,000 and $10,000 comes back. If price returns to where it was before you bought and 1000 linked wallets sell first.';
    expect(cells(null)).toBe(`${question} ${place}`);
    // Ответ пришёл — вопрос не исчезает, а становится невидимым: строк не меньше.
    const answered = html(<PostTitle checked={{ text: aped, coin, claims, explain: { data: explained }, state }} />);
    expect(text(answered)).toBe(`1 of 3 claims doesn’t match the chain. ${question} ${place}`);
    expect(answered).toContain('<div class="held" aria-hidden="true"><p class="print-title">Is what');
    expect(answered).toMatch(/<div class="held" aria-hidden="true"><p class="print-title"><span>Follow it with .*<\/p><p class="print-lead">If price returns [^<]*<\/p><\/div><\/div>$/);
    expect(answered).toMatch(/^<div class="post-title" aria-live="polite">/);
  });

  test('под заголовком с суммой — её условие: с группой — сколько в ней кошельков; $0 и нет суммы — условия нет', () => {
    expect(lead()).toBe(alone);
    expect(lead({ state: group(390) })).toBe('If price returns to where it was before you bought and 390 linked wallets sell first.');
    // Группа держит 0% — о кошельках фраза молчит.
    const dust = group(3);
    const zero = dust.clusters.data!.clusters.map((c) => ({ ...c, supplyPct: 0 }));
    expect(lead({ state: { ...dust, clusters: { data: { ...dust.clusters.data!, clusters: zero } } } })).toBe('If price returns to where it was before you bought.');
    // Кошельки проверены не до конца: сумма — за своей продажей, и условие о ней же.
    const some = group(390);
    expect(lead({ state: { ...some, clusters: { data: { ...some.clusters.data!, check: { ...clusters.check, status: 'unknown' } } } } })).toBe(alone);
    const blocked = { ...token(), sellable: { ...token().sellable, status: 'danger' as const, detail: 'A test sale failed' } };
    for (const part of [{ text: post }, { state: { ...state!, curve: { error } } }, { state: { ...state!, token: { data: blocked } } }, { explain: { data: explained } }]) expect(lead(part)).toBeUndefined();
  });

  test('условие «if price returns…» на экране одно: рядом с суммой наверху, а нет её в посте — у суммы внизу', () => {
    const condition = /If price returns to where it was before you bought and (?:you|3 linked wallets) sell first/g;
    const seen = (part: Partial<Checked>) => {
      const markup = html(<PostTitle checked={{ text: aped, coin, claims, explain: { data: explained }, state, ...part }} />) + render({ text: aped, ...part });
      return markup.split('What comes back').map((half) => text(half).match(condition)?.length ?? 0);
    };
    for (const state of [group(3), undefined]) {
      for (const part of [{}, { explain: { data: calm } }, { explain: { error } }, { claims: undefined, explain: undefined }, { claims: [] }]) {
        expect(seen({ ...part, ...(state && { state }) })).toEqual([1, 0]);
        expect(seen({ ...part, ...(state && { state }), text: post })).toEqual([0, 1]);
      }
    }
  });

  test('статусы ещё ждём — внизу нет ни суммы, ни графика: без условия она не стоит; причина и $0 условия не ждут', () => {
    const end = (part: Partial<Checked>) => text(render({ text: aped, explain: undefined, ...part }).split('What comes back')[1]!);
    expect(end({})).toMatch(/^"> checking the claims Check this trade/);
    expect(end({ state: undefined })).toMatch(/^"> reading the pool Check this trade/);
    expect(end({ state: { ...state!, curve: { error } } })).toContain('Not checked The server did not answer.');
    const blocked = { ...token(), sellable: { ...token().sellable, status: 'danger' as const, detail: 'A test sale failed' } };
    // $0 — уже в заголовке, здесь — монета и причина целиком.
    expect(end({ state: { ...state!, token: { data: blocked } } })).toMatch(/^"> Buying LOFI\. A test sale failed Check this trade/);
    // Суммы в посте нет — условие своё, ждать нечего.
    expect(end({ text: post })).toMatch(/you sell first: \$500 \$\d+ back/);
  });

  test('чужой статус в счёт проверенных не идёт', () => {
    const claims = [{ quote: 'other', status: 'supported' as const }, ...calm.claims.slice(1)];
    expect(first({ explain: { data: { ...calm, claims } } })).toContain('Only 1 of 3 claims could be checked');
    expect(head({ explain: { data: { ...calm, claims } }, text: post })).toBe('Only 1 of 3 claims could be checked.');
  });

  test('продать нельзя — $0 и причина; цена не пришла, суммы в посте или монеты нет — фразы нет', () => {
    const blocked = { ...token(), sellable: { ...token().sellable, status: 'danger' as const, detail: 'A test sale failed' } };
    expect(first({ state: { ...state, token: { data: blocked } } })).toContain('Follow it with $500 and $0 comes back. A test sale failed.');
    // Ничего не опровергнуто — $0 в заголовке, причина — в абзаце, перед итогом проверки.
    const stuck = { state: { ...state, token: { data: blocked } }, explain: { data: calm } };
    expect([head(stuck), first(stuck)]).toEqual(['Follow it with $500 and $0 comes back.', 'A test sale failed. Only 1 of 3 claims could be checked, and it matches the chain. It says nothing about the price.']);
    for (const part of [{ text: post }, { coin: { ...coin, amountUsd: 700 } }, { coin: undefined }, { state: { ...state, curve: { error } } }]) {
      expect(first(part)).not.toContain('Follow it');
      expect(head({ ...part, explain: { data: calm } })).not.toContain('Follow it');
    }
  });

  test('сеть не даёт продать — везде коротко, текст её ошибки любой длины свёрнут под разбором', () => {
    const blockedBy = (detail: string, words = aped) => {
      const data = { ...token(), sellable: { ...token().sellable, status: 'danger' as const, detail } };
      const part = { state: { ...state, token: { data } } };
      const markup = render({ text: words, ...part });
      return { said: first(part), row: text(rows(markup).at(-1)!), held: text(/<p class="held".*?<\/p>/.exec(markup)?.[0] ?? ''), end: markup.split('What comes back')[1]! };
    };
    const detail = `The network rejects a buy and an immediate sale: ${'MoveAbort in 0x2::coin::split, '.repeat(9)}code 7`;
    const { said, row, held, end } = blockedBy(detail);
    expect(said).toBe('Follow it with $500 and $0 comes back. The network blocks selling it.');
    expect(said.length).toBeLessThan(held.length);
    expect(row).toBe('Aped $500 $0 back The network blocks selling it.');
    for (const [markup, shown] of [[end, 'Buying LOFI. The network blocks selling it'], [blockedBy(detail, post).end, 'Buying LOFI. The network blocks selling it $500 $0 back']] as const) {
      expect(markup).toContain(`<details><summary>What the network answered</summary><p>${detail}</p></details>`);
      expect(text(markup.replace(/<details>.*?<\/details>/, ''))).toMatch(new RegExp(`^"> ${shown.replaceAll('$', '\\$')} Check this trade`));
    }
    // Начало этой фразы пишет проверка: сменится там — длинный текст вернётся в первую строку.
    expect(readFileSync('lib/simulate/sellable.ts', 'utf8')).toContain('`The network rejects ');
    // Рынка нет — сеть ни при чём.
    const { said: none, end: market } = blockedBy('No market to sell this coin');
    expect(none).toContain('$0 comes back. No market to sell this coin.');
    expect(market).not.toContain('<details>');
  });

  test('пока суммы нет — место под фразу занято строкой, которую не видно и не слышно', () => {
    const held = (part: Partial<Checked> = {}) => /<p class="held" aria-hidden="true">.*?<\/p>/.exec(render({ text: aped, ...part }))?.[0];
    for (const part of [{ state: undefined }, { explain: undefined }]) {
      expect(first(part)).toBe('checking the claims');
      expect(held(part)).toBe(held());
    }
    // Самый длинный исход: ни один ответ строк не прибавит.
    expect(text(held()!)).toBe('Follow it with $500 and $500 comes back. If price returns to where it was before you bought and 1000 linked wallets sell first.');
    const places = [...render({ text: aped }).matchAll(/<p class="held" aria-hidden="true">.*?<\/p>/g)].map(([place]) => text(place));
    // Отказ сети с итогом проверки той же длины, но рвётся на строки иначе: у него своё место.
    expect(places.slice(1)).toEqual(['The network blocks selling it. Only 3 of 4 claims could be checked, and they match the chain. It says nothing about the price.']);
    const blocked = { ...token(), sellable: { ...token().sellable, status: 'danger' as const, detail: 'The network rejects a sale' } };
    for (const state of [group(999), { ...group(999), token: { data: blocked } }]) {
      for (const explain of [{ data: explained }, { data: calm }, all('supported').explain]) {
        const said = first({ state, explain });
        expect(said.length).toBeLessThanOrEqual(text(held()!).length);
        for (const screen of screens) {
          const place = Math.max(...places.map((words) => lines(words, column(screen), 22)));
          expect(lines(said, column(screen), 22), `${screen} px: ${said}`).toBeLessThanOrEqual(place);
        }
      }
    }
    expect(held({ text: post })).toBeUndefined();
    const css = readFileSync('components/ink/screens.css', 'utf8');
    expect(css).toContain(':is(.post-from, .post-title, .post-sum) > * { grid-area: 1 / 1; } :is(.post-from, .post-title, .post-sum) > .held { visibility: hidden; }');
  });

  test('«5k» без знака доллара — та же фраза и своя строка с суммой назад', () => {
    const markup = render({ text: `${post}. I just put in 5k, you should too`, coin: { ...coin, amountUsd: 5_000 }, state: { ...state, amountUsd: 5_000 } });
    expect(text(markup)).toMatch(/Follow it with \$5,000 and \$[\d,]+ comes back\./);
    expect(text(rows(markup).at(-1)!)).toMatch(/^I just put in 5k , you should too \$[\d,]+ back$/);
    // «5k» под полным росчерком не прочесть, «5,000» — видно.
    const strokes = (typed: string) => /ti-struck">[^<]*<svg.*? d="([^"]*)"/.exec(rows(render({
      text: `LFG. Aped ${typed}`, coin: { ...coin, amountUsd: 5_000 }, claims: [], state: { ...state, amountUsd: 5_000, curve: { data: { ...curve, sell: curve.sell.map((p) => ({ ...p, usd: p.usd / 3 })) } } },
    })).at(-1)!)![1];
    expect(['5k', '$5k', '5000', '5,000'].map(strokes)).toEqual([STROKE.throughSmall, STROKE.throughSmall, STROKE.throughSmall, STROKE.through]);
  });

  test('кнопка карточки называется как на экране токена', () => {
    expect(render()).toMatch(/<button[^>]*>Share<\/button>/);
    expect(render()).not.toContain('Card for X');
  });
});

describe('сумма из поста', () => {
  const aped = `${post}. Aped $500`;
  const row = (part: Partial<Checked> = {}) => rows(render({ text: aped, ...part })).at(-1)!;

  test('зачёркнута, справа пером та же сумма назад, что без неё стояла бы внизу, без её условия', () => {
    const [, back] = /(\$\d+) back/.exec(text(render().split('What comes back')[1]!))!;
    expect(rows(render({ text: aped }))).toHaveLength(4);
    expect(struck(row())).toBe('$500');
    expect(text(row())).toBe(`Aped $500 ${back} back`);
    // Место под причину остаётся: строки ниже стоят там же, где ждали.
    expect(row()).toContain('<p class="tw-why fine">\u00a0</p>');
    expect(row()).toContain('ti-pen pen-note tw-pen');
    // Фраза без обещания — без статуса и без места под него.
    expect(render({ text: `gm. ${aped}` })).toContain('<li class="tw-plain"><p class="tw-line">gm.</p></li>');
  });

  test('продать нельзя — $0, рынка нет и цена не пришла — слова вместо суммы, без штриха', () => {
    const blocked = { ...token(), sellable: { ...token().sellable, status: 'danger' as const, detail: 'A test sale failed' } };
    expect(text(row({ state: { ...state, token: { data: blocked } } }))).toBe('Aped $500 $0 back A test sale failed.');
    const noPrice = (code: ApiError['error']['code']) => row({ state: { ...state, curve: { error: { code, message: 'No price' } } } });
    expect(text(noPrice('UPSTREAM_UNAVAILABLE'))).toBe('Aped $500 Not checked No price.');
    expect(text(noPrice('NO_MARKET'))).toBe('Aped $500 no exit market No price.');
    expect(struck(noPrice('NO_MARKET'))).toBe('');
  });

  test('статусы и сумма ждут друг друга; обещаний никто не разбирал — ждать нечего', () => {
    for (const part of [{ state: undefined }, { explain: undefined }]) {
      expect(rows(render({ text: aped, ...part }))).toHaveLength(4);
      expect(rows(render({ text: aped, ...part })).join('')).not.toMatch(/back|supported|contradicted|not checkable|Not checked/);
    }
    expect(text(row({ claims: undefined, explain: undefined }))).toMatch(/Aped \$500 \$\d+ back/);
  });
});

describe('пояснение к статусу', () => {
  type Data = NonNullable<NonNullable<Checked['state']>['token']['data']>;
  type Said = ExplainResponse['claims'][number]['status'];
  /** Строка с одной цитатой: слово статуса и пояснение. `data` — ответ о монете, `null` — его нет. */
  const why = (quote: string, type: (typeof claims)[number]['type'] | 'other', status: Said, data: Data | null = token()) => text(rows(render({
    text: quote, claims: [{ quote, type }], explain: { data: { ...explained, claims: [{ quote, status }] } },
    state: { ...state!, token: data ? { data } : { error } },
  }))[0]!).slice(quote.length + 1);
  const lp = (status: 'ok' | 'unknown') => ({ ...token(), lp: { id: 'lp' as const, status, title: 'Liquidity concentration', detail: '', source: 'Sui GraphQL' } });

  test('замок ликвидности подтвердить нечем — сказано, где видно её владельцев; проверки нет — только первое', () => {
    const lock = 'not checkable We can’t confirm a lock.';
    for (const quote of ['liquidity is locked forever', 'LP burned', 'burnt the LP', '$5M liquidity locked', 'LPs locked']) {
      expect(why(quote, 'other', 'not checkable', lp('ok')), quote).toBe(`${lock} Who holds the liquidity is under Pool in the full check.`);
      for (const data of [token(), lp('unknown'), null]) expect(why(quote, 'other', 'not checkable', data), quote).toBe(lock);
    }
    for (const quote of ['the team is doxxed', 'they will help you', 'whirlpool of gains', 'the supply is locked']) {
      expect(why(quote, 'other', 'not checkable', lp('ok')), quote).toBe('not checkable We have no check for this kind of claim.');
    }
    // Тема другая — пояснение своей темы.
    expect(why('liquidity is $5M deep', 'liquidity', 'not checkable', lp('ok'))).toBe('not checkable The sell check could not run.');
  });

  test('размер пула — не замок: число не сверяем, глубина видна в Pool; пулов или ответа нет — только первое', () => {
    const size = 'not checkable We don’t check this number.';
    const { liquidity } = token();
    for (const quote of ['liquidity is $5M deep', '500k in the pool', '2 million in liquidity', 'LP of 5,000,000 USDC']) {
      expect(why(quote, 'other', 'not checkable'), quote).toBe(`${size} The pool’s real depth is under Pool in the full check.`);
      for (const data of [{ ...token(), liquidity: { ...liquidity, pools: [] } }, null]) expect(why(quote, 'other', 'not checkable', data), quote).toBe(size);
    }
    // Ни замка, ни суммы — общая фраза; сумма не о пуле — тоже.
    for (const quote of ['The pool is safe', 'deep liquidity', '100% of LP is ours', '2 pools', '$5M market cap']) {
      expect(why(quote, 'other', 'not checkable', lp('ok')), quote).toBe('not checkable We have no check for this kind of claim.');
    }
  });

  const common = 'The mint, freeze, upgrade and sell checks found no problem.';
  const flagged = 'At least one of the mint, freeze, upgrade or sell checks raised a flag.';
  const upgrade = (part: Partial<Check>): Data => {
    const { rights, ...rest } = token(), [mint, freeze, was] = rights.checks;
    return { ...rest, rights: { ...rights, checks: [mint, freeze, { ...was, ...part }] } };
  };
  const unsellable = (): Data => ({ ...token(), sellable: { ...token().sellable, status: 'danger', detail: 'The network rejects a sale' } });

  test('названо одно право — сказано, что нашла его проверка; не одно или нет ответа о монете — общая фраза', () => {
    const destroyed = 'The UpgradeCap is destroyed: the package cannot be upgraded';
    for (const [quote, found] of [['Mint is renounced', 'No one can mint more'], ['no one can freeze you', 'No deny list'], ['can’t be frozen', 'No deny list'], ['not upgradeable', destroyed]] as const) {
      expect(why(quote, 'safety', 'supported', upgrade({ detail: destroyed })), quote).toBe(`supported ${found}.`);
      expect(why(quote, 'safety', 'supported', null), quote).toBe(`supported ${common}`);
    }
    for (const quote of ['no mint, no freeze', 'not a honeypot']) expect(why(quote, 'safety', 'supported'), quote).toBe(`supported ${common}`);
  });

  test('обещали, что код не обновить, а UpgradeCap жив и флагов нет — сказано, что обновить можно; флаг есть — общая фраза', () => {
    for (const quote of ['not upgradeable', 'Immutable contract', 'the code can’t be changed']) {
      expect(why(quote, 'safety', 'contradicted'), quote).toBe('contradicted The package can be upgraded, but an upgrade cannot change the supply.');
      for (const data of [token('danger'), unsellable(), upgrade({ status: 'unknown', detail: 'Could not look up the UpgradeCap' }), null]) {
        expect(why(quote, 'safety', 'contradicted', data), quote).toBe(`contradicted ${flagged}`);
      }
    }
    // Флаг у самой проверки обновления: названа — её находка.
    const held = 'The UpgradeCap is held by the creator: the package can be changed';
    expect(why('not upgradeable', 'safety', 'contradicted', upgrade({ status: 'warn', detail: held }))).toBe(`contradicted ${held}.`);
    expect(why('Immutable contract', 'safety', 'contradicted', upgrade({ status: 'warn', detail: held }))).toBe(`contradicted ${flagged}`);
  });

  test('находка — первая фраза проверки, точка в конце одна', () => {
    const said = (detail: string) => {
      const { rights, ...rest } = token(), [mint, freeze, upgrade] = rights.checks;
      return why('can’t be frozen', 'safety', 'supported', { ...rest, rights: { ...rights, checks: [mint, { ...freeze, detail }, upgrade] } });
    };
    for (const detail of ['No deny list', 'No deny list.', 'No deny list. Whether transfers can be paused was not checked', 'No deny list. One. Two.']) expect(said(detail), detail).toBe('supported No deny list.');
    expect(said('Fee 0.25% of x.y')).toBe('supported Fee 0.25% of x.y.');
  });

  test('ответа о монете ещё нет, а статусы пришли — место под пояснение пустое, готовый текст на глазах не меняется', () => {
    const quotes = [{ quote: 'Mint is renounced', type: 'safety' as const }, { quote: 'liquidity is locked', type: 'other' as const }];
    const part = {
      text: 'Mint is renounced, liquidity is locked', claims: quotes,
      explain: { data: { ...explained, claims: [{ quote: quotes[0]!.quote, status: 'supported' as const }, { quote: quotes[1]!.quote, status: 'not checkable' as const }] } },
    };
    const whys = (state: Checked['state']) => [...render({ ...part, state }).matchAll(/<p class="tw-why fine">([^<]*)<\/p>/g)].map(([, why]) => why);
    expect(rows(render({ ...part, state: undefined })).map(text)).toEqual(['Mint is renounced , supported', 'liquidity is locked not checkable']);
    expect(whys(undefined)).toEqual(['\u00a0', '\u00a0']);
    expect(whys({ ...state!, token: { data: lp('ok') } })).toEqual([
      'No one can mint more.', 'We can’t confirm a lock. Who holds the liquidity is under Pool in the full check.',
    ]);
    // Отказ — тоже ответ: пояснение общее, но оно есть.
    expect(whys({ ...state!, token: { error } })).toEqual([common, 'We can’t confirm a lock.']);
  });

  test('место под пояснение не меньше самого длинного на любой ширине: строки под ним не сдвигаются', () => {
    const types = ['safety', 'holders', 'liquidity', 'price_target', 'other'] as const;
    const says = new Set(types.flatMap((type) => (['supported', 'contradicted', 'not checkable'] as const).flatMap((status) =>
      ['Mint is renounced', 'liquidity is locked', 'liquidity is $5M deep', 'safe'].flatMap((quote) =>
        [token('danger'), token('unknown'), lp('ok'), undefined, ...rightsAnswers()].map((data) => whyOf({ quote, type }, status, data))))));
    const css = readFileSync('components/ink/screens.css', 'utf8');
    // Предел ширины у `.fine` — 62ch: с ним длинная фраза рвалась бы и на широком экране.
    expect(css).toMatch(/^\.tw-why \{[^}]*max-width: none;/m);
    const kept = until(css, '.tw-why');
    expect(kept).toHaveLength(2);
    expect(readFileSync('components/ink/system.css', 'utf8')).toContain('.ti-page { padding-inline: max(var(--space-3), min(3.33vw, var(--space-5))); }');
    for (const screen of screens) {
      const place = parseFloat(kept.findLast(({ px }) => screen <= px)?.value ?? '1lh');
      expect(Math.max(...[...says].map((words) => lines(words, column(screen)))), `${screen} px`).toBeLessThanOrEqual(place);
    }
  });

  test('статус решила другая проверка — названную в цитате не виним', () => {
    expect(why('Mint is renounced', 'safety', 'contradicted', token('danger'))).toBe('contradicted One address can mint more.');
    expect(why('Mint is renounced', 'safety', 'not checkable', token('unknown'))).toBe('not checkable One address can mint more.');
    expect(why('Mint is renounced', 'safety', 'contradicted', unsellable())).toBe(`contradicted ${flagged}`);
    expect(why('Mint is renounced', 'safety', 'not checkable')).toBe('not checkable Not all of the mint, freeze, upgrade and sell checks could run.');
  });
});

describe('сумма под разбором', () => {
  const money = (part: Partial<NonNullable<Checked['state']>>) => text(render({ state: { ...state, ...part } }).split('What comes back')[1]!);

  test('сумма назад, безубыток, адрес монеты и ссылка на экран токена; источника и времени нет', () => {
    const markup = render();
    // S(B(500)) на кривой из моков.
    expect(money({})).toMatch(/Buying LOFI\. If price returns to where it was before you bought and you sell first: \$500 \$49\d back/);
    expect(money({})).toMatch(/ back −[\d.]+% of your \$500 To break even, the price has to rise [\d.]+%/);
    // Сумма есть в посте — она с условием стоит наверху, здесь остаются доля, безубыток и адрес монеты.
    expect(text(render({ text: `${post}. Aped $500` }).split('What comes back')[1]!)).toMatch(/^"> −[\d.]+% of your \$500 To break even, the price has to rise [\d.]+% 0xf22d…7503::LOFI::LOFI Check this trade/);
    expect(money({})).not.toMatch(SOURCE_LABEL);
    // Адрес монеты коротко, полностью — в подсказке.
    expect(money({})).toContain('0xf22d…7503::LOFI::LOFI');
    expect(markup).toContain(`<code title="${LOFI}">`);
    expect(markup).toContain(`href="/t/${encodeURIComponent(LOFI)}?amount=500"`);
  });

  test('цены нет — причина вместо суммы, продать нельзя — назад $0', () => {
    expect(money({ curve: { error } })).toMatch(/Not checked The server did not answer\. Try again\./);
    expect(money({ curve: { error: { code: 'NO_MARKET', message: 'No market for this coin' } } })).toMatch(/No market for this coin/);
    const blocked = { ...token(), sellable: { ...token().sellable, status: 'danger' as const, detail: 'A test sale failed' } };
    expect(money({ token: { data: blocked } })).toMatch(/A test sale failed \$500 \$0 back/);
    for (const part of [{ curve: { error } }, { curve: { error: { code: 'NO_MARKET' as const, message: '' } } }]) expect(money(part)).not.toContain('back');
  });

  test('место под ответ занято сразу: кнопки под ним не сдвигаются ни на одном экране, с длинным именем монеты и с коротким, с суммой в посте и без неё', () => {
    const css = readFileSync('components/ink/screens.css', 'utf8');
    // Кнопки — под текстом слева, а не сбоку от него.
    expect(css).toMatch(/^\.post-end \{ display: grid; grid-template-columns: minmax\(0, 1fr\);/m);
    // Ответ и копия, которая держит место, — в одной ячейке; числом высоту не задаём.
    expect(css).toContain(':is(.post-title, .post-sum) { display: grid; grid-template-columns: minmax(0, 1fr); }');
    expect(css).not.toMatch(/\.post-sum[^{}]*\{[^}]*height/);
    const pen = fontWidth('public/fonts/nanum-pen.ttf'), row = 19 * 1.35;
    // «rise 18%» не рвётся: печатное слово и число пером в 1.75 раза крупнее.
    const even = (word: string) => { const [said, ...rise] = word.split('\u00a0'); return print(said!) + (rise.length ? print(' ') + pen(rise.join(' ')) * 1.75 : 0); };
    /** Высота ответа на экране шириной `screen`; отступы: 8 px у безубытка, 12 px у адреса монеты, 22 px у раскрытия. */
    const tall = (block: string, screen: number) => {
      const box = column(screen);
      const [amount = ''] = /<div class="ti-amount">.*?<\/div>/.exec(block) ?? [];
      const label = text(/<p class="print-text">.*?<\/p>/.exec(amount)?.[0] ?? '');
      let height = amount && lines(label, box, 18) * 18 * 1.35 + 14 + Math.min(86, screen * 0.21) * 1.2 + 14 + 0.7 * (screen > 860 ? 120 : screen > 420 ? 90 : screen * 0.21);
      const rest = block.replace(amount, '').replace(/<details><summary>(.*?)<\/summary>.*?<\/details>/, (_, words: string) => { height = Number(height) + 22 + row * lines(words, box, 19); return ''; });
      height = Number(height) + (rest.includes('<button') ? row : 0);
      for (const [p, name = ''] of rest.matchAll(/<p(?: class="([^"]*)")?[^>]*>.*?<\/p>/g)) {
        const [, rise] = /<span class="ti-nowrap">(.*?)<\/p>/.exec(p) ?? [];
        if (rise) height += row + 8 + row * lines(`To break even, the price has to ${text(rise).replaceAll(' ', '\u00a0')}`, box, 19, even);
        else if (name.includes('ti-pen')) height += 36 * 0.8;
        else if (name === 'fine') height += 12 + row * lines(text(p), Math.min(box, 62 * print('0') * 19), 19);
        else height += row * lines(text(p), box, 19);
      }
      return height;
    };
    /** Вернётся в `less` раз меньше: у безубытка бывает и «18%», и «about 1,000×». */
    const poorer = (less: number) => ({ ...state!, clusters: { error }, curve: { data: { ...curve, sell: curve.sell.map((p) => ({ ...p, usd: p.usd / less })) } } });
    const blocked = { ...token(), sellable: { ...token().sellable, status: 'danger' as const, detail: `The network rejects a buy and an immediate sale: ${'MoveAbort '.repeat(99)}` } };
    const answers: Partial<Checked>[] = [
      { state: undefined }, { explain: undefined }, ...[1, 3, 1_000].map((less) => ({ state: poorer(less) })),
      { state: { ...state!, token: { data: blocked } } }, { state: { ...state!, curve: { error } } }, { state: { ...state!, curve: { error: { code: 'NO_MARKET', message: 'No market for this coin' } } } },
    ];
    const [short, long] = [LOFI, `0x${'8'.repeat(64)}::fartcoin::FARTCOIN`];
    const kept = (coinType: string, words: string) => spare.exec(drawn({ text: words, coin: { ...coin, coinType } }))![1]!;
    for (const words of [post, `${post}. Aped $500`]) {
      for (const coinType of [short, long]) {
        const place = kept(coinType, words);
        // Копия не зависит от того, что уже пришло: место одно с первой секунды.
        const seen = answers.map((part) => {
          const markup = drawn({ text: words, coin: { ...coin, coinType }, ...part });
          expect(spare.exec(markup)![1]).toBe(place);
          return /<div class="post-sum print-row" role="status"><div>(.*?)<\/div><div class="held"/.exec(markup)![1]!;
        });
        expect(seen[2]).toMatch(/To break even.*Linked wallets were not checked\..*<code /);
        for (const screen of screens) {
          for (const answer of seen) expect(tall(answer, screen), `${screen} px, ${coinType}: ${text(answer)}`).toBeLessThanOrEqual(tall(place, screen));
        }
      }
      // Адрес коротко: и с длинным именем монеты на широком экране он в одну строку.
      expect(tall(kept(long, words), 1_200)).toBeCloseTo(tall(kept(short, words), 1_200));
    }
  });

  test('кластеры не проверены — сказано, и галочки у суммы нет', () => {
    const markup = render({ state: { ...state!, clusters: { error } } }).split('What comes back')[1]!;
    expect(text(markup)).toContain('Linked wallets were not checked.');
    expect(markup).not.toContain('ti-tick');
  });
});

describe('график под суммой', () => {
  const { liquidity } = token();
  const candles = Array.from({ length: 168 }, (_, i) => ({
    at: new Date(Date.UTC(2026, 11, 15, i)).toISOString(), open: 1, high: 1.1, low: 0.9, close: i % 2 ? 1 : 1.05, volumeUsd: 100,
  }));
  const linked: ClusterReport = {
    ...clusters, clusters: [{ id: '1', kind: 'linked', wallets: ['0x1', '0x2', '0x3'], links: [], tokens: String(4e15), supplyPct: 0.4, netChange24h: '0', valueUsd: null }],
  };
  const under = (part: Partial<NonNullable<Checked['state']>> = {}, prices = candles) =>
    render({ state: { ...state!, token: { data: { ...token(), liquidity: { ...liquidity, candles: prices } } }, ...part } }).split('What comes back')[1]!;

  test('свечи и линия в том же исходе, с той же суммой; вкладок, меток и столбца пула нет', () => {
    const alone = under();
    const [, back] = /(\$\d+) back/.exec(text(alone))!;
    expect(alone).toMatch(/ti-candle[^>]* d="M/);
    expect(alone).toMatch(/ti-stroke-pen" d="M/);
    expect(text(alone)).toContain(`you sell, ${back}`);
    expect(alone).not.toMatch(/Money in the pool|role="tab|ti-chart-tools|Slide the black tags/);
    // Есть связанная группа — исход её, на графике она продаёт раньше.
    const group = under({ clusters: { data: linked } });
    expect(text(group)).toContain('and 3 linked wallets sell first:');
    expect(text(group)).toContain('3 linked wallets sell');
    expect(text(group)).toContain(`you sell, ${/(\$\d+) back/.exec(text(group))![1]}`);
    expect(text(alone)).not.toContain('3 linked wallets sell');
  });

  test('группы держат 0% выпуска — на графике их продаж нет, сумма та же, что без них', () => {
    const [group] = linked.clusters;
    const dust = text(under({ clusters: { data: { ...linked, clusters: ['1', '2', '3'].map((id) => ({ ...group!, id, tokens: '228853261', supplyPct: 0 })) } } }));
    const back = (words: string) => /(\$\d+) back/.exec(words)![1]!;
    expect(dust).not.toMatch(/group \d|linked wallets/);
    expect(dust).toContain(`you sell, ${back(dust)}`);
    expect(back(dust)).toBe(back(text(under())));
  });

  test('сумма назад на экране — не больше трёх раз: в ответе, у фразы поста и на графике; под разбором её нет', () => {
    const data = { ...token(), liquidity: { ...liquidity, candles } };
    for (const { explain, clusters } of [{ explain: explained, clusters: linked }, { explain: { ...explained, claims: explained.claims.map(({ quote }) => ({ quote, status: 'supported' as const })) }, clusters: state!.clusters.data! }]) {
      const checked: Checked = { text: `${post}. Aped $500`, coin, claims, explain: { data: explain }, state: { ...state!, token: { data }, clusters: { data: clusters } } };
      // Что видно глазами: без копий, держащих место, и без таблицы графика для скринридера.
      const seen = (html(<PostTitle checked={checked} />) + html(<PostView checked={checked} onRetry={() => {}} />))
        .replace(/<(div|p) class="held".*?<\/\1>/g, '').replace(/<div class="ti-sr">.*?<\/table>/g, '');
      const back = /and (\$\d+) comes back/.exec(text(seen))![1]!;
      expect(text(seen).split(back)).toHaveLength(4);
      expect(text(/<div class="post-sum.*?<div class="btns">/.exec(seen)![0]).replace(' of your $500 ', ' ')).not.toContain('$');
    }
  });

  test('нет свечей или кривой — графика нет, и место под него не занято', () => {
    for (const markup of [under({ token: { data: token() } }), under({}, []), under({ curve: { error } }), render({ state: undefined })]) expect(markup).not.toContain('c-day');
  });
});

describe('экран', () => {
  type Props = { children: ReactElement<Props>[]; value: string; checked: Checked; onChange(e: unknown): void; onClick(): void; onKeyDown(e: unknown): void; onRetry(): void; onPick(coinType: string): void };
  const screen = () => {
    hooks.next = 0;
    const [heading, form, view, example] = (PostScreen() as ReactElement<Props>).props.children;
    const [field, , hint] = form!.props.children;
    return { heading: text(/<h1.*?<\/h1>/.exec(html(heading!))![0]), field: field!.props, view: view?.props, example: example ? example.props.children as unknown as ReactElement<Props> : undefined, hint: hint ? (hint.props.children as unknown as ReactElement<Props>) : undefined };
  };
  const enter = (value: string) => {
    screen().field.onChange({ target: { value } });
    screen().field.onKeyDown({ key: 'Enter', nativeEvent: {}, preventDefault() {} });
  };
  const settle = () => new Promise((done) => setImmediate(done));

  let calls: { url: string; body?: { text?: string; claims?: unknown }; signal: AbortSignal }[];
  let resolve: (text: string) => ResolveResult | Promise<ResolveResult>;
  let explain: () => Response;
  beforeEach(() => {
    Object.assign(hooks, { on: true, cells: [], leave: undefined });
    hooks.push.mockClear();
    calls = [];
    resolve = () => ({ kind: 'post', ...coin, claims, truncated: false });
    explain = () => Response.json(explained);
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const body = init.body === undefined ? undefined : JSON.parse(init.body as string) as { text: string };
      calls.push({ url, body, signal: init.signal! });
      if (url === '/api/resolve') return Response.json(await resolve(body!.text));
      if (url === '/api/explain') return explain();
      return Response.json(url.startsWith('/api/token') ? token() : url.startsWith('/api/curve') ? curve : clusters);
    });
  });
  afterEach(() => { hooks.on = false; vi.unstubAllGlobals(); });

  test('«Try an example» — только на пустой странице: ставит готовый пост в поле и ничего не отправляет', async () => {
    expect(text(html(screen().example!))).toBe('Try an example');
    screen().example!.props.onClick();
    await settle();
    expect(screen().field.value).toBe(POST_EXAMPLE);
    expect(calls).toEqual([]);
    expect(screen().view).toBeFalsy();
    // В поле уже есть текст — затирать его нечем.
    expect(screen().example).toBeUndefined();
    screen().field.onKeyDown({ key: 'Enter', nativeEvent: {}, preventDefault() {} });
    await vi.waitFor(() => expect(screen().view!.checked).toMatchObject({ text: POST_EXAMPLE, coin }));
    expect(calls[0]!.body!.text).toBe(POST_EXAMPLE);
    // Разбор на экране, поле очистили — страница не пустая.
    screen().field.onChange({ target: { value: '' } });
    expect(screen().example).toBeUndefined();
  });

  test('пост: статусы и сумма на месте, объяснение просим после кластеров', async () => {
    enter(post);
    expect(screen().heading).toBe(question);
    expect(screen().view!.checked).toEqual({ text: post });
    await vi.waitFor(() => expect(screen().view!.checked).toMatchObject({ coin, explain: { data: explained }, state: { amountUsd: 500 } }));
    expect(screen().heading).toBe('1 of 3 claims doesn’t match the chain.');
    const order = calls.map(({ url }) => url.split('?')[0]);
    expect(order.indexOf('/api/explain')).toBeGreaterThan(order.indexOf('/api/clusters'));
    expect(calls.find(({ url }) => url === '/api/explain')!.body!.claims).toEqual(claims);
    expect(hooks.push).not.toHaveBeenCalled();
  });

  test('AI не ответил: монета есть, обещаний нет — статусы не спрашиваем', async () => {
    resolve = () => ({ kind: 'token', ...coin });
    enter(post);
    await vi.waitFor(() => expect(screen().view!.checked.state).toBeTruthy());
    expect(screen().view!.checked.claims).toBeUndefined();
    expect(calls.map(({ url }) => url)).not.toContain('/api/explain');
  });

  test('отказ объяснения: «Try again» повторяет проверку, а не разбор текста', async () => {
    explain = () => Response.json({ error }, { status: 502 });
    enter(post);
    await vi.waitFor(() => expect(screen().view!.checked.explain).toEqual({ error }));
    explain = () => Response.json(explained);
    screen().view!.onRetry();
    expect(screen().view!.checked.explain).toBeUndefined();
    await vi.waitFor(() => expect(screen().view!.checked.explain).toEqual({ data: explained }));
    expect(calls.filter(({ url }) => url === '/api/resolve')).toHaveLength(1);
  });

  test('монет несколько: выбор под полем, разбор остаётся на этой странице', async () => {
    resolve = () => ({ kind: 'choose', options: [], amountUsd: 500, stamp: curve.stamp, claims, truncated: false });
    enter(post);
    await vi.waitFor(() => expect(screen().hint?.type).toBe(ResolveAnswer));
    expect(screen().view).toBeUndefined();
    screen().hint!.props.onPick(LOFI);
    await vi.waitFor(() => expect(screen().view!.checked).toMatchObject({ text: post, coin, explain: { data: explained } }));
    expect(screen().hint).toBeUndefined();
    expect(hooks.push).not.toHaveBeenCalled();
  });

  test('поле растёт по тексту от трёх строк до десяти, ответ стоит под ним в потоке, а не поверх страницы', () => {
    const css = readFileSync('components/ink/screens.css', 'utf8');
    const field = /^\.post-ask\.find \.ti-input \{([^}]*)\}/m.exec(css)![1]!;
    for (const rule of ['height: auto', 'field-sizing: content', 'min-height: calc(3lh + 20px)', 'max-height: calc(10lh + 20px)', 'overflow-y: auto']) expect(field).toContain(rule);
    // 20px — поля и рамка самого поля.
    expect(/^\.big \.ti-input \{[^}]*padding-block: (\d+)px/m.exec(css)![1]).toBe('9');
    const answer = /^\.post-ask > \.hint \{([^}]*)\}/m.exec(css)![1]!;
    for (const rule of ['position: static', 'grid-column: 1 / -1', 'max-height: none', 'overflow: visible']) expect(answer).toContain(rule);
    expect(css).toMatch(/^\.hint \{ position: absolute;/m);      // в шапке и на старте это по-прежнему список поверх страницы
  });

  test('ссылка на X — подсказка под полем, кошелёк — его экран', async () => {
    resolve = () => ({ kind: 'paste_text' });
    enter('https://x.com/a/status/1');
    await vi.waitFor(() => expect(screen().hint).toBeTruthy());
    expect(text(html(screen().hint!))).toContain('Paste the text of the post instead.');
    resolve = () => ({ kind: 'wallet', address: '0xa1' });
    enter('0xa1');
    await vi.waitFor(() => expect(hooks.push).toHaveBeenCalledExactlyOnceWith('/w/0xa1'));
  });

  test('текст сменили или ушли — поздний ответ не применяем', async () => {
    let reply!: (result: ResolveResult) => void;
    resolve = () => new Promise((done) => { reply = done; });
    enter('0xa1');
    await settle();
    screen().field.onChange({ target: { value: '0xa1b' } });
    expect(calls[0]!.signal.aborted).toBe(true);
    reply({ kind: 'wallet', address: '0xa1' });
    await settle();
    expect(hooks.push).not.toHaveBeenCalled();
    expect(screen().view).toBeFalsy();
    expect(screen().field.value).toBe('0xa1b');

    enter('0xa1b');
    hooks.leave!();
    expect(calls.at(-1)!.signal.aborted).toBe(true);
  });
});
