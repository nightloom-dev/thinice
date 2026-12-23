// Карточка /v/[id] и её картинка (SPEC §11.3, ADR-0023, ADR-0031).
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import Image from '../../app/v/[id]/opengraph-image';
import Loading from '../../app/v/[id]/loading';
import { Snapshot, summary } from '../../components/snapshot';
import { GET } from '../../app/w/[address]/card/route';
import { CardImage, tokenDrawing, walletDrawing } from '../../components/snapshot/image';
import { memoryStore, type Store } from '../../lib/cache';
import type { CardSnapshot, WalletReport } from '../../src/contracts';
import { text } from './text';

// PNG рисуется по-настоящему: на занятой машине 5 с не хватает.
vi.setConfig({ testTimeout: 30_000 });

// Вне запроса next/headers не отвечает; адрес сайта картинка берёт из него.
vi.mock('next/headers', () => ({ headers: async () => new Headers({ host: 'thinice.example' }) }));
// Строка поиска в верхней панели зовёт роутер.
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => '/v/x' }));

const CARD: CardSnapshot = {
  id: '3f0e8a52-6f0f-4c39-9d0e-0c9a3f1f7a11',
  coinType: '0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503::LOFI::LOFI',
  symbol: 'LOFI', amountUsd: 1000,
  verdict: {
    level: 'cracking', preliminary: false,
    reason: { checkId: 'queue', text: 'If linked wallets sell first, you lose $188 of your $1,000', lossUsd: 188 },
  },
  iceHoldsUsd: 928, returnedUsd: 967.74, queueUsd: 812, checkpoint: 123456789,
  createdAt: '2026-12-22T14:32:05Z', pricesAt: '2026-12-22T09:10:00Z',
};
const NO_FIGURES: CardSnapshot = { ...CARD, iceHoldsUsd: null, queueUsd: null };
const url = `https://thinice.example/v/${CARD.id}`;
const page = (card: CardSnapshot | null = CARD, error?: string) => html(<Snapshot card={card} error={error} url={url} />);
/** Текст картинки: та же разметка, что уходит в next/og. */
const drawn = (card: CardSnapshot) => text(html(<CardImage drawing={tokenDrawing(card)} colors={{}} site="thinice.example" />));
const hrefOf = (markup: string, label: string) =>
  markup.match(new RegExp(`<a [^>]*href="([^"]+)"[^>]*>${label}</a>`))?.[1]?.replaceAll('&amp;', '&') ?? '';

describe('страница', () => {
  test('токен, сумма, вердикт, три цифры с источником и временем цен', () => {
    const markup = page();
    const seen = text(markup);
    expect(seen).toContain(CARD.coinType);
    expect(seen).toMatch(/^Buying LOFI for \$1,000 \$812 back/);
    expect(seen).toContain('$812 back −19% if price returns to where it was before you bought and linked wallets sell first.');
    expect(seen).toContain('Thin ice. Exit queue: If linked wallets sell first, you lose $188 of your $1,000');
    const stamp = 'Cetus Aggregator · 2026-12-22 09:10 UTC';
    expect(seen).toContain(`Ice holds up to $928 If you sell first ${stamp}`);
    expect(seen).toContain(`You keep if price returns $968 If price returns to where it was before you bought ${stamp}`);
    expect(seen).toContain(`You keep if linked wallets exit first $812 ${stamp}`);
    expect(seen).not.toContain('Preliminary');
  });

  test('«Ice holds up to» на странице и картинке округляется вниз', () => {
    const card = { ...CARD, iceHoldsUsd: 149.6 };
    expect(text(page(card))).toContain('Ice holds up to $149 ');
    expect(drawn(card)).toContain('Ice holds up to $149 ');
    expect(drawn(card)).not.toContain('$150');
  });

  test.each([
    ['solid', CARD.iceHoldsUsd, false],
    ['cracking', CARD.iceHoldsUsd, true],
    ['broken', CARD.iceHoldsUsd, true],
    ['broken', null, false],
  ] as const)('«If you sell first» у порога: %s, порог %s', (level, iceHoldsUsd, shown) => {
    const card = { ...CARD, iceHoldsUsd, verdict: { ...CARD.verdict, level } };
    for (const seen of [text(page(card)), drawn(card)]) {
      expect(seen.includes('If you sell first')).toBe(shown);
    }
  });

  test('дата, чекпоинт и время цен', () => {
    expect(text(page())).toMatch(/Snapshot from 2026-12-22 14:32 UTC · Sui checkpoint 123456789 · prices from 2026-12-22 09:10 UTC/);
  });

  test('Post on X, Save image, Check again', () => {
    const markup = page();
    const post = new URL(hrefOf(markup, 'Post on X'));
    expect(post.origin + post.pathname).toBe('https://x.com/intent/post');
    expect(post.searchParams.get('url')).toBe(url);
    expect(post.searchParams.get('text')).toBe('LOFI, $1,000 in: Thin ice. $812 comes back if linked wallets sell first.');
    expect(hrefOf(markup, 'Save image')).toBe(`/v/${CARD.id}/opengraph-image`);
    expect(markup).toContain(`download="thinice-${CARD.id}.png"`);
    expect(hrefOf(markup, 'Check again')).toBe(`/t/${encodeURIComponent(CARD.coinType)}?amount=1000`);
  });

  test('null вместо цифры: лёд не держит, очередь unknown с причиной', () => {
    const seen = text(page(NO_FIGURES));
    expect(seen).toContain('Ice doesn’t hold');
    expect(seen).toContain('exit first Not checked Linked wallets were not found or could not be checked, or the price curve does not cover them.');
    expect(seen).not.toContain('$0');
  });

  test('кластеры не успели: вердикт предварительный, причина очереди другая', () => {
    const seen = text(page({ ...NO_FIGURES, verdict: { ...CARD.verdict, preliminary: true } }));
    expect(seen).toContain('Preliminary verdict: linked wallets were not checked.');
    expect(seen).toContain('Not checked Linked wallets were not checked.');
  });

  test('не найдена, отказ хранилища и загрузка — разные состояния без цифр', () => {
    expect(text(page(null))).toBe('This card not found Cards are kept for 90 days. The link may also be incomplete. Check a token');
    expect(text(page(null, 'Redis is down'))).toBe('This card no answer Redis is down');
    const waiting = text(html(<Loading />));
    expect(waiting).toContain('Loading card…');
    expect(waiting).not.toContain('$');
  });

  test('символ с разметкой — текст, в ссылке поста закодирован; пустой заменён словом', () => {
    const evil = '"><script>alert(1)</script>&url=https://evil.example';
    const markup = page({ ...CARD, symbol: evil });
    expect(markup).not.toContain('<script');
    expect(new URL(hrefOf(markup, 'Post on X')).searchParams.getAll('url')).toEqual([url]);
    expect(summary({ ...CARD, symbol: '' })).toMatch(/^Token, /);
    expect(summary({ ...CARD, symbol: 'W'.repeat(9_000) })).toMatch(/^W{40}…, /);
  });
});

describe('картинка', () => {
  const shared = globalThis as { thiniceStore?: Store };
  beforeEach(() => { shared.thiniceStore = memoryStore(); });
  afterEach(() => { delete shared.thiniceStore; });

  const image = async (card: CardSnapshot) => {
    await shared.thiniceStore!.set(`card:${card.id}`, JSON.stringify(card), 60);
    return Image({ params: Promise.resolve({ id: card.id }) });
  };

  test.each([
    ['обычная', CARD],
    ['без цифр', { ...NO_FIGURES, verdict: { ...CARD.verdict, preliminary: true } }],
    ['длинные имена', { ...CARD, symbol: 'W'.repeat(300), coinType: `0x1::${'m'.repeat(200)}::T` }],
  ] as const)('собирается в PNG 1200×675: %s', async (_name, card) => {
    const response = await image(card);
    expect(response.headers.get('content-type')).toBe('image/png');
    const png = Buffer.from(await response.arrayBuffer());
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 675]);
  });

  test('эмодзи в символе: картинка собирается без сети, символ — без эмодзи', async () => {
    // next/og грузит свой wasm через fetch('data:…') при первой отрисовке — это не сеть.
    const real = globalThis.fetch;
    const network: string[] = [];
    const fetched = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const target = input instanceof Request ? input.url : String(input);
      if (!/^https?:/i.test(target)) return real(input, init);
      network.push(target);
      return Promise.reject(new Error('offline'));
    });
    try {
      const response = await image({ ...CARD, symbol: '🐶 LOFI1️⃣ 👨‍👩‍👧🇺🇸❤️👍🏽' });
      expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(0);
      expect(network).toEqual([]);
    } finally {
      fetched.mockRestore();
    }
    expect(drawn({ ...CARD, symbol: '🐶 LOFI1️⃣ 👍🏽' })).toMatch(/^Buying LOFI1 for /);
    expect(drawn({ ...CARD, symbol: '🐶' })).toMatch(/^Buying Token for /);
  });

  test('на картинке всё из §11.3', () => {
    const seen = drawn(CARD);
    // Обе суммы, условие, вердикт с причиной, три цифры, тип монеты и времена.
    for (const part of ['Buying LOFI for $1,000 $812 back', 'Thin ice. −19% if price returns to where it was before you bought and linked wallets sell first.',
      'Exit queue: If linked wallets sell first, you lose $188 of your $1,000.', 'Ice holds up to $928', 'You keep if price returns $968',
      'You keep if linked wallets exit first $812', CARD.coinType, 'Checked 2026-12-22 14:32 UTC', 'Sui checkpoint 123456789', 'prices from 2026-12-22 09:10 UTC']) {
      expect(seen).toContain(part);
    }
    const none = drawn(NO_FIGURES);
    expect(none).toContain('Ice doesn’t hold');
    expect(none).toContain('Not checked Linked wallets were not found or could not be checked, or the price curve does not cover them.');
  });

  test('пером — очередь за связанными кошельками, без неё — «продаёшь первым»; внизу адрес сайта', () => {
    expect(drawn({ ...CARD, queueUsd: null })).toContain('for $1,000 $968 back');
    expect(drawn(CARD)).toMatch(/thinice\.example · Not financial advice thin ICE$/);
  });

  test('продать нельзя — «No way out» на картинке, странице и в посте', () => {
    const card: CardSnapshot = { ...CARD, verdict: { level: 'broken', preliminary: false, reason: { checkId: 'sellable', text: 'Selling this token failed', lossUsd: 1000 } } };
    expect(drawn(card)).toContain('$1,000 $0 back No way out. −100% because sales are blocked.');
    expect(text(page(card))).toMatch(/^Buying LOFI for \$1,000 \$0 back −100% because sales are blocked\./);
    expect(text(page(card))).toContain('No way out. Selling: Selling this token failed');
    expect(summary(card)).toBe('LOFI, $1,000 in: No way out. $0 comes back.');
    // Сумм выхода и предела входа нет ни на странице, ни на картинке: вместо них пометка.
    for (const seen of [text(page(card)), drawn(card)]) {
      for (const sum of ['$968', '$812', '$928']) expect(seen).not.toContain(sum);
      expect(seen.match(/Can’t be sold/g)).toHaveLength(3);
    }
  });

  test('без группы кошельков — «если цена вернётся» на странице, картинке и в посте', () => {
    const card = { ...CARD, queueUsd: null };
    expect(text(page(card))).toContain('$1,000 $968 back −3% if price returns to where it was before you bought and you sell first');
    expect(drawn(card)).toContain('$968 back Thin ice. −3% if price returns to where it was before you bought and you sell first.');
    expect(summary(card)).toBe('LOFI, $1,000 in: Thin ice. $968 comes back if price returns.');
  });

  test.each([
    ['solid', 'Safe'],
    ['cracking', 'Thin ice'],
    ['broken', 'Danger'],
  ] as const)('уровень %s: слово на странице и картинке', (level, word) => {
    const card = { ...CARD, verdict: { ...CARD.verdict, level } };
    expect(page(card)).toMatch(new RegExp(`<p class="level[^>]*><b>${word}\\.</b>`));
    expect(drawn(card)).toContain(` back ${word}. −19%`);
  });

  test('карточки нет — 404; отказ хранилища — ошибка, а не «не найдена»', async () => {
    expect((await Image({ params: Promise.resolve({ id: 'none' }) })).status).toBe(404);
    shared.thiniceStore = { ...memoryStore(), get: () => Promise.reject(new Error('down')) };
    await expect(Image({ params: Promise.resolve({ id: CARD.id }) })).rejects.toThrow('down');
  });
});

describe('картинка кошелька', () => {
  const address = `0x${'ab12'.repeat(16)}`;
  const report: WalletReport = {
    address, paperUsd: 5_300, handUsd: 3_378,
    positions: [{ coinType: '0x1::lofi::LOFI', symbol: 'LOFI', amount: '4', paperUsd: 5_300, handUsd: 3_378, note: null }],
    unpriced: [{ coinType: '0x3::who::WHO', symbol: 'WHO', amount: '7' }],
    diagnoses: [], mistakesUsd: 0, thinIceNotMeasured: 0, pricesMissing: 0,
    stamp: { source: 'Sui GraphQL', at: '2026-12-22T14:32:05Z' },
  };
  const seen = (hide: boolean) => text(html(<CardImage drawing={walletDrawing(report, hide)} colors={{}} site="thinice.example" />));
  const real = globalThis.fetch;
  const asked: string[] = [];
  /** Отвечает только /api/wallet; свой wasm next/og грузит через `data:`. */
  const ask = async (body: unknown, status = 200, query = '') => {
    asked.length = 0;
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const target = input instanceof Request ? input.url : String(input);
      if (!/^https?:/i.test(target)) return real(input, init);
      asked.push(target);
      return Response.json(body, { status });
    });
    return GET(new Request(`https://thinice.example/w/${address}/card${query}`), { params: Promise.resolve({ address }) });
  };
  afterEach(() => { vi.unstubAllGlobals(); });

  test('обе суммы, условие, время и оговорки; адрес короткий, а спрятанного нет ни на картинке, ни в тексте', () => {
    expect(seen(false)).toContain('This wallet shows $5,300 $3,378 back −36% if everything is sold right now. 1 coin not checked and not in these sums.');
    expect(seen(false)).toContain('Wallet 0xab12…ab12 Each coin is priced as if sold on its own. LP positions, staking and lending are not counted. Checked 2026-12-22 14:32 UTC');
    expect(seen(true)).toContain('Address hidden.');
    expect(seen(true) + walletDrawing(report, true).reply).not.toContain('ab12');
  });

  test('числа — из /api/wallet, текст поста — в заголовке, общим кэшам не отдаём', async () => {
    const response = await ask(report, 200, '?hide&paperUsd=9');
    expect(asked).toEqual([`https://thinice.example/api/wallet?address=${address}`]);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(new URLSearchParams(response.headers.get('x-card-text')!).get('text'))
      .toBe('This wallet shows $5,300. What it can take out right now: $3,378. 1 coin not checked and not in these sums.');
    expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(0);
  });

  test('отчёта нет — 502 с причиной, продавать нечего — 404', async () => {
    const down = await ask({ error: { code: 'UPSTREAM_UNAVAILABLE', message: 'Sui GraphQL is down' } }, 503);
    expect([down.status, await down.text()]).toEqual([502, 'Sui GraphQL is down']);
    expect((await ask({ ...report, positions: [] })).status).toBe(404);
  });
});
