import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { Claims, Tweet } from '../../components/claims';
import { Explain } from '../../components/explain';
import type { ExplainResponse } from '../../src/contracts';
import { text } from './text';

const sample = (by: ExplainResponse['by'], quote = 'going to 10x'): ExplainResponse => ({
  text: 'Cracking: read the risks.\nYou keep: $954.64.',
  by,
  level: 'cracking',
  pricesAt: '2026-12-22T11:58:00Z',
  claims: [
    { quote, status: 'not checkable' },
    { quote: 'no one can mint more', status: 'supported' },
    { quote: 'liquidity is deep', status: 'contradicted' },
  ],
});

describe('объяснение', () => {
  test.each([
    ['ai', 'written by AI'],
    ['template', 'template'],
  ] as const)('AC-7: автор %s помечен, строки, источник и время', (by, label) => {
    const markup = html(<Explain data={sample(by)} level="cracking" />);
    expect(markup).toContain('aria-label="Explanation"');
    expect(text(markup)).toBe(
      `Explanation Cracking: read the risks. You keep: $954.64. Text: ${label} Prices in this text · 2026-12-22 11:58 UTC`,
    );
  });

  test('вердикт текста разошёлся с экраном — сказано об этом', () => {
    const note = 'The text says “Thin ice”, the screen says “Safe”';
    expect(text(html(<Explain data={sample('ai')} level="solid" />))).toContain(note);
    expect(html(<Explain data={sample('ai')} />)).not.toContain('role="note"');
  });

  test('кривой не было — времени цен нет', () => {
    expect(text(html(<Explain data={{ ...sample('ai'), pricesAt: null }} />))).not.toContain('Prices in this text');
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
    const markup = html(<Claims data={sample('ai').claims} />);
    expect(markup).toContain('aria-label="Claims in the post"');
    const items = [...markup.matchAll(/<li.*?<\/li>/g)].map(([item]) => item);
    expect(items.map(text)).toEqual([
      'going to 10x not checkable',
      'no one can mint more supported',
      'liquidity is deep contradicted',
    ]);
    expect(items.map((item) => item.match(/tone-(\w+).*<svg/)?.[1])).toEqual(['unknown', 'solid', 'broken']);
    expect(text(markup)).toContain('1 of 3 claims doesn’t match the chain');
    expect(text(markup)).toContain('Statuses come from the checks run for the explanation of this post.');
    expect(markup).not.toContain('<time');
  });

  test('заголовок: два расхождения и ни одного; пояснение — по теме обещания из поста', () => {
    const [first, second, third] = sample('ai').claims;
    expect(text(html(<Claims data={[third!, third!, second!]} />))).toContain('2 of 3 claims don’t match the chain');
    const calm = html(<Claims data={[first!, second!]} claims={[{ quote: first!.quote, type: 'price_target' }, { quote: second!.quote, type: 'safety' }]} />);
    expect(text(calm)).toContain('No claim is contradicted by the checks');
    expect(text(calm)).toContain('going to 10x not checkable A price forecast.');
    expect(text(calm)).toContain('supported The mint, freeze, upgrade and sell checks found no problem.');
  });

  test('пост: цитаты подчёркнуты, спецсимволы и HTML остаются текстом; без текста блока нет', () => {
    const post = { claims: [{ quote: '$5M (deep)', type: 'liquidity' as const }], text: '<img src=x> pool is $5M (deep), ape' };
    const markup = html(<Tweet post={post} />);
    expect(markup).toContain('<mark>$5M (deep)</mark>');
    expect(markup).not.toContain('<img');
    expect(text(html(<Tweet post={{ claims: [], text: 'just ape' }} />))).toBe('just ape The post you pasted.');
    expect(html(<Tweet post={{ claims: post.claims }} />)).toBe('');
  });

  test('цитата — начало другой: подчёркнута целиком и длинная', () => {
    const claims = ['no one can mint', 'no one can mint more'].map((quote) => ({ quote, type: 'safety' as const }));
    const markup = html(<Tweet post={{ claims, text: 'no one can mint more, no one can mint' }} />);
    expect(markup).toContain('<mark>no one can mint more</mark>, <mark>no one can mint</mark>');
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

  test('загрузка и ошибка источника', () => {
    expect(text(html(<Claims />))).toBe('Claims in the post Loading claims…');
    expect(text(html(<Claims error="The server did not answer" />))).toBe(
      'Claims in the post Source error The server did not answer',
    );
  });
});
