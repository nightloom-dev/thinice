import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { Claims } from '../../components/claims';
import { Explain } from '../../components/explain';
import type { Explanation, Stamp } from '../../src/contracts';

const STAMP: Stamp = { source: 'THINICE', at: '2026-12-22T12:00:00Z' };
const sample = (by: Explanation['by'], quote = 'going to 10x'): Explanation => ({
  text: 'Cracking: read the risks.\nYou keep: $954.64.',
  by,
  claims: [
    { quote, status: 'not checkable' },
    { quote: 'no one can mint more', status: 'supported' },
    { quote: 'liquidity is deep', status: 'contradicted' },
  ],
});

const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

describe('объяснение', () => {
  test.each([
    ['ai', 'written by AI'],
    ['template', 'template'],
  ] as const)('AC-7: автор %s помечен, строки, источник и время', (by, label) => {
    const markup = html(<Explain data={sample(by)} stamp={STAMP} />);
    expect(markup).toContain('aria-label="Explanation"');
    expect(text(markup)).toBe(
      `Explanation THINICE · 2026-12-22 12:00 UTC Cracking: read the risks. You keep: $954.64. Text: ${label}`,
    );
  });

  test('загрузка и ошибка источника', () => {
    expect(text(html(<Explain />))).toBe('Explanation Loading explanation…');
    expect(text(html(<Explain error="The server did not answer" />))).toBe(
      'Explanation Source error The server did not answer',
    );
  });
});

describe('обещания', () => {
  test('AC-6: каждое — пункт списка с цитатой, словом статуса и иконкой', () => {
    const markup = html(<Claims data={sample('ai').claims} stamp={STAMP} />);
    expect(markup).toContain('aria-label="Claims in the post"');
    const items = [...markup.matchAll(/<li.*?<\/li>/g)].map(([item]) => item);
    expect(items.map(text)).toEqual([
      'going to 10x not checkable',
      'no one can mint more supported',
      'liquidity is deep contradicted',
    ]);
    expect(items.map((item) => item.match(/tone-(\w+).*<svg/)?.[1])).toEqual(['unknown', 'solid', 'broken']);
    expect(text(markup)).toContain('THINICE · 2026-12-22 12:00 UTC');
  });

  test('цитата и текст с HTML выводятся текстом', () => {
    const evil = '<img src=x onerror=alert(1)>';
    const markup = html(
      <>
        <Claims data={sample('ai', evil).claims} />
        <Explain data={{ ...sample('ai'), text: evil }} />
      </>,
    );
    expect(markup).not.toContain('<img');
    expect(markup.match(/&lt;img/g)).toHaveLength(2);
  });

  test('пусто, загрузка и ошибка источника', () => {
    expect(text(html(<Claims data={[]} />))).toBe('Claims in the post No claims found in the post.');
    expect(text(html(<Claims />))).toBe('Claims in the post Loading claims…');
    expect(text(html(<Claims error="The server did not answer" />))).toBe(
      'Claims in the post Source error The server did not answer',
    );
  });
});
