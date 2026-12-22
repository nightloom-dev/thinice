import { readFileSync } from 'node:fs';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import RootLayout from '../../app/layout';
import PrivacyPage from '../../app/privacy/page';
import { Badge, Button, Card, Footer, Notice, Skeleton } from '../../components/ui';
import type { Stamp } from '../../src/contracts';
import { gluedText as text } from './text';

const STAMP: Stamp = { source: 'Sui GraphQL', at: '2026-12-22T14:32:05Z', checkpoint: 1 };

describe('бейдж', () => {
  test.each([
    ['ok', 'OK'],
    ['warn', 'Warning'],
    ['danger', 'Danger'],
    ['unknown', 'Unknown'],
    ['solid', 'Solid ice'],
    ['cracking', 'Cracking ice'],
    ['broken', 'Broken ice'],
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
});

describe('globals.css', () => {
  const css = readFileSync('app/globals.css', 'utf8');
  const colors = Object.fromEntries([...css.matchAll(/--([\w-]+): (#[\da-f]{6});/g)].map(([, name, hex]) => [name, hex as string]));
  const color = (name: string) => colors[name] ?? expect.unreachable(`нет переменной --${name}`);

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

  const TONES = ['solid', 'cracking', 'broken', 'unknown'];
  const pairs = [
    ...['text', 'muted', 'accent', ...TONES].flatMap((fg) => ['bg', 'surface', 'surface-raised'].map((bg) => [fg, bg] as const)),
    ...TONES.flatMap((tone) => [[tone, `${tone}-bg`], ['text', `${tone}-bg`]] as const),
    ['bg', 'accent'] as const,
  ];

  test('формула: чёрный на белом — 21', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
  });

  test.each(pairs)('контраст %s на %s ≥ 4.5', (fg, bg) => {
    expect(contrast(color(fg), color(bg))).toBeGreaterThanOrEqual(4.5);
  });

  test('каждый цвет проверен, кроме декоративной линии', () => {
    expect(new Set(pairs.flat())).toEqual(new Set(Object.keys(colors).filter((name) => name !== 'line')));
  });

  test('цвета заданы только переменными', () => {
    const rules = css.replace(/:root \{[^}]*\}/, '');
    expect(rules).not.toMatch(/#[\da-f]{3,8}\b|\b(rgb|hsl|oklch)a?\(/i);
  });

  test('unknown отличается от ok цветом', () => {
    expect(color('unknown')).not.toBe(color('solid'));
    expect(color('unknown-bg')).not.toBe(color('solid-bg'));
  });

  test('при prefers-reduced-motion анимаций нет', () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[^@]*animation: none !important;[^@]*transition: none !important;/);
  });
});
