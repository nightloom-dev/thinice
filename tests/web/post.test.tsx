import { readFileSync } from 'node:fs';
import type { ReactElement } from 'react';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { PostScreen } from '../../components/post';
import { type Checked, PostView, splitPost } from '../../components/post/view';
import { ResolveAnswer } from '../../components/smart-input';
import { CLAIMS, curve, LOFI, token } from '../../e2e/mocks';
import type { ApiError, ClusterReport, ExplainResponse, ResolveResult } from '../../src/contracts';
import { gluedText, text } from './text';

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

const render = (part: Partial<Checked> = {}) =>
  html(<PostView checked={{ text: post, coin, claims, explain: { data: explained }, state, ...part }} onRetry={() => {}} />);
/** Слова, по которым прошёл штрих, подряд: сумма под разбором сюда не входит. */
const struck = (markup: string) => [...markup.split('What comes back')[0]!.matchAll(/ti-struck">([^<]*)</g)].map(([, word]) => word).join('');
const rows = (markup: string) => [...markup.matchAll(/<li class="tw">.*?<\/li>/g)].map(([row]) => row);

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
    expect(splitPost('unmintable token', ['unmint'])).toMatchObject({ lines: [{ after: 'able' }], rest: 'token' });
  });
});

describe('разбор поста', () => {
  test('три статуса словами, зачёркнуто только неверное, у подтверждённого — подчёркивание и галочка', () => {
    const markup = render();
    const [forecast, safety, liquidity] = rows(markup);
    expect(text(forecast!)).toContain('not checkable A price forecast.');
    expect(struck(forecast!)).toBe('');
    expect(forecast).not.toContain('ti-pen');
    expect(text(safety!)).toContain('supported The mint, freeze, upgrade and sell checks found no problem.');
    expect(safety).toContain('ti-tick');
    expect(struck(liquidity!)).toBe(CLAIMS[2].quote);
    expect(liquidity!.match(/ti-struck/g)).toHaveLength(CLAIMS[2].quote.split(' ').length); // по штриху на слово
    expect(text(liquidity!)).toContain('contradicted');
    expect(liquidity).not.toContain('ti-tick');
    expect(text(markup)).toContain('1 of 3 claims doesn’t match the chain');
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

  test('ответ печатью стоит на месте не ниже ожидания: строки под ним не сдвигаются', () => {
    // Ответ — второй в строке и пока ждём, и пером, и печатью: правило `.tw > :nth-child(2)` достаёт до каждого.
    const second = (markup: string) => rows(markup).map((row) => /^<li class="tw"><p[^>]*>.*?<\/p><p class="([^"]*)/.exec(row)![1]);
    expect(second(render({ explain: undefined }))).toEqual(Array(3).fill('ti-pen pen-note tw-pen'));
    expect(second(render())).toEqual(['print-lead', 'ti-pen pen-note tw-pen', 'ti-pen pen-note tw-pen']);
    expect(second(render({ explain: { error } }))).toEqual(Array(3).fill('print-lead'));
    // Высота слова пером — кегль на межстрочный; кегль один на оба правила, и телефон меняет его, а не `.tw-pen`.
    const css = readFileSync('components/ink/screens.css', 'utf8');
    const [, leading] = /^\.tw-pen \{ font-size: var\(--tw-pen\); line-height: ([\d.]+);/m.exec(css)!;
    expect(css).toContain(`.tw > :nth-child(2) { min-height: calc(${leading} * var(--tw-pen));`);
    expect(css.match(/\.tw-pen \{[^}]*font-size/g)).toHaveLength(1);
  });

  test('пост без обещаний и слишком длинный пост названы', () => {
    expect(text(render({ claims: [] }))).toContain('We found no claims in this post.');
    expect(text(render({ text: 'a '.repeat(3_000), claims: [] }))).toContain('longer than 4,000 characters');
    expect(text(render())).not.toContain('longer than');
  });
});

describe('сумма под разбором', () => {
  const money = (part: Partial<NonNullable<Checked['state']>>) => text(render({ state: { ...state, ...part } }).split('What comes back')[1]!);

  test('сумма назад, безубыток, время и ссылка на экран токена', () => {
    const markup = render();
    // S(B(500)) на кривой из моков.
    expect(money({})).toMatch(/Buying LOFI\. If price returns to where it was before you bought and you sell first: \$500 \$49\d back/);
    expect(money({})).toMatch(/To break even, the price has to rise [\d.]+%/);
    expect(money({})).toContain('2026-12-22 12:00 UTC');
    expect(money({})).toContain(LOFI);
    expect(markup).toContain(`href="/t/${encodeURIComponent(LOFI)}?amount=500"`);
  });

  test('цены нет — причина вместо суммы, продать нельзя — назад $0', () => {
    expect(money({ curve: { error } })).toMatch(/Not checked The server did not answer\. Try again\./);
    expect(money({ curve: { error: { code: 'NO_MARKET', message: 'No market for this coin' } } })).toMatch(/No market for this coin/);
    const blocked = { ...token(), sellable: { ...token().sellable, status: 'danger' as const, detail: 'A test sale failed' } };
    expect(money({ token: { data: blocked } })).toMatch(/A test sale failed \$500 \$0 back/);
    for (const part of [{ curve: { error } }, { curve: { error: { code: 'NO_MARKET' as const, message: '' } } }]) expect(money(part)).not.toContain('back');
  });

  test('кластеры не проверены — сказано, и галочки у суммы нет', () => {
    const markup = render({ state: { ...state!, clusters: { error } } }).split('What comes back')[1]!;
    expect(text(markup)).toContain('Linked wallets were not checked.');
    expect(markup).not.toContain('ti-tick');
  });
});

describe('экран', () => {
  type Props = { children: ReactElement<Props>[]; value: string; checked: Checked; onChange(e: unknown): void; onKeyDown(e: unknown): void; onRetry(): void; onPick(coinType: string): void };
  const screen = () => {
    hooks.next = 0;
    const [form, view] = (PostScreen() as ReactElement<Props>).props.children;
    const [field, , hint] = form!.props.children;
    return { field: field!.props, view: view?.props, hint: hint ? (hint.props.children as unknown as ReactElement<Props>) : undefined };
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

  test('пост: статусы и сумма на месте, объяснение просим после кластеров', async () => {
    enter(post);
    expect(screen().view!.checked).toEqual({ text: post });
    await vi.waitFor(() => expect(screen().view!.checked).toMatchObject({ coin, explain: { data: explained }, state: { amountUsd: 500 } }));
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
