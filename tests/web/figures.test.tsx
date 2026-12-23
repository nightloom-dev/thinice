import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { toQueueSource, VerdictFigures, VerdictPhrase } from '../../components/figures';
import type { ClusterReport, Stamp, Verdict } from '../../src/contracts';
import { text } from './text';

const STAMP: Stamp = { source: 'Sui GraphQL', at: '2026-12-22T14:32:05Z' };
const VERDICT: Verdict = {
  level: 'solid', preliminary: false,
  reason: { checkId: 'exit', text: 'you lose $20 of your $1,000', lossUsd: 20 },
};
const CLUSTERS: ClusterReport = {
  check: { id: 'clusters', status: 'ok', title: 'Linked wallets', detail: 'No groups', source: 'Sui GraphQL' },
  clusters: [], largestHolder: null, analysedWallets: 60, stamp: STAMP,
};
type Props = Parameters<typeof VerdictFigures>[0];
const render = (props: Partial<Props> = {}) =>
  html(
    <VerdictFigures
      curve={{ iceHoldsUsd: 928, stamp: STAMP }}
      exit={{ returnedUsd: 967.74, queueUsd: 760, stamp: STAMP }}
      source={{ source: 'cluster' }}
      onSourceChange={() => {}}
      {...props}
    />,
  );
// Кусок разметки от начала группы до её метки времени.
const figure = (markup: string, label: string) =>
  text(markup.match(new RegExp(`<div class="figure" role="group" aria-label="${label}">.*?</time>`))?.[0] ?? '');

test.each([
  ['solid', 'Safe'],
  ['cracking', 'Thin ice'],
  ['broken', 'Danger'],
] as const)('уровень %s: слово, иконка, главная причина', (level, word) => {
  const markup = html(<VerdictPhrase checking verdict={{ ...VERDICT, level, reason: { checkId: 'mint', text: 'Supply can grow', lossUsd: 1000 } }} />);
  const verdict = markup.match(/role="status" aria-label="Verdict">.*?<\/p><\/div>/)?.[0] ?? '';
  expect(text(verdict)).toContain(`${word} Mint rights: Supply can grow`);
  expect(verdict).toContain(`tone-${level}`);
  expect(verdict).toContain('<svg');
});

test('«Ice holds up to» округляется вниз: 149.6 — «$149»', () => {
  expect(figure(render({ curve: { iceHoldsUsd: 149.6, stamp: STAMP } }), 'Ice holds up to')).toContain('$149 Sui GraphQL');
});

test('три цифры, у каждой источник и время; подпись главной', () => {
  const markup = render();
  expect(figure(markup, 'Ice holds up to')).toContain('$928 Sui GraphQL · 2026-12-22 14:32 UTC');
  expect(figure(markup, 'You keep if price returns')).toContain('$968 If price returns to where it was before you bought Sui GraphQL');
  expect(figure(markup, 'You keep if linked wallets exit first')).toContain('$760 Sui GraphQL');
  expect(markup).not.toContain('Immediate exit');
});

describe('null вместо цифры', () => {
  const none = { returnedUsd: null, queueUsd: null, stamp: STAMP };

  test('лёд не держит и unknown с причиной', () => {
    const markup = render({ curve: { iceHoldsUsd: null, stamp: STAMP }, exit: none, clusters: CLUSTERS });
    expect(figure(markup, 'Ice holds up to')).toContain('Ice doesn&#x27;t hold Even the smallest entry');
    expect(figure(markup, 'You keep if price returns')).toContain('Unknown The price curve does not cover this amount.');
    expect(figure(markup, 'You keep if linked wallets exit first')).toContain('Unknown No linked wallets found.');
    expect(markup).not.toContain('$0');
  });

  test.each([
    [{ clustersError: 'GraphQL timed out' }, 'GraphQL timed out'],
    [{ clusters: { ...CLUSTERS, check: { ...CLUSTERS.check, status: 'unknown', detail: 'Launchpad token' } } }, 'Launchpad token'],
    [{ clusters: CLUSTERS, source: { source: 'holder' } }, 'No holder was found among analysed wallets.'],
    [{ source: { source: 'preset', supplyPct: 1 } }, 'The price curve does not cover this amount.'],
  ] as const)('причина пустой очереди: %j', (props, reason) => {
    expect(figure(render({ ...props, exit: none }), 'You keep if linked wallets exit first')).toContain(reason);
  });
});

test.each([{ source: 'cluster' }, { source: 'holder' }] as const)('кластеры считаются — загрузка очереди, не unknown: %j', (source) => {
  const markup = render({ source, exit: { returnedUsd: 967.74, queueUsd: null, stamp: STAMP } });
  expect(text(markup)).toContain('Loading exit queue…');
  expect(text(markup)).not.toContain('Unknown');
  expect(figure(markup, 'You keep if price returns')).toContain('$968');
});

describe('чужой источник очереди помечен как гипотеза', () => {
  const LINKED: ClusterReport = {
    ...CLUSTERS,
    clusters: [{ id: '1', kind: 'linked', wallets: [], links: [], tokens: '0', supplyPct: 6, netChange24h: '0', valueUsd: null }],
  };

  test.each([
    [{ source: 'holder' }, 'the largest holder among analysed wallets sells'],
    [{ source: 'preset', supplyPct: 0.2 }, '0.2% of supply is sold'],
  ] as const)('%j с группой и без неё', (source, assumption) => {
    const label = 'You keep if linked wallets exit first';
    const without = figure(render({ source, clusters: CLUSTERS }), label);
    expect(without).toContain(`$760 No linked wallets found. Hypothetical: assumes ${assumption} before you.`);
    const withGroup = figure(render({ source, clusters: LINKED }), label);
    expect(withGroup).toContain(`Hypothetical: assumes ${assumption}`);
    expect(withGroup).not.toContain('No linked wallets found');
    const failed = { ...CLUSTERS, check: { ...CLUSTERS.check, status: 'unknown' as const } };
    expect(figure(render({ source, clusters: failed }), label)).not.toContain('No linked wallets found');
  });

  test('найденная группа — без оговорки; подпись держателя', () => {
    const markup = render({ clusters: LINKED });
    expect(markup).not.toContain('Hypothetical');
    expect(markup).toContain('>Largest among analysed wallets</option>');
  });
});

test('держатель из полного обхода: подписи и время обхода', () => {
  const largestHolder = { address: '0xbig', tokens: '1', supplyPct: 7.5, scannedAt: '2026-12-21T09:15:40Z' };
  const markup = render({ source: { source: 'holder' }, clusters: { ...CLUSTERS, largestHolder } });
  expect(markup).toContain('>Largest holder · 2026-12-21 09:15 UTC</option>');
  expect(text(markup)).toContain('Hypothetical: assumes the largest holder sells before you.');
  expect(text(markup)).not.toContain('among analysed');
});

test('предварительный вердикт помечен, а причина пометки не врёт при ошибке кластеров', () => {
  const verdict: Verdict = { ...VERDICT, level: 'cracking', preliminary: true };
  const phrase = (v: Verdict, checking: boolean) => text(html(<VerdictPhrase verdict={v} checking={checking} />));
  expect(phrase(verdict, true)).toContain('Preliminary verdict: still checking linked wallets.');
  expect(phrase(verdict, false)).toContain('Preliminary verdict: linked wallets were not checked.');
  expect(phrase(VERDICT, true)).not.toContain('Preliminary');
});

describe('переключатель источника', () => {
  test('пять вариантов, выбран переданный', () => {
    const markup = render({ source: { source: 'preset', supplyPct: 0.5 } });
    expect([...markup.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1])).toEqual(['cluster', 'holder', '0.2', '0.5', '1']);
    expect(markup).toContain('<option value="0.5" selected="">0.5% of supply</option>');
  });

  test('без группы и держателя их варианты выключены', () => {
    const markup = render({ clusters: CLUSTERS });
    expect(markup).toMatch(/<option value="cluster" disabled=""/);
    expect(markup).toMatch(/<option value="holder" disabled=""/);
    expect(render()).not.toContain('disabled');
  });

  test('значение превращается в QueueSource', () => {
    expect(['cluster', 'holder', '0.2', '1'].map(toQueueSource)).toEqual([
      { source: 'cluster' },
      { source: 'holder' },
      { source: 'preset', supplyPct: 0.2 },
      { source: 'preset', supplyPct: 1 },
    ]);
  });
});

test('загрузка и ошибка источника', () => {
  const loading = text(render({ curve: undefined, exit: undefined }));
  for (const what of ['ice limit', 'your exit value', 'exit queue']) expect(loading).toContain(`Loading ${what}…`);
  const failed = text(render({ error: 'Cetus timed out' }));
  expect(failed).toContain('Source error Cetus timed out');
  expect(failed).not.toMatch(/Loading|\$/);
});
