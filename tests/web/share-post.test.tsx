import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { onPost, readPost, savePost } from '../../components/post-memo';
import { remember, rememberChoice } from '../../components/smart-input';
import { model, type ScreenState } from '../../components/token-screen/model';
import { TokenView } from '../../components/token-screen/view';
import { CLAIMS, curve, LOFI, token } from '../../e2e/mocks';
import type { ExplainResponse } from '../../src/contracts';
import { text } from './text';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => '/' }));
afterEach(() => vi.unstubAllGlobals());

const claims = [...CLAIMS];
function storage() {
  const items = new Map<string, string>();
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  });
}

describe('AC-6: пост ведёт на экран с обещаниями', () => {
  test('пост и выбор из поста записывают обещания, тикер стирает', () => {
    storage();
    remember({ kind: 'post', coinType: LOFI, amountUsd: 500, claims, truncated: true });
    expect(readPost(LOFI)).toEqual({ claims, truncated: true });
    remember({ kind: 'token', coinType: LOFI, amountUsd: 500 });
    expect(readPost(LOFI)).toBeUndefined();

    const choose = { kind: 'choose' as const, options: [], amountUsd: 500, stamp: { source: 'GeckoTerminal', at: '' } };
    rememberChoice({ ...choose, claims, truncated: false }, LOFI);
    expect(readPost(LOFI)).toEqual({ claims, truncated: false });
    rememberChoice(choose, LOFI);
    expect(readPost(LOFI)).toBeUndefined();
  });

  test('текст поста идёт вместе с обещаниями, и при выборе монеты из списка тоже', () => {
    storage();
    remember({ kind: 'post', coinType: LOFI, amountUsd: 500, claims, truncated: false }, 'ape $LOFI');
    expect(readPost(LOFI)?.text).toBe('ape $LOFI');
    rememberChoice({ kind: 'choose', options: [], amountUsd: 500, stamp: { source: 'GeckoTerminal', at: '' }, claims, truncated: false }, LOFI, 'ape it');
    expect(readPost(LOFI)?.text).toBe('ape it');
  });

  test('тот же экран узнаёт о новой записи: пост после тикера и тикер после поста', () => {
    storage();
    const seen: unknown[] = [];
    const off = onPost((coinType, amountUsd) => seen.push([coinType, amountUsd, readPost(coinType)]));
    remember({ kind: 'post', coinType: LOFI, amountUsd: 500, claims, truncated: false });
    remember({ kind: 'token', coinType: LOFI, amountUsd: 500 });
    off();
    remember({ kind: 'token', coinType: LOFI, amountUsd: 500 });
    expect(seen).toEqual([[LOFI, 500, { claims, truncated: false }], [LOFI, 500, undefined]]);
  });

  test('закрытое хранилище и мусор в нём — без обещаний, не исключение', () => {
    expect(() => savePost(LOFI, { claims })).not.toThrow();
    expect(readPost(LOFI)).toBeUndefined();
    storage();
    sessionStorage.setItem(`post:${LOFI}`, '{');
    expect(readPost(LOFI)).toBeUndefined();
  });
});

const data: ExplainResponse = { text: 'Selling moves this pool a lot.', by: 'ai', level: 'cracking', pricesAt: '2026-12-22T11:58:00Z', claims: [{ quote: claims[1]!.quote, status: 'supported' }] };
const base: ScreenState = { token: { data: token() }, curve: { data: curve }, clusters: {}, amountUsd: 500 };
const render = (part: Partial<ScreenState>) => html(
  <TokenView coinType={LOFI} state={{ ...base, ...part }}
    onAmount={() => {}} onSettled={() => {}} onOutcome={() => {}} onHolding={() => {}} onCheck={() => {}} onFix={() => {}} onClose={() => {}} onShare={() => {}} onExplain={() => {}} onRetry={() => {}} />);

describe('объяснение и обещания на экране токена', () => {
  test('из поста: статусы, источник и время, пометка об обрезке', () => {
    const seen = text(render({ explain: { amountUsd: 500, post: { claims, truncated: true }, data } }));
    expect(seen).toContain('Prices in this text · 2026-12-22 11:58 UTC');
    expect(seen).not.toContain('Checks on this screen');
    expect(seen).toContain('no one can mint more supported');
    expect(seen).toContain('longer than 4,000 characters');
  });

  test('вердикт текста разошёлся с вердиктом экрана — строка об этом, совпал — строки нет', () => {
    const level = model(base).verdict!.level;
    const other = level === 'broken' ? 'cracking' as const : 'broken' as const;
    const note = (said: ExplainResponse['level']) => render({ explain: { amountUsd: 500, data: { ...data, level: said } } });
    expect(note(other)).toContain('they were calculated separately');
    expect(note(level)).not.toContain('they were calculated separately');
  });

  test('пост без обещаний: цитата есть, блока обещаний нет', () => {
    const markup = render({ explain: { amountUsd: 500, post: { claims: [], text: 'just ape' } } });
    expect(text(markup)).toContain('just ape');
    expect(markup).not.toContain('Claims in the post');
  });

  test('без поста обещаний нет; текст про другую сумму не показываем, предлагаем запросить', () => {
    const seen = text(render({ amountUsd: 900, explain: { amountUsd: 500, data } }));
    expect(seen).toContain('Explain this amount');
    expect(seen).not.toContain(data.text);
    expect(seen).not.toContain('Claims in the post');
  });
});

test('«Share»: в пути кнопка выключена, отказ — причиной', () => {
  const button = (markup: string) => markup.match(/<button[^>]*>Share</)![0];
  expect(button(render({}))).not.toContain('disabled');
  expect(button(render({ share: {} }))).toContain('disabled');
  const failed = render({ share: { error: { code: 'NO_MARKET', message: 'No exit price for this amount' } } });
  expect(button(failed)).not.toContain('disabled');
  expect(text(failed)).toContain('No exit price for this amount');
});
