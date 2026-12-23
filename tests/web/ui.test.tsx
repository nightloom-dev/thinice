import { readFileSync } from 'node:fs';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, describe, expect, test, vi } from 'vitest';
import HomePage from '../../app/page';
import RootLayout from '../../app/layout';
import PostPage from '../../app/post/page';
import WalletHomePage from '../../app/w/page';
import PrivacyPage from '../../app/privacy/page';
import { cardColors, CardImage, tokenDrawing } from '../../components/snapshot/image';
import { TopBar } from '../../components/top-bar';
import { Badge, Button, Card, Footer, Notice, Skeleton } from '../../components/ui';
import type { CardSnapshot, Stamp } from '../../src/contracts';
import { gluedText as text } from './text';

// Только роутер: вне приложения Next его нет, а проверяем разметку.
const at = vi.hoisted(() => ({ path: '/' }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => at.path }));

const STAMP: Stamp = { source: 'Sui GraphQL', at: '2026-12-22T14:32:05Z', checkpoint: 1 };

describe('бейдж', () => {
  test.each([
    ['ok', 'OK'],
    ['warn', 'Warning'],
    ['danger', 'Danger'],
    ['unknown', 'Unknown'],
    ['solid', 'Safe'],
    ['cracking', 'Thin ice'],
    ['broken', 'Danger'],
    ['error', 'Source error'],
  ] as const)('%s — слово «%s» и иконка', (kind, word) => {
    const badge = html(<Badge kind={kind} />);
    expect(text(badge)).toBe(word);
    expect(badge).toContain('<svg');
  });

  test.each(['unknown', 'error'] as const)('%s не выглядит как ok: другие слово, иконка и цвет', (kind) => {
    const parts = (markup: string) => ({
      word: text(markup),
      icon: markup.match(/<svg.*<\/svg>/)?.[0],
      tone: markup.match(/tone-\w+/)?.[0],
    });
    const ok = parts(html(<Badge kind="ok" />));
    const other = parts(html(<Badge kind={kind} />));
    expect(other.word).not.toBe(ok.word);
    expect(other.icon).not.toBe(ok.icon);
    expect(other.tone).toBe('tone-unknown');
    expect(ok.tone).toBe('tone-solid');
  });
});

describe('блок', () => {
  test('рядом с заголовком источник и время в UTC', () => {
    const card = html(<Card title="Pools" stamp={STAMP}>body</Card>);
    expect(card).toContain('<h2>Pools</h2>');
    expect(text(card)).toContain('Sui GraphQL · 2026-12-22 14:32 UTC');
    expect(card).toContain('dateTime="2026-12-22T14:32:05Z"');
  });

  test('без данных метки нет', () => {
    expect(html(<Card title="Pools"><Skeleton label="pools" /></Card>)).not.toContain('UTC');
  });

  test('чужой текст выводится текстом', () => {
    const evil = '<img src=x onerror=alert(1)>';
    const card = html(<Card title={evil} stamp={{ ...STAMP, source: evil }}><Notice kind="unknown" reason={evil} /></Card>);
    expect(card).not.toContain('<img');
    expect(card.match(/&lt;img/g)?.length).toBeGreaterThanOrEqual(3);
  });
});

test('загрузка названа словами', () => {
  const loading = html(<Skeleton label="pools" />);
  expect(loading).toContain('role="status"');
  expect(text(loading)).toBe('Loading pools…');
});

test.each([['unknown', 'Unknown'], ['error', 'Source error']] as const)('%s показывает причину и действие', (kind, word) => {
  const notice = html(<Notice kind={kind} reason="GraphQL timed out"><Button>Retry</Button></Notice>);
  expect(text(notice)).toBe(`${word}GraphQL timed outRetry`);
});

test('кнопка не отправляет форму, пока не попросили', () => {
  expect(html(<Button primary disabled>Fix this trade</Button>)).toBe('<button type="button" disabled="" class="button button-primary">Fix this trade</button>');
  expect(html(<Button type="submit">Check</Button>)).toContain('type="submit"');
});

test('подвал дословно, layout даёт его каждой странице', () => {
  expect(text(html(<Footer />))).toBe('Not an official Lofi product. Not financial advice. PrivacyMarket data by GeckoTerminal');
  expect(html(<Footer />)).toContain('Market data by <a href="https://www.geckoterminal.com">GeckoTerminal</a>');
  expect(html(<Footer />)).toContain('<a href="/privacy">Privacy</a>');
  expect(html(<RootLayout>page</RootLayout>)).toContain(`page${html(<Footer />)}`);
});

test('политика приватности называет сроки хранения', () => {
  const page = text(html(<PrivacyPage />));
  expect(page).toContain('sent to Anthropic');
  expect(page).toContain('30 days');
  expect(page).toContain('90 days');
  expect(page).toContain('60 seconds');
  expect(page).toContain('Slush sees your IP address');
});

describe('верхняя панель', () => {
  afterEach(() => { at.path = '/'; });

  test('логотип ведёт домой, поиск, разделы и кошелёк', () => {
    const bar = html(<TopBar />);
    expect(bar).toMatch(/<a [^>]*aria-label="THINICE"[^>]*href="\/"/);
    expect(bar).toContain('role="search"');
    expect(bar.match(/<input/g)).toHaveLength(1);
    expect(bar).toMatch(/^<header class="ti-topbar .*<input/s);   // сюда ставит фокус «Check another token»
    for (const href of ['/w', '/post', '/agents']) expect(bar).toContain(`href="${href}"`);
    expect(text(bar)).toContain('Connect wallet');
  });

  test.each([
    ['/', 'Trade'], ['/t/0xabc%3A%3Alofi%3A%3ALOFI', 'Trade'], ['/v/k3', 'Trade'], ['/w', 'Wallet'], ['/w/0xa1', 'Wallet'],
    ['/w/tx/9xYz', 'Wallet'], ['/post', 'X post'], ['/agents', 'For agents'], ['/privacy', undefined],
  ])('%s — текущий раздел %s', (path, section) => {
    at.path = path;
    expect([...html(<TopBar />).matchAll(/aria-current="page"[^>]*>([^<]*)</g)].map((m) => m[1])).toEqual(section ? [section] : []);
  });

  test.each([
    ['/w', () => WalletHomePage({ searchParams: Promise.resolve({}) }), 2],   // поиск и поле адреса кошелька
    ['/post', PostPage, 1],
  ])('%s: заголовок и поиск', async (path, make, inputs) => {
    at.path = path;
    const page = html(await make());
    expect(page.match(/<h1/g)).toHaveLength(1);
    expect(page.match(/role="search"/g)).toHaveLength(1);
    expect(page.match(/<input/g)).toHaveLength(inputs);
  });

  test('на главной строки в панели нет: поле на странице одно', () => {
    expect(html(<TopBar search={false} />)).not.toContain('<input');
    expect(html(<HomePage />).match(/<(input|textarea)\b/g)).toHaveLength(1);
  });
});

describe('globals.css', () => {
  const css = readFileSync('app/globals.css', 'utf8');
  const root = css.match(/:root \{[^}]*\}/)![0];
  // Значение — `light-dark(светлый, тёмный)` или один цвет на обе темы.
  const declared = [...root.matchAll(/--([\w-]+): (?:light-dark\((#[\da-f]{6}), (#[\da-f]{6})\)|(#[\da-f]{6}));/g)];
  const theme = (side: 2 | 3) => Object.fromEntries(declared.map((m) => [m[1], (m[side] ?? m[4]) as string]));
  const themes = { light: theme(2), dark: theme(3) };

  // WCAG 2.2, relative luminance.
  const luminance = (hex: string) => {
    const [r = 0, g = 0, b = 0] = [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string) => {
    const [dark = 0, light = 0] = [luminance(a), luminance(b)].sort((x, y) => x - y);
    return (light + 0.05) / (dark + 0.05);
  };

  const pairs = [
    ...['ink', 'mute', 'good', 'warn', 'bad', 'unknown'].flatMap((fg) => ['bg', 'wash', 'ahead'].map((bg) => [fg, bg] as const)),
    ['bg', 'ink'],
    ['foam', 'water'],
    ['foam', 'snap'],
    ['haze', 'snap'],
    ['haze', 'water'],
    ['edge', 'water'],
    ['them', 'water'],
    ['on-seller', 'seller'],
    ['ink', 'mark'],
  ] as const;
  // Линии, заливки, свечи и значки: текста этим цветом нет.
  const GRAPHICS = ['line', 'up', 'down', 'firm', 'crack', 'break', 'next-up', 'next-rim', 'next-down'];

  // `.who` носят и блок сценария (.canvas), и список кластеров (.row): общее правило ломает оба.
  test('правила .who разведены по родителю', () => {
    const selectors = css.match(/^[^{}\n]*\.who\b[^{}\n]*(?=\{)/gm)!.flatMap((s) => s.split(','));
    for (const s of selectors.filter((s) => s.includes('.who'))) expect(s.trim()).toMatch(/^(\.canvas > |\.row )\.who\b/);
  });

  test('формула: чёрный на белом — 21', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
  });

  describe.each(['light', 'dark'] as const)('тема %s', (name) => {
    const color = (token: string) => themes[name][token] ?? expect.unreachable(`нет переменной --${token}`);

    test.each(pairs)('контраст %s на %s ≥ 4.5', (fg, bg) => {
      expect(contrast(color(fg), color(bg))).toBeGreaterThanOrEqual(4.5);
    });

    test.each(['ink', 'good', 'warn', 'bad'])('выбранная сумма графика: %s на своей подложке ≥ 4.5', (token) => {
      const share = Number(css.match(/\.end\.on \.pill \{ fill: color-mix\(in srgb, var\(--line-now\) (\d+)%, var\(--ahead\)\)/)![1]) / 100;
      const [text, under] = [color(token), color('ahead')];
      const mix = [1, 3, 5]
        .map((i) => Math.round(parseInt(text.slice(i, i + 2), 16) * share + parseInt(under.slice(i, i + 2), 16) * (1 - share)))
        .map((c) => c.toString(16).padStart(2, '0'))
        .join('');
      expect(contrast(text, `#${mix}`)).toBeGreaterThanOrEqual(4.5);
    });

    test('unknown отличается от ok цветом', () => {
      expect(color('unknown')).not.toBe(color('good'));
    });
  });

  test('каждый цвет проверен, кроме графики', () => {
    expect(new Set([...pairs.flat(), ...GRAPHICS])).toEqual(new Set(Object.keys(themes.light)));
  });

  test('картинка карточки берёт цвета из components/ink/tokens.css', () => {
    const colors = cardColors(readFileSync('components/ink/tokens.css', 'utf8'));
    expect(colors['--paper']).toBe('#ffffff');
    expect(colors['--pen']).toMatch(/^#[\da-f]{6}$/);
    const card: CardSnapshot = {
      id: 'x', coinType: '0x1::a::A', symbol: 'A', amountUsd: 1, checkpoint: 1, createdAt: STAMP.at, pricesAt: STAMP.at,
      verdict: { level: 'broken', preliminary: false, reason: { checkId: 'queue', text: 't', lossUsd: 1 } },
      iceHoldsUsd: null, returnedUsd: 1, queueUsd: null,
    };
    for (const level of ['solid', 'cracking', 'broken'] as const) {
      const image = html(<CardImage drawing={tokenDrawing({ ...card, verdict: { ...card.verdict, level } })} colors={colors} site="thinice.example" />);
      const used = [...image.matchAll(/var\((--[\w-]+)\)/g)].map((m) => m[1]!);
      expect(used.length).toBeGreaterThan(0);
      expect(used.filter((token) => !colors[token])).toEqual([]);
    }
  });

  test('цвета заданы только переменными', () => {
    const rules = css.replace(root, '');
    expect(rules).not.toMatch(/#[\da-f]{3,8}\b|\b(rgb|hsl|oklch)a?\(/i);
  });

  test('при prefers-reduced-motion анимаций нет', () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[^@]*animation: none !important;[^@]*transition: none !important;/);
  });
});
