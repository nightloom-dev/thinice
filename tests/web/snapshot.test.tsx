// Карточка /v/[id] и её картинка (SPEC §11.3, ADR-0023).
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import Image from '../../app/v/[id]/opengraph-image';
import Loading from '../../app/v/[id]/loading';
import { Snapshot, summary } from '../../components/snapshot';
import { SnapshotImage } from '../../components/snapshot/image';
import { memoryStore, type Store } from '../../lib/cache';
import type { CardSnapshot } from '../../src/contracts';
import { text } from './text';

// Вне запроса next/headers не отвечает; адрес сайта картинка берёт из него.
vi.mock('next/headers', () => ({ headers: async () => new Headers({ host: 'thinice.example' }) }));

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
const hrefOf = (markup: string, label: string) =>
  markup.match(new RegExp(`<a [^>]*href="([^"]+)"[^>]*>${label}</a>`))?.[1]?.replaceAll('&amp;', '&') ?? '';

describe('страница', () => {
  test('токен, сумма, вердикт, три цифры с источником и временем цен', () => {
    const markup = page();
    const seen = text(markup);
    expect(seen).toContain('LOFI, $1,000 in');
    expect(seen).toContain(CARD.coinType);
    expect(seen).toContain('Thin ice $812 comes back −19% If price returns to where it was before you bought and linked wallets sell first');
    expect(seen).toContain('Exit queue: If linked wallets sell first, you lose $188 of your $1,000');
    expect(markup).not.toContain('class="card');
    const stamp = 'Cetus Aggregator · 2026-12-22 09:10 UTC';
    expect(seen).toContain(`Ice holds up to $928 If you sell first ${stamp}`);
    expect(seen).toContain(`You keep if price returns $968 If price returns to where it was before you bought ${stamp}`);
    expect(seen).toContain(`You keep if linked wallets exit first $812 ${stamp}`);
    expect(seen).not.toContain('Preliminary');
  });

  test('«Ice holds up to» на странице и картинке округляется вниз', () => {
    const card = { ...CARD, iceHoldsUsd: 149.6 };
    expect(text(page(card))).toContain('Ice holds up to $149 ');
    const image = text(html(<SnapshotImage card={card} colors={{}} />));
    expect(image).toContain('$149');
    expect(image).not.toContain('$150');
  });

  test.each([
    ['solid', CARD.iceHoldsUsd, false],
    ['cracking', CARD.iceHoldsUsd, true],
    ['broken', CARD.iceHoldsUsd, true],
    ['broken', null, false],
  ] as const)('«If you sell first» у порога: %s, порог %s', (level, iceHoldsUsd, shown) => {
    const card = { ...CARD, iceHoldsUsd, verdict: { ...CARD.verdict, level } };
    for (const seen of [text(page(card)), text(html(<SnapshotImage card={card} colors={{}} />))]) {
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
    expect(seen).toContain('Ice doesn&#x27;t hold');
    expect(seen).toContain('exit first Unknown Linked wallets were not found or could not be checked, or the price curve does not cover them.');
    expect(seen).not.toContain('$0');
  });

  test('кластеры не успели: вердикт предварительный, причина очереди другая', () => {
    const seen = text(page({ ...NO_FIGURES, verdict: { ...CARD.verdict, preliminary: true } }));
    expect(seen).toContain('Preliminary verdict: linked wallets were not checked.');
    expect(seen).toContain('Unknown Linked wallets were not checked.');
  });

  test('не найдена, отказ хранилища и загрузка — разные состояния без цифр', () => {
    expect(text(page(null))).toBe('Unknown Card not found. Cards are kept for 90 days. Check a token');
    expect(text(page(null, 'Redis is down'))).toBe('Source error Redis is down');
    expect(text(html(<Loading />))).toBe('Loading card…');
  });

  test('символ с разметкой — текст, в ссылке поста закодирован; пустой заменён словом', () => {
    const evil = '"><script>alert(1)</script>&url=https://evil.example';
    const markup = page({ ...CARD, symbol: evil });
    expect(markup).not.toContain('<script');
    expect(new URL(hrefOf(markup, 'Post on X')).searchParams.getAll('url')).toEqual([url]);
    expect(summary({ ...CARD, symbol: '' })).toMatch(/^Token, /);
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
    const seen = (symbol: string) => text(html(<SnapshotImage card={{ ...CARD, symbol }} colors={{}} />));
    expect(seen('🐶 LOFI1️⃣ 👍🏽')).toContain('LOFI1 ' + CARD.coinType);
    expect(seen('🐶')).toContain('Token ' + CARD.coinType);
  });

  test('на картинке всё из §11.3', () => {
    const seen = text(html(<SnapshotImage card={CARD} colors={{}} />));
    for (const part of ['LOFI', 'Thin ice', '$812 comes back from $1,000', '$928', '$968', '$812', '2026-12-22 14:32 UTC', 'Sui checkpoint 123456789', '2026-12-22 09:10 UTC']) {
      expect(seen).toContain(part);
    }
    const none = text(html(<SnapshotImage card={NO_FIGURES} colors={{}} />));
    expect(none).toContain('Doesn&#x27;t hold');
    expect(none).toContain('Unknown Linked wallets were not found or could not be checked, or the price curve does not cover them.');
  });

  test('слева очередь за связанными кошельками, без неё — «продаёшь первым»; внизу адрес сайта', () => {
    const image = (card: CardSnapshot) => text(html(<SnapshotImage card={card} colors={{}} site="thinice.example" />));
    expect(image({ ...CARD, queueUsd: null })).toContain('$968 comes back from $1,000');
    expect(image(CARD)).toContain('THINICE thinice.example');
  });

  test('продать нельзя — «No way out» на картинке, странице и в посте', () => {
    const card: CardSnapshot = { ...CARD, verdict: { level: 'broken', preliminary: false, reason: { checkId: 'sellable', text: 'Selling this token failed', lossUsd: 1000 } } };
    expect(text(html(<SnapshotImage card={card} colors={{}} />))).toContain('No way out');
    expect(text(page(card))).toContain('No way out $0 comes back −100%');
    expect(text(page(card))).toContain('Selling: Selling this token failed');
    expect(text(html(<SnapshotImage card={card} colors={{}} />))).toContain('$0 comes back from $1,000');
    expect(summary(card)).toBe('LOFI, $1,000 in: No way out. $0 comes back.');
    // Сумм выхода и предела входа нет ни на странице, ни на картинке: вместо них пометка.
    for (const seen of [text(page(card)), text(html(<SnapshotImage card={card} colors={{}} />))]) {
      for (const sum of ['$968', '$812', '$928']) expect(seen).not.toContain(sum);
      expect(seen.match(/Can’t be sold/g)).toHaveLength(3);
    }
  });

  test('без группы кошельков — «если цена вернётся» на странице, картинке и в посте', () => {
    const card = { ...CARD, queueUsd: null };
    expect(text(page(card))).toContain('$968 comes back −3% If price returns to where it was before you bought and you sell first');
    expect(text(html(<SnapshotImage card={card} colors={{}} />))).toContain('$968 comes back from $1,000');
    expect(summary(card)).toBe('LOFI, $1,000 in: Thin ice. $968 comes back if price returns.');
  });

  test.each([
    ['solid', 'Safe'],
    ['cracking', 'Thin ice'],
    ['broken', 'Danger'],
  ] as const)('уровень %s: слово и иконка', (level, word) => {
    const markup = page({ ...CARD, verdict: { ...CARD.verdict, level } });
    expect(markup).toMatch(new RegExp(`<p class="state"><svg.*?</svg>${word}</p>`));
  });

  test('карточки нет — 404; отказ хранилища — ошибка, а не «не найдена»', async () => {
    expect((await Image({ params: Promise.resolve({ id: 'none' }) })).status).toBe(404);
    shared.thiniceStore = { ...memoryStore(), get: () => Promise.reject(new Error('down')) };
    await expect(Image({ params: Promise.resolve({ id: CARD.id }) })).rejects.toThrow('down');
  });
});
